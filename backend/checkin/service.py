"""Сценарии отметок над двумя базами: JSON «Звёзд» (школы, сотрудники, расписание)
и data/checkin.sqlite (уроки по датам, отметки, журналы).

Правило: JSON-база читается копией (db.load_db()) и только потом открывается
транзакция SQLite. Одна блокировка никогда не берётся внутри другой — сайт,
бот и планировщик работают из разных потоков.

Решения принимает domain.py; здесь — чтение, запись и журнал. Тексты ошибок
(CheckinError) показываются человеку как есть.
"""
import logging
from datetime import date, datetime, timedelta
from typing import Any, Dict, Iterable, List, Optional

from .. import config, db
from . import clock, domain as d, store

log = logging.getLogger("stars.checkin")

EVENTS_KEEP_DAYS = 180       # журнал шагов бота дольше не нужен; решения — в audit_log навсегда
DAILY_JOBS_HOUR = 3          # снимок базы для бэкапа и чистка — после 03:00 по Ташкенту
QUEUE_LIMIT = 500


class CheckinError(ValueError):
    """Ошибка, понятная человеку: показывается в панели или в боте как есть."""


class NotFound(CheckinError):
    pass


STATUS_LABELS = {
    d.PLANNED: "впереди", d.CHECKED_IN: "отметился", d.LATE: "опоздал", d.NO_CHECKIN: "нет отметки",
    d.NEEDS_REVIEW: "на проверке", d.APPROVED: "засчитан", d.REJECTED: "не засчитан", d.CANCELLED: "отменён",
    d.BY_SCHEDULE: "по расписанию",
}
FLAG_LABELS = {
    d.FLAG_NO_VIDEO: "без кругляшка", d.FLAG_FAR: "далеко от школы", d.FLAG_NO_COORDS: "у школы нет координат",
    d.FLAG_ENDED: "отметка после конца урока", d.FLAG_AFTER_REJECT: "отметка после «Не засчитывать»",
}

# Поля урока в журнале правок — было/стало. Белый список: ничего лишнего в историю
LESSON_AUDIT_FIELDS = ("status", "user_id", "original_user_id", "teacher_name", "late_minutes", "hours_override",
                       "flag", "cancel_source", "note", "checkin_id")
INSERT_FIELDS = ("entry_id", "date", "user_id", "original_user_id", "school_id", "class_id", "teacher_name",
                 "school_name", "class_name", "room", "starts_at", "ends_at", "status", "cancel_source", "note")
RECONCILE_FIELDS = frozenset(d.CALENDAR_FIELDS + d.SCHEDULE_FIELDS)


def _snap(lesson: Dict[str, Any]) -> Dict[str, Any]:
    return {f: lesson.get(f) for f in LESSON_AUDIT_FIELDS}


def _need_reason(reason: Optional[str]) -> str:
    text = (reason or "").strip()
    if not text:
        raise CheckinError("Укажите причину — она попадёт в историю правок")
    return text


def tracked_ids(database: Dict[str, Any]) -> set:
    return {u["id"] for u in database.get("users", []) if u.get("checkin_tracked")}


def _lesson(conn, lesson_id: int) -> Dict[str, Any]:
    found = store.row(conn.execute("SELECT * FROM planned_lessons WHERE id = ?", (lesson_id,)).fetchone())
    if not found:
        raise NotFound("Урок не найден")
    return found


def _update_lesson(conn, lesson_id: int, fields: Dict[str, Any]) -> None:
    fields = dict(fields, updated_at=store.now())
    columns = ", ".join(f"{k} = ?" for k in fields)
    conn.execute(f"UPDATE planned_lessons SET {columns} WHERE id = ?", (*fields.values(), lesson_id))


def _enqueue(conn, lesson_id: int, kind: str) -> None:
    """В очередь исходящих: карточка в чат «Отметки» или напоминание преподавателю.
    Повтор той же пары (урок, вид) молча игнорируется — это и есть защита от дублей."""
    conn.execute("INSERT OR IGNORE INTO notifications (lesson_id, kind, status, created_at) "
                 "VALUES (?, ?, 'pending', ?)", (lesson_id, kind, store.now()))


def _block(conn, lesson: Dict[str, Any], settings: Dict[str, Any]) -> List[Dict[str, Any]]:
    """Блок урока (domain.blocks): уроки преподавателя вокруг его дня — в той же школе подряд
    или весь день (настройка «Одна отметка на день в школе»)."""
    day = date.fromisoformat(lesson["date"])
    around = store.rows(conn.execute(
        "SELECT * FROM planned_lessons WHERE user_id = ? AND date BETWEEN ? AND ? ORDER BY starts_at",
        (lesson.get("user_id"), (day - timedelta(days=1)).isoformat(), (day + timedelta(days=1)).isoformat())))
    return d.block_of(lesson, around, settings["merge_gap_min"], bool(settings["checkin_once_per_day"]))


def _enqueue_once_per_block(conn, lesson: Dict[str, Any], kind: str, settings: Dict[str, Any],
                            open_cards_only: bool = False) -> None:
    """Одно уведомление на блок: «урок идёт, а отметки нет» и карточка в группу — не на каждый урок.
    open_cards_only — для карточек: блок без открытой карточки (её решили) получает новую."""
    block = _block(conn, lesson, settings)
    ids = [l["id"] for l in block if l.get("id") != lesson["id"]]
    done: set = set()
    if ids:
        query = (f"SELECT lesson_id FROM notifications WHERE kind = ? AND lesson_id IN ({', '.join('?' * len(ids))})"
                 + (" AND status IN ('pending', 'sent')" if open_cards_only else ""))
        done = {row[0] for row in conn.execute(query, (kind, *ids))}
    if d.first_missed_in_block(lesson, block, done):
        _enqueue(conn, lesson["id"], kind)


# ── Раскладка расписания по датам ─────────────────────────────────────────────

def reconcile(now: Optional[datetime] = None, database: Optional[Dict[str, Any]] = None) -> Dict[str, int]:
    """Привести уроки на горизонт вперёд к расписанию и календарю (domain.plan_changes)."""
    now = now or clock.now_utc()
    database = database if database is not None else db.load_db()
    tracked = tracked_ids(database)
    with store.tx() as conn:
        settings = store.get_settings(conn)
        start = clock.today(now)
        end = start + timedelta(days=settings["lesson_horizon_days"] - 1)
        exceptions = store.rows(conn.execute(
            "SELECT * FROM exceptions WHERE date_to >= ? AND date_from <= ?", (start.isoformat(), end.isoformat())))
        expected = d.expected_lessons(database, start, end, exceptions)
        existing = store.rows(conn.execute(
            "SELECT * FROM planned_lessons WHERE date >= ? AND entry_id IS NOT NULL", (start.isoformat(),)))
        # Уроки, на которые преподаватель как раз отмечается (ждём кругляшок), сверка не двигает
        locked = set()
        for checkin in store.rows(conn.execute("SELECT lesson_ids FROM checkins WHERE status = 'await_video'")):
            locked.update(store.loads(checkin["lesson_ids"]) or [])
        changes = d.plan_changes(expected, existing, now, tracked, locked)
        stamp = store.now()
        for item in changes["insert"]:
            values = [item.get(f) for f in INSERT_FIELDS]
            conn.execute(f"INSERT INTO planned_lessons ({', '.join(INSERT_FIELDS)}, created_at, updated_at) "
                         f"VALUES ({', '.join('?' * len(INSERT_FIELDS))}, ?, ?)", (*values, stamp, stamp))
            store.log_event(conn, "reconcile_insert", item.get("user_id"),
                            payload={"entry_id": item["entry_id"], "date": item["date"], "status": item["status"]})
        for item in changes["update"]:
            fields = {k: v for k, v in item["set"].items() if k in RECONCILE_FIELDS}
            _update_lesson(conn, item["id"], fields)
            store.log_event(conn, "reconcile_update", payload={"lesson_id": item["id"], "reason": item["reason"],
                                                               "before": item["before"], "set": fields})
        for item in changes["delete"]:
            conn.execute("DELETE FROM planned_lessons WHERE id = ?", (item["id"],))
            lesson = item["lesson"]
            store.log_event(conn, "reconcile_delete", lesson.get("user_id"),
                            payload={"lesson_id": item["id"], "reason": item["reason"],
                                     "entry_id": lesson.get("entry_id"), "date": lesson.get("date")})
    return {k: len(v) for k, v in changes.items()}


# ── Отметка: геолокация → кругляшок ───────────────────────────────────────────

def _lessons_near(conn, user_id: int, at: datetime) -> List[Dict[str, Any]]:
    """Уроки преподавателя вокруг момента отметки: сутки назад и сутки вперёд —
    чтобы в блок попали и уроки после полуночи, и поздние уроки длинного блока."""
    low, high = clock.iso(at - timedelta(days=1)), clock.iso(at + timedelta(days=1))
    return store.rows(conn.execute(
        "SELECT * FROM planned_lessons WHERE user_id = ? AND starts_at <= ? AND ends_at > ? ORDER BY starts_at",
        (user_id, high, low)))


def _summary(lesson: Dict[str, Any]) -> Dict[str, Any]:
    start, end = clock.parse(lesson["starts_at"]), clock.parse(lesson["ends_at"])
    return {"id": lesson["id"], "date": lesson["date"], "start": clock.hhmm(start), "end": clock.hhmm(end),
            "school": lesson.get("school_name", ""), "class": lesson.get("class_name", ""),
            "status": lesson["status"]}


def start_checkin(user_id: int, lat: float, lon: float, at: datetime, accuracy: Optional[float] = None,
                  live_period: Optional[int] = None, venue: bool = False, forwarded: bool = False,
                  message_id: Optional[int] = None) -> Dict[str, Any]:
    """Пришла геолокация (at — время сообщения в Telegram, а не сервера).

    Итог: not_tracked | problem | no_lesson | already | await_video.
    """
    database = db.load_db()
    user = db.find_user(database, user_id)
    if not user or not user.get("checkin_tracked"):
        return {"result": "not_tracked"}
    problem = d.location_problem(forwarded, venue, live_period)
    if problem:
        with store.tx() as conn:
            store.log_event(conn, "location_rejected", user_id, user.get("tg_id"), {"problem": problem})
        return {"result": "problem", "problem": problem}

    reconcile(database=database)
    schools = {s["id"]: s for s in database.get("schools", [])}
    with store.tx() as conn:
        settings = store.get_settings(conn)
        stamp = store.now()
        # Новая точка заменяет прежнюю, если кругляшок ещё не пришёл
        conn.execute("UPDATE checkins SET status = 'replaced', updated_at = ? "
                     "WHERE user_id = ? AND status = 'await_video'", (stamp, user_id))
        picked = d.pick_block(_lessons_near(conn, user_id, at), at, lat, lon, schools, settings)
        base = {"user_id": user_id, "created_at": clock.iso(at), "lat": lat, "lon": lon, "accuracy_m": accuracy,
                "tg_message_id": message_id, "updated_at": stamp}

        if picked["result"] == "no_lesson":
            checkin_id = _insert_checkin(conn, dict(base, status="no_lesson"))
            store.log_event(conn, "no_lesson", user_id, user.get("tg_id"), {"checkin_id": checkin_id})
            nearest = picked.get("next")
            if nearest:
                nearest = {"time": clock.hhmm(clock.parse(nearest["starts_at"])),
                           "opens": clock.hhmm(clock.parse(nearest["opens_at"])),
                           "school": (schools.get(nearest["school_id"]) or {}).get("name", "")}
            return {"result": "no_lesson", "checkin_id": checkin_id, "next": nearest}
        if picked["result"] == "already":
            store.log_event(conn, "already", user_id, user.get("tg_id"),
                            {"lessons": [l["id"] for l in picked["block"]]})
            return {"result": "already", "lessons": [_summary(l) for l in picked["block"]]}

        open_ids = [l["id"] for l in picked["open"]]
        checkin_id = _insert_checkin(conn, dict(
            base, status="await_video", school_id=picked["school_id"], distance_m=picked["distance_m"],
            geo=picked["geo"], lesson_ids=store.dumps(open_ids)))
        store.log_event(conn, "location_accepted", user_id, user.get("tg_id"),
                        {"checkin_id": checkin_id, "geo": picked["geo"], "distance_m": picked["distance_m"],
                         "lessons": open_ids, "early": bool(picked.get("early"))})
        school = schools.get(picked["school_id"]) or {}
        return {
            "result": "await_video", "checkin_id": checkin_id, "geo": picked["geo"],
            "distance_m": picked["distance_m"], "school": school.get("name", ""),
            "lessons": [_summary(l) for l in picked["open"]],
            "deadline": clock.iso(at + timedelta(seconds=settings["video_note_deadline_sec"])),
            "deadline_sec": settings["video_note_deadline_sec"],
        }


def _insert_checkin(conn, fields: Dict[str, Any]) -> int:
    columns = ", ".join(fields)
    cursor = conn.execute(f"INSERT INTO checkins ({columns}) VALUES ({', '.join('?' * len(fields))})",
                          tuple(fields.values()))
    return cursor.lastrowid


def _close_checkin(conn, checkin: Dict[str, Any], video_ok: bool, settings: Dict[str, Any]) -> List[Dict[str, Any]]:
    """Статусы уроков блока по итогу отметки. Урок, который за это время решил
    администратор (или он уже отмечен), не трогаем. Урок, который уже закрыла отметка
    с принятым кругляшком, повторная отметка без кругляшка не портит (domain.checkin_applies)."""
    at = clock.parse(checkin["created_at"])
    results = []
    for lesson_id in store.loads(checkin["lesson_ids"]) or []:
        found = store.row(conn.execute("SELECT * FROM planned_lessons WHERE id = ?", (lesson_id,)).fetchone())
        if not found or found["status"] not in d.OPEN_FOR_CHECKIN:
            continue
        previous = found.get("checkin_id")
        if previous and previous != checkin["id"]:
            row = conn.execute("SELECT status FROM checkins WHERE id = ?", (previous,)).fetchone()
            if not d.checkin_applies(row[0] if row else None, video_ok):
                continue
        outcome = d.lesson_outcome(found, at, checkin["geo"], video_ok, settings)
        _update_lesson(conn, lesson_id, dict(outcome, checkin_id=checkin["id"]))
        if outcome["status"] == d.NEEDS_REVIEW:
            _enqueue_once_per_block(conn, dict(found, **outcome), "review", settings, open_cards_only=True)
        results.append(dict(_summary(found), **outcome))
    return results


def _pending(conn, user_id: int) -> Optional[Dict[str, Any]]:
    return store.row(conn.execute("SELECT * FROM checkins WHERE user_id = ? AND status = 'await_video' "
                                  "ORDER BY id DESC LIMIT 1", (user_id,)).fetchone())


def finish_checkin(user_id: int, kind: str, forwarded: bool, file_id: Optional[str], unique_id: Optional[str],
                   received_at: datetime, message_id: Optional[int] = None) -> Dict[str, Any]:
    """Пришёл кругляшок (или что-то вместо него). Итог: problem | accepted."""
    with store.tx() as conn:
        settings = store.get_settings(conn)
        pending = _pending(conn, user_id)
        duplicate = bool(unique_id) and conn.execute(
            "SELECT 1 FROM checkins WHERE video_unique_id = ?", (unique_id,)).fetchone() is not None
        problem = d.video_problem(kind, forwarded, received_at, pending, settings["video_note_deadline_sec"], duplicate)
        if problem == "late":
            conn.execute("UPDATE checkins SET status = 'no_video', updated_at = ? WHERE id = ?",
                         (store.now(), pending["id"]))
            lessons = _close_checkin(conn, pending, False, settings)
            store.log_event(conn, "video_late", user_id, payload={"checkin_id": pending["id"]})
            return {"result": "problem", "problem": "late", "checkin_id": pending["id"], "lessons": lessons}
        if problem:
            store.log_event(conn, "video_rejected", user_id,
                            payload={"problem": problem, "checkin_id": (pending or {}).get("id")})
            return {"result": "problem", "problem": problem}

        conn.execute("UPDATE checkins SET status = 'accepted', video_file_id = ?, video_unique_id = ?, "
                     "video_received_at = ?, updated_at = ? WHERE id = ?",
                     (file_id, unique_id, clock.iso(received_at), store.now(), pending["id"]))
        lessons = _close_checkin(conn, pending, True, settings)
        store.log_event(conn, "video_accepted", user_id,
                        payload={"checkin_id": pending["id"], "message_id": message_id})
        return {"result": "accepted", "checkin_id": pending["id"], "geo": pending["geo"],
                "distance_m": pending["distance_m"], "lessons": lessons,
                "whole_day": bool(settings["checkin_once_per_day"])}


# ── Планировщик ───────────────────────────────────────────────────────────────

def expire_videos(now: Optional[datetime] = None) -> int:
    """Кругляшок не пришёл в срок — отметка без видео, уроки на проверку."""
    now = now or clock.now_utc()
    count = 0
    with store.tx() as conn:
        settings = store.get_settings(conn)
        limit = timedelta(seconds=settings["video_note_deadline_sec"])
        for checkin in store.rows(conn.execute("SELECT * FROM checkins WHERE status = 'await_video'")):
            if now - clock.parse(checkin["created_at"]) <= limit:
                continue
            conn.execute("UPDATE checkins SET status = 'no_video', updated_at = ? WHERE id = ?",
                         (store.now(), checkin["id"]))
            _close_checkin(conn, checkin, False, settings)
            store.log_event(conn, "video_expired", checkin["user_id"], payload={"checkin_id": checkin["id"]})
            count += 1
    return count


def mark_no_checkin(now: Optional[datetime] = None) -> int:
    """Урок идёт review_after_min минут, а отметки нет — в очередь администратору."""
    now = now or clock.now_utc()
    count = 0
    with store.tx() as conn:
        settings = store.get_settings(conn)
        waiting = set()
        for checkin in store.rows(conn.execute("SELECT lesson_ids FROM checkins WHERE status = 'await_video'")):
            waiting.update(store.loads(checkin["lesson_ids"]) or [])
        border = clock.iso(now - timedelta(minutes=settings["review_after_min"]))
        for lesson in store.rows(conn.execute(
                "SELECT * FROM planned_lessons WHERE status = 'planned' AND starts_at <= ?", (border,))):
            if not d.due_for_review(lesson, now, settings["review_after_min"], pending=lesson["id"] in waiting):
                continue
            _update_lesson(conn, lesson["id"], {"status": d.NO_CHECKIN})
            # Одна карточка и одно «урок идёт, а отметки нет» на блок, а не на каждый урок
            missed = dict(lesson, status=d.NO_CHECKIN)
            _enqueue_once_per_block(conn, missed, "review", settings, open_cards_only=True)
            if settings["notify_teacher_late"]:
                _enqueue_once_per_block(conn, missed, "late_teacher", settings)
            count += 1
    return count


def remind_before(now: Optional[datetime] = None) -> int:
    """За remind_before_min минут до первого урока в школе — напомнить отметиться, если отметки
    ещё нет. В другой школе в тот же день — своё напоминание (domain.soon_reminders)."""
    now = now or clock.now_utc()
    count = 0
    with store.tx() as conn:
        settings = store.get_settings(conn)
        minutes = settings["remind_before_min"]
        if minutes <= 0:
            return 0
        # Уроки с полудня назад: начавшиеся тоже нужны — по ним видно, что урок продолжает блок
        lessons = store.rows(conn.execute(
            "SELECT * FROM planned_lessons WHERE starts_at >= ? AND starts_at <= ?",
            (clock.iso(now - timedelta(hours=12)), clock.iso(now + timedelta(minutes=minutes)))))
        for lesson in d.soon_reminders(lessons, now, minutes, settings["merge_gap_min"],
                                       bool(settings["checkin_once_per_day"])):
            before = conn.total_changes
            _enqueue(conn, lesson["id"], "soon_teacher")
            count += conn.total_changes > before
    return count


# ── Фото кабинета после последнего урока ──────────────────────────────────────

CLOSING_STATUS = {"await_photo": "ждём фото кабинета", "received": "фото кабинета", "missed": "нет фото кабинета"}


def _open_closing(conn, lesson: Dict[str, Any], requested: datetime, deadline_min: int, stamp: str) -> bool:
    """Запрос фото для последнего урока блока — один раз (lesson_id уникален). True — создан сейчас."""
    deadline_at = clock.parse(lesson["ends_at"]) + timedelta(minutes=deadline_min)
    cursor = conn.execute(
        "INSERT OR IGNORE INTO closings (user_id, school_id, date, lesson_id, status, requested_at, deadline_at, "
        "created_at, updated_at) VALUES (?, ?, ?, ?, 'await_photo', ?, ?, ?, ?)",
        (lesson["user_id"], lesson["school_id"], lesson["date"], lesson["id"], clock.iso(requested),
         clock.iso(deadline_at), stamp, stamp))
    return cursor.rowcount > 0


def request_closings(now: Optional[datetime] = None) -> int:
    """За close_photo_before_min минут до конца последнего урока блока (весь день в школе или уроки подряд) —
    напоминание выключить технику, закрыть окна, убрать мусор и прислать фото пустого кабинета
    (уведомление close_teacher). Срок вышел, фото нет — «нет фото кабинета» (missed): видно в панели
    и в группе, часы не меняются."""
    now = now or clock.now_utc()
    count = 0
    with store.tx() as conn:
        settings = store.get_settings(conn)
        stamp = store.now()
        _drop_misplaced_closings(conn, now, settings)
        conn.execute("UPDATE closings SET status = 'missed', updated_at = ? WHERE status = 'await_photo' "
                     "AND deadline_at <= ?", (stamp, clock.iso(now)))
        if not settings["close_photo_enabled"]:
            return 0
        deadline = settings["close_photo_deadline_min"]
        # Все уроки вокруг — и будущие: последний урок дня ещё может быть впереди
        lessons = store.rows(conn.execute("SELECT * FROM planned_lessons WHERE starts_at >= ? AND starts_at <= ?",
                                          (clock.iso(now - timedelta(days=1)), clock.iso(now + timedelta(days=1)))))
        for last in d.closing_due(lessons, now, settings["close_photo_before_min"], deadline, settings["merge_gap_min"],
                                  bool(settings["checkin_once_per_day"])):
            if _open_closing(conn, last, now, deadline, stamp):
                _enqueue(conn, last["id"], "close_teacher")
                count += 1
    return count


def _drop_misplaced_closings(conn, now: datetime, settings: Dict[str, Any]) -> None:
    """Запросы фото, поставленные не у последнего урока блока (ошибка до 01.12.2026: в перерыве между
    уроками бот считал день законченным), убираются — фото не прислано, и «нет фото» по ним быть не должно.
    Настоящий запрос придёт в конце дня."""
    since = (clock.today(now) - timedelta(days=1)).isoformat()
    for row in store.rows(conn.execute("SELECT * FROM closings WHERE status IN ('await_photo', 'missed') "
                                       "AND date >= ?", (since,))):
        lesson = store.row(conn.execute("SELECT * FROM planned_lessons WHERE id = ?", (row["lesson_id"],)).fetchone())
        if lesson and d.closing_misplaced(lesson, _block(conn, lesson, settings)):
            conn.execute("DELETE FROM closings WHERE id = ?", (row["id"],))
            store.log_event(conn, "closing_dropped", row["user_id"], payload={"closing_id": row["id"],
                                                                             "lesson_id": row["lesson_id"]})


def receive_closing_photo(user_id: int, file_id: str, unique_id: str, at: datetime, forwarded: bool = False,
                          media_group_id: Optional[str] = None) -> Optional[Dict[str, Any]]:
    """Фото от преподавателя — кабинет после уроков (domain.closing_for_photo).

    Итог: {"result": "ok", reply, late} | {"result": "problem", problem: forwarded|duplicate}
          | {"result": "too_early", time} | None — фото не про кабинет (идёт отметка или уроков рядом нет):
          бот ответит как раньше."""
    with store.tx() as conn:
        settings = store.get_settings(conn)
        if _pending(conn, user_id):
            return None                                    # идёт отметка — нужен кругляшок, а не фото
        deadline, before = settings["close_photo_deadline_min"], settings["close_photo_before_min"]
        around = store.rows(conn.execute(
            "SELECT * FROM planned_lessons WHERE user_id = ? AND starts_at >= ? AND starts_at <= ?",
            (user_id, clock.iso(at - timedelta(days=1)), clock.iso(at + timedelta(days=1)))))
        state, lesson = d.closing_for_photo(around, at, before, deadline, settings["merge_gap_min"],
                                            bool(settings["checkin_once_per_day"]))
        stamp = store.now()
        closing = None
        if state == "due":
            _open_closing(conn, lesson, at, deadline, stamp)
            closing = store.row(conn.execute("SELECT * FROM closings WHERE lesson_id = ?", (lesson["id"],)).fetchone())
        elif state == "early":
            opens = clock.parse(lesson["ends_at"]) - timedelta(minutes=before)
            return {"result": "too_early", "time": clock.hhmm(opens)}
        else:
            # Фото после срока или ещё одно — к последнему запросу сегодня
            closing = store.row(conn.execute("SELECT * FROM closings WHERE user_id = ? AND date = ? ORDER BY id DESC LIMIT 1",
                                             (user_id, clock.today(at).isoformat())).fetchone())
        if not closing:
            return None
        if forwarded:
            return {"result": "problem", "problem": "forwarded"}
        photos = store.loads(closing["photos"]) or []
        duplicate = conn.execute("SELECT 1 FROM closings WHERE instr(photos, ?) > 0", (f'"{unique_id}"',)).fetchone()
        if duplicate:
            return {"result": "problem", "problem": "duplicate"}
        same_album = bool(media_group_id) and closing.get("media_group_id") == media_group_id
        photos.append({"file_id": file_id, "unique_id": unique_id, "at": clock.iso(at)})
        conn.execute("UPDATE closings SET status = 'received', photos = ?, media_group_id = ?, received_at = ?, "
                     "updated_at = ? WHERE id = ?",
                     (store.dumps(photos), media_group_id or closing.get("media_group_id"),
                      closing.get("received_at") or clock.iso(at), stamp, closing["id"]))
        store.log_event(conn, "closing_photo", user_id, payload={"closing_id": closing["id"], "count": len(photos)})
        return {"result": "ok", "reply": not same_album, "late": closing["status"] == "missed"}


def closing_photo(closing_id: int, index: int) -> str:
    """file_id фото кабинета — для показа в панели (скачивает бот)."""
    with store.tx() as conn:
        row = conn.execute("SELECT photos FROM closings WHERE id = ?", (closing_id,)).fetchone()
    photos = store.loads(row[0]) if row else None
    if not photos or not 0 <= index < len(photos):
        raise NotFound("Фото не найдено")
    return photos[index]["file_id"]


def mark_closing_report(closing_id: int, field: str, chat_id: int, message_id: int) -> None:
    if field not in ("report_message_id", "missed_message_id"):
        raise ValueError(field)
    with store.tx() as conn:
        conn.execute(f"UPDATE closings SET report_chat_id = ?, {field} = ?, updated_at = ? WHERE id = ?",
                     (chat_id, message_id, store.now(), closing_id))


def _closing_view(closing: Dict[str, Any]) -> Dict[str, Any]:
    photos = store.loads(closing.get("photos")) or []
    received = clock.parse(closing.get("received_at")) if closing.get("received_at") else None
    return {"id": closing["id"], "status": closing["status"],
            "status_label": CLOSING_STATUS.get(closing["status"], closing["status"]), "photos": len(photos),
            "received_at": clock.hhmm(received) if received else None,
            "deadline": clock.hhmm(clock.parse(closing["deadline_at"]))}


def _daily_jobs(now: datetime) -> bool:
    """Раз в сутки после 03:00: снимок базы для бэкапа и чистка старого журнала шагов."""
    local = clock.local(now)
    today = local.date().isoformat()
    if local.hour < DAILY_JOBS_HOUR:
        return False
    with store.tx() as conn:
        if store.job_value(conn, "daily") == today:
            return False
        border = clock.iso(now - timedelta(days=EVENTS_KEEP_DAYS))
        conn.execute("DELETE FROM events WHERE created_at < ?", (border,))
        store.set_job_value(conn, "daily", today)
    store.snapshot(config.CHECKIN_BACKUP_FILE)
    return True


def tick(now: Optional[datetime] = None) -> Dict[str, Any]:
    """Один шаг планировщика. Статусы меняются и без бота; отправка — отдельно (очередь)."""
    now = now or clock.now_utc()
    database = db.load_db()
    return {
        "reconcile": reconcile(now, database),
        "expired": expire_videos(now),
        "no_checkin": mark_no_checkin(now),
        "soon": remind_before(now),
        "closings": request_closings(now),
        "daily": _daily_jobs(now),
    }


# ── Решения администратора ────────────────────────────────────────────────────

ACTIONS = ("approve", "reject", "cancel", "reopen")


def _target(lesson: Dict[str, Any], action: str, now: datetime) -> Optional[Dict[str, Any]]:
    """Что станет с уроком, или CheckinError — почему нельзя. None — уже так."""
    status = lesson["status"]
    started = clock.parse(lesson["starts_at"]) <= now
    title = f"{lesson.get('teacher_name', '')}, {_summary(lesson)['date']} {_summary(lesson)['start']}"
    if action in ("approve", "reject"):
        if status == d.CANCELLED:
            raise CheckinError(f"{title}: урок отменён — сначала верните его")
        # Урок со спорной отметкой можно решить и до начала: отметка на весь день — утром
        if not started and not lesson.get("checkin_id"):
            raise CheckinError(f"{title}: урок ещё не начался")
        target = d.APPROVED if action == "approve" else d.REJECTED
        return None if status == target else {"status": target}
    if action == "cancel":
        if status == d.CANCELLED:
            return None
        return {"status": d.CANCELLED, "cancel_source": d.BY_ADMIN}
    # reopen
    if status != d.CANCELLED:
        return None
    if lesson.get("cancel_source") != d.BY_ADMIN:
        raise CheckinError(f"{title}: урок отменён праздником или отменой — уберите их в календаре")
    return {"status": d.NO_CHECKIN if started else d.PLANNED, "cancel_source": ""}


def decide(user: Dict[str, Any], lesson_ids: Iterable[int], action: str, reason: str,
           now: Optional[datetime] = None) -> List[Dict[str, Any]]:
    """Засчитать / не засчитывать / отменить / вернуть — один урок или пачку.
    Пачка проходит целиком или никак: сначала проверяем все уроки, потом пишем."""
    if action not in ACTIONS:
        raise CheckinError("Неизвестное действие")
    reason = _need_reason(reason)
    now = now or clock.now_utc()
    ids = list(dict.fromkeys(lesson_ids))
    with store.tx() as conn:
        settings = store.get_settings(conn)
        lessons = [_lesson(conn, i) for i in ids]
        plan = [(lesson, _target(lesson, action, now)) for lesson in lessons]
        stamp = store.now()
        result = []
        for lesson, change in plan:
            if change is None:
                result.append(lesson)
                continue
            fields = dict(change, reviewed_by=user.get("id"), reviewed_at=stamp)
            if action == "cancel":
                fields["note"] = reason
            _update_lesson(conn, lesson["id"], fields)
            if change["status"] == d.NO_CHECKIN:
                _enqueue_once_per_block(conn, dict(lesson, **fields), "review", settings, open_cards_only=True)
            after = dict(lesson, **fields)
            store.audit(conn, user, "lesson", lesson["id"], action, _snap(lesson), _snap(after), reason)
            result.append(after)
    return result


def set_hours(user: Dict[str, Any], lesson_id: int, hours: Optional[float], reason: str) -> Dict[str, Any]:
    """Ручные часы урока (главнее статуса). None — вернуть часы по расписанию."""
    reason = _need_reason(reason)
    if hours is not None:
        if not 0 <= hours <= 12 or round(hours * 4) != hours * 4:
            raise CheckinError("Часы — от 0 до 12, шагом в четверть часа")
    with store.tx() as conn:
        lesson = _lesson(conn, lesson_id)
        if lesson.get("hours_override") == hours:
            return lesson
        _update_lesson(conn, lesson_id, {"hours_override": hours, "reviewed_by": user.get("id"),
                                         "reviewed_at": store.now()})
        after = dict(lesson, hours_override=hours)
        store.audit(conn, user, "lesson", lesson_id, "hours", _snap(lesson), _snap(after), reason)
        return after


def add_lesson(user: Dict[str, Any], teacher_id: int, class_id: int, day: str, start: str, end: str,
               room: str, reason: str, now: Optional[datetime] = None) -> Dict[str, Any]:
    """Разовый урок вне расписания: перенос, дополнительное занятие. Сверка его не трогает."""
    reason = _need_reason(reason)
    if end <= start:
        raise CheckinError("Урок должен заканчиваться позже, чем начинается")
    now = now or clock.now_utc()
    database = db.load_db()
    teacher = db.find_user(database, teacher_id)
    if not teacher:
        raise NotFound("Сотрудник не найден")
    if not teacher.get("checkin_tracked"):
        raise CheckinError("Сотрудник не отмечается в боте — сначала включите ему отметки")
    cls = db.find_class(database, class_id)
    school = db.find_school(database, cls["school_id"]) if cls else None
    if not cls or not school:
        raise NotFound("Класс не найден")
    when = date.fromisoformat(day)
    starts_at, ends_at = clock.at(when, start), clock.at(when, end)
    lesson = {
        "entry_id": None, "date": when.isoformat(), "user_id": teacher_id, "original_user_id": None,
        "school_id": school["id"], "class_id": cls["id"], "teacher_name": teacher.get("name", ""),
        "school_name": school.get("name", ""), "class_name": cls.get("name", ""), "room": (room or "").strip(),
        "starts_at": clock.iso(starts_at), "ends_at": clock.iso(ends_at),
        "status": d.PLANNED if starts_at > now else d.NO_CHECKIN, "cancel_source": "", "note": reason,
    }
    with store.tx() as conn:
        stamp = store.now()
        cursor = conn.execute(f"INSERT INTO planned_lessons ({', '.join(INSERT_FIELDS)}, created_at, updated_at) "
                              f"VALUES ({', '.join('?' * len(INSERT_FIELDS))}, ?, ?)",
                              (*[lesson[f] for f in INSERT_FIELDS], stamp, stamp))
        lesson["id"] = cursor.lastrowid
        if lesson["status"] == d.NO_CHECKIN:
            _enqueue(conn, lesson["id"], "review")
        store.audit(conn, user, "lesson", lesson["id"], "create", None, _snap(lesson), reason)
    return lesson


# ── Табель: передать урок другому, убрать урок ────────────────────────────────

def _teacher_for_transfer(database: Dict[str, Any], user_id: int) -> Dict[str, Any]:
    teacher = db.find_user(database, user_id)
    if not teacher or db.is_superadmin(teacher):
        raise NotFound("Сотрудник не найден")
    if not any(db.POST_TEACHER in posts for posts in (teacher.get("posts") or {}).values()):
        raise CheckinError(f"{teacher.get('name', 'Сотрудник')} — не учитель")
    return teacher


def transfer_lesson(user: Dict[str, Any], to_user_id: int, reason: str, lesson_id: Optional[int] = None,
                    entry_ids: Optional[List[int]] = None, day: Optional[str] = None,
                    now: Optional[datetime] = None) -> Dict[str, Any]:
    """Урок провёл другой учитель (замена задним числом) — час уходит ему целиком.

    Урок из «Отметок» (lesson_id): только начавшийся; новый учитель — в user_id, прежний —
    в original_user_id (вернули исходному — пусто), урок засчитан, правка — в истории с причиной.
    Урок по расписанию (entry_ids + day): замена в календаре на этот день по каждому занятию урока."""
    reason = _need_reason(reason)
    now = now or clock.now_utc()
    database = db.load_db()
    teacher = _teacher_for_transfer(database, to_user_id)
    if lesson_id is None:
        if not entry_ids or not day:
            raise CheckinError("Не выбран урок")
        date.fromisoformat(day)
        for entry_id in dict.fromkeys(entry_ids):
            add_exception(user, {"kind": d.SUBSTITUTE, "date_from": day, "date_to": day, "entry_id": entry_id,
                                 "substitute_user_id": to_user_id, "reason": reason})
        return {"ok": True}
    with store.tx() as conn:
        lesson = _lesson(conn, lesson_id)
        if lesson["status"] == d.CANCELLED:
            raise CheckinError("Урок отменён — сначала верните его")
        if clock.parse(lesson["starts_at"]) > now:
            raise CheckinError("Урок ещё не начался — замену на будущее оформите в «Отметки» → «Календарь»")
        if lesson.get("user_id") == to_user_id:
            raise CheckinError("Урок уже у этого учителя")
        busy = conn.execute(
            "SELECT 1 FROM planned_lessons WHERE user_id = ? AND id != ? AND status != ? "
            "AND starts_at < ? AND ends_at > ?",
            (to_user_id, lesson_id, d.CANCELLED, lesson["ends_at"], lesson["starts_at"])).fetchone()
        if busy:
            raise CheckinError(f"У {teacher.get('name', 'учителя')} в это время свой урок")
        original = lesson.get("original_user_id") or lesson.get("user_id")
        fields = {"user_id": to_user_id, "original_user_id": None if original == to_user_id else original,
                  "teacher_name": teacher.get("name", ""), "status": d.APPROVED, "late_minutes": None, "flag": "",
                  "note": reason, "reviewed_by": user.get("id"), "reviewed_at": store.now()}
        _update_lesson(conn, lesson_id, fields)
        after = dict(lesson, **fields)
        store.audit(conn, user, "lesson", lesson_id, "transfer", _snap(lesson), _snap(after), reason)
        return after


def void_lesson(user: Dict[str, Any], reason: str, lesson_id: Optional[int] = None,
                entry_ids: Optional[List[int]] = None, day: Optional[str] = None) -> Dict[str, Any]:
    """Убрать урок из табеля: урок из «Отметок» — отменить (вернуть — «Вернуть урок»);
    урок по расписанию — отмена в календаре на этот день (вернуть — удалить её в «Календаре»)."""
    reason = _need_reason(reason)
    if lesson_id is not None:
        decide(user, [lesson_id], "cancel", reason)
        return {"ok": True}
    if not entry_ids or not day:
        raise CheckinError("Не выбран урок")
    date.fromisoformat(day)
    for entry_id in dict.fromkeys(entry_ids):
        add_exception(user, {"kind": d.CANCEL, "date_from": day, "date_to": day, "entry_id": entry_id,
                             "reason": reason})
    return {"ok": True}


# ── Календарь: праздники, отмены, замены ──────────────────────────────────────

MAX_EXCEPTION_DAYS = 366


def add_exception(user: Dict[str, Any], data: Dict[str, Any]) -> Dict[str, Any]:
    kind = data.get("kind")
    if kind not in d.EXCEPTION_KINDS:
        raise CheckinError("Неизвестный вид исключения")
    reason = _need_reason(data.get("reason"))
    first = date.fromisoformat(data["date_from"])
    last = date.fromisoformat(data.get("date_to") or data["date_from"])
    if last < first:
        raise CheckinError("Дата «по» раньше даты «с»")
    if (last - first).days >= MAX_EXCEPTION_DAYS:
        raise CheckinError("Слишком длинный период — не больше года")

    database = db.load_db()
    school_id, entry_id = data.get("school_id"), data.get("entry_id")
    user_id, substitute = data.get("user_id"), data.get("substitute_user_id")
    if school_id is not None and not db.find_school(database, school_id):
        raise NotFound("Школа не найдена")
    if entry_id is not None and not any(e.get("id") == entry_id for e in database.get("schedule", [])):
        raise NotFound("Занятие не найдено")
    for uid in (user_id, substitute):
        if uid is not None and not db.find_user(database, uid):
            raise NotFound("Сотрудник не найден")

    if kind == d.HOLIDAY and (entry_id or user_id or substitute):
        raise CheckinError("Праздник — для всех школ или одной школы")
    if kind == d.CANCEL:
        if substitute is not None:
            raise CheckinError("Для замены выберите вид «Замена»")
        if entry_id is None and user_id is None and school_id is None:
            raise CheckinError("Выберите, что отменить: занятие, преподавателя или школу")
    if kind == d.SUBSTITUTE:
        if substitute is None:
            raise CheckinError("Выберите, кто заменяет")
        if entry_id is None and user_id is None:
            raise CheckinError("Выберите занятие или преподавателя, которого заменяют")
        if substitute == user_id:
            raise CheckinError("Преподаватель не может заменять сам себя")
        # Заменяющий без отметок в боте тоже можно: его часы посчитает расписание (domain.month_lessons)

    scope = data.get("scope") or ""
    if scope not in ("", d.SCOPE_SCHOOL, d.SCOPE_KINDERGARTEN):
        raise CheckinError("Для кого каникулы: все, школьные классы или детские сады")
    row = {"kind": kind, "date_from": first.isoformat(), "date_to": last.isoformat(), "school_id": school_id,
           "scope": scope if kind == d.HOLIDAY else "",
           "entry_id": entry_id, "user_id": user_id,
           "substitute_user_id": substitute if kind == d.SUBSTITUTE else None,
           "reason": reason, "created_by": user.get("id"), "created_at": store.now()}
    with store.tx() as conn:
        cursor = conn.execute(f"INSERT INTO exceptions ({', '.join(row)}) VALUES ({', '.join('?' * len(row))})",
                              tuple(row.values()))
        row["id"] = cursor.lastrowid
        store.audit(conn, user, "exception", row["id"], "create", None, row, reason)
    reconcile(database=database)
    return row


def delete_exception(user: Dict[str, Any], exception_id: int, reason: str = "") -> None:
    with store.tx() as conn:
        found = store.row(conn.execute("SELECT * FROM exceptions WHERE id = ?", (exception_id,)).fetchone())
        if not found:
            raise NotFound("Исключение не найдено")
        conn.execute("DELETE FROM exceptions WHERE id = ?", (exception_id,))
        store.audit(conn, user, "exception", exception_id, "delete", found, None, (reason or "").strip())
    reconcile()


def list_exceptions(start: Optional[date] = None, end: Optional[date] = None) -> List[Dict[str, Any]]:
    database = db.load_db()
    names = {u["id"]: u.get("name", "") for u in database.get("users", [])}
    schools = {s["id"]: s.get("name", "") for s in database.get("schools", [])}
    entries = {e["id"]: e for e in database.get("schedule", [])}
    query, args = "SELECT * FROM exceptions", []
    if start and end:
        query += " WHERE date_to >= ? AND date_from <= ?"
        args = [start.isoformat(), end.isoformat()]
    with store.tx() as conn:
        rows = store.rows(conn.execute(query + " ORDER BY date_from DESC, id DESC", args))
    for row in rows:
        entry = entries.get(row.get("entry_id"))
        row["school"] = schools.get(row.get("school_id"), "")
        row["teacher"] = names.get(row.get("user_id"), "")
        row["substitute"] = names.get(row.get("substitute_user_id"), "")
        row["entry"] = (f"{db.class_name(database, entry['class_id'])}, {entry['start']}–{entry['end']}"
                        if entry else "")
        row["author"] = names.get(row.get("created_by"), "")
    return rows


# ── Просмотр для панели ───────────────────────────────────────────────────────

def _state(lesson: Dict[str, Any], now: datetime) -> str:
    """Цвет строки в «Сегодня»: пришёл / опоздал / нет отметки / на проверке / идёт / впереди / отменён."""
    status = lesson["status"]
    if status in (d.CHECKED_IN, d.APPROVED, d.BY_SCHEDULE):
        return "ok"
    if status == d.LATE:
        return "late"
    if status in (d.NO_CHECKIN, d.REJECTED):
        return "missing"
    if status == d.NEEDS_REVIEW:
        return "review"
    if status == d.CANCELLED:
        return "cancelled"
    return "now" if clock.parse(lesson["starts_at"]) <= now else "ahead"


def present(lesson: Dict[str, Any], checkin: Optional[Dict[str, Any]], names: Dict[int, str],
            star_days: set, now: datetime, lesson_as_hour: bool = False) -> Dict[str, Any]:
    """Урок для панели и Excel: время по Ташкенту строками, подписи по-русски."""
    flags = [f for f in (lesson.get("flag") or "").split(",") if f]
    minutes = d.counted_minutes(lesson, lesson_as_hour)
    item = dict(_summary(lesson))
    item.update({
        "status_label": STATUS_LABELS.get(lesson["status"], lesson["status"]),
        "state": _state(lesson, now),
        "user_id": lesson.get("user_id"), "teacher": lesson.get("teacher_name", ""),
        "original_teacher": names.get(lesson.get("original_user_id"), "") if lesson.get("original_user_id") else "",
        "school_id": lesson.get("school_id"), "class_id": lesson.get("class_id"), "room": lesson.get("room", ""),
        "entry_id": lesson.get("entry_id"), "one_off": lesson.get("entry_id") is None,
        # Урок по расписанию (часы без отметки): записи в «Отметках» нет, у него — занятия всех классов
        "source": lesson.get("source") or "checkin", "entry_ids": lesson.get("entry_ids") or [],
        "late_minutes": lesson.get("late_minutes"),
        "flags": flags, "flag_labels": [FLAG_LABELS.get(f, f) for f in flags],
        "note": lesson.get("note", ""), "cancel_source": lesson.get("cancel_source", ""),
        "minutes": minutes, "hours": d.hours(minutes), "hours_override": lesson.get("hours_override"),
        "duration_minutes": d.duration_minutes(lesson),
        "stars_given": (lesson.get("class_id"), lesson["date"]) in star_days,
        "reviewed_by": names.get(lesson.get("reviewed_by"), "") if lesson.get("reviewed_by") else "",
        "reviewed_at": lesson.get("reviewed_at"),
        "checkin": None,
    })
    if checkin:
        item["checkin"] = {
            "id": checkin["id"], "at": clock.hhmm(clock.parse(checkin["created_at"])),
            "created_at": checkin["created_at"], "status": checkin["status"], "geo": checkin.get("geo"),
            "distance_m": checkin.get("distance_m"), "video": bool(checkin.get("video_file_id")),
        }
    return item


def _present_many(conn, lessons: List[Dict[str, Any]], database: Dict[str, Any], now: datetime) -> List[Dict[str, Any]]:
    names = {u["id"]: u.get("name", "") for u in database.get("users", [])}
    stars = d.star_days(database)
    ids = sorted({l["checkin_id"] for l in lessons if l.get("checkin_id")})
    checkins = {}
    for chunk in range(0, len(ids), 500):
        part = ids[chunk:chunk + 500]
        for row in conn.execute(f"SELECT * FROM checkins WHERE id IN ({', '.join('?' * len(part))})", part):
            checkins[row["id"]] = dict(row)
    as_hour = bool(store.get_settings(conn)["lesson_as_hour"])
    # Фото кабинета — у последнего урока блока
    closings: Dict[int, Dict[str, Any]] = {}
    lesson_ids = [l["id"] for l in lessons if l.get("id")]
    for chunk in range(0, len(lesson_ids), 500):
        part = lesson_ids[chunk:chunk + 500]
        for row in conn.execute(f"SELECT * FROM closings WHERE lesson_id IN ({', '.join('?' * len(part))})", part):
            closings[row["lesson_id"]] = _closing_view(dict(row))
    items = [present(l, checkins.get(l.get("checkin_id")), names, stars, now, as_hour) for l in lessons]
    for item in items:
        item["closing"] = closings.get(item.get("id"))
    return items


def day_view(day: date, now: Optional[datetime] = None) -> Dict[str, Any]:
    now = now or clock.now_utc()
    database = db.load_db()
    reconcile(now, database)
    with store.tx() as conn:
        lessons = store.rows(conn.execute("SELECT * FROM planned_lessons WHERE date = ? ORDER BY starts_at, id",
                                          (day.isoformat(),)))
        items = _present_many(conn, lessons, database, now)
    counts: Dict[str, int] = {}
    for item in items:
        counts[item["state"]] = counts.get(item["state"], 0) + 1
    return {"date": day.isoformat(), "today": clock.today(now).isoformat(), "now": clock.hhmm(now),
            "lessons": items, "counts": counts}


def queue(now: Optional[datetime] = None) -> List[Dict[str, Any]]:
    """Ждут решения: нет отметки и спорные — от старых к новым."""
    now = now or clock.now_utc()
    database = db.load_db()
    with store.tx() as conn:
        lessons = store.rows(conn.execute(
            "SELECT * FROM planned_lessons WHERE status IN (?, ?) ORDER BY starts_at, id LIMIT ?",
            (d.NO_CHECKIN, d.NEEDS_REVIEW, QUEUE_LIMIT)))
        return _present_many(conn, lessons, database, now)


def _audit_rows(rows: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    for row in rows:
        row["before"] = store.loads(row.get("before"))
        row["after"] = store.loads(row.get("after"))
    return rows


def lesson_detail(lesson_id: int, now: Optional[datetime] = None) -> Dict[str, Any]:
    now = now or clock.now_utc()
    database = db.load_db()
    with store.tx() as conn:
        lesson = _lesson(conn, lesson_id)
        item = _present_many(conn, [lesson], database, now)[0]
        if lesson.get("checkin_id"):
            checkin = store.row(conn.execute("SELECT * FROM checkins WHERE id = ?", (lesson["checkin_id"],)).fetchone())
            if checkin:
                school = db.find_school(database, checkin.get("school_id") or lesson["school_id"]) or {}
                item["checkin"].update({"lat": checkin["lat"], "lon": checkin["lon"],
                                        "accuracy_m": checkin["accuracy_m"],
                                        "video_received_at": checkin["video_received_at"],
                                        "report_chat_id": checkin["report_chat_id"],
                                        "report_message_id": checkin["report_message_id"],
                                        # Для карты в окне урока: школа и её круг
                                        "school": {"lat": school.get("lat"), "lon": school.get("lon"),
                                                   "radius_m": school.get("radius_m") or d.DEFAULT_RADIUS_M}})
        item["history"] = _audit_rows(store.rows(conn.execute(
            "SELECT * FROM audit_log WHERE entity = 'lesson' AND entity_id = ? ORDER BY id", (lesson_id,))))
    return item


def audit_page(before_id: Optional[int] = None, limit: int = 50) -> List[Dict[str, Any]]:
    limit = max(1, min(int(limit), 200))
    with store.tx() as conn:
        if before_id:
            rows = conn.execute("SELECT * FROM audit_log WHERE id < ? ORDER BY id DESC LIMIT ?", (before_id, limit))
        else:
            rows = conn.execute("SELECT * FROM audit_log ORDER BY id DESC LIMIT ?", (limit,))
        return _audit_rows(store.rows(rows))


def tg_state(user: Dict[str, Any]) -> str:
    """Telegram сотрудника: bound — привязан, blocked — остановил бота, none — не привязан
    (код для бота у него на карточке сотрудника)."""
    if user.get("tg_id"):
        return "blocked" if user.get("tg_blocked_at") else "bound"
    return "none"


def teachers(database: Optional[Dict[str, Any]] = None, now: Optional[datetime] = None) -> List[Dict[str, Any]]:
    """Сотрудники для раздела «Отметки» — белый список полей: без паролей и кода приглашения."""
    database = database if database is not None else db.load_db()
    now = now or clock.now_utc()
    rows = []
    for user in database.get("users", []):
        rows.append({
            "id": user["id"], "name": user.get("name", ""), "role": user.get("role"),
            "school_ids": list(user.get("school_ids") or []),
            "checkin_tracked": bool(user.get("checkin_tracked")),
            "posts": dict(user.get("posts") or {}),
            "hourly_rate": user.get("hourly_rate"), "lang": user.get("lang") or "ru",
            "tg_bound": bool(user.get("tg_id")), "tg_username": user.get("tg_username"),
            "tg_blocked": bool(user.get("tg_blocked_at")), "consent": bool(user.get("consent_at")),
            "tg": tg_state(user),
        })
    return sorted(rows, key=lambda r: (r["name"] or "").lower())


def readiness(database: Dict[str, Any], now: datetime) -> Dict[str, Any]:
    """Что мешает отметкам работать: показываем администратору, а не молчим."""
    tracked = tracked_ids(database)
    classes = {c["id"]: c for c in database.get("classes", [])}
    users = {u["id"]: u for u in database.get("users", [])}
    today = clock.today(now)
    active = [e for e in database.get("schedule", []) if d.entry_active_on(e, today) or
              (d.entry_bounds(e)[0] or today) > today]
    # Школы, где кто-то отмечается: по его занятиям и по школам в карточке сотрудника
    tracked_schools = {classes[e["class_id"]]["school_id"] for e in active
                       if e.get("user_id") in tracked and e.get("class_id") in classes}
    for uid in tracked:
        tracked_schools.update((users.get(uid) or {}).get("school_ids") or [])
    with_lessons = {e.get("user_id") for e in active}
    schools = [s for s in database.get("schools", []) if s["id"] in tracked_schools and not d.has_coords(s)]
    without_teacher = [e for e in active if e.get("class_id") in classes
                       and classes[e["class_id"]]["school_id"] in tracked_schools
                       and e.get("user_id") not in tracked]
    staff = [users[i] for i in tracked if i in users]
    return {
        "schools_without_coords": [{"id": s["id"], "name": s.get("name", "")} for s in schools],
        "tracked_without_telegram": [{"id": u["id"], "name": u.get("name", "")}
                                     for u in staff if not u.get("tg_id")],
        "blocked_bot": [{"id": u["id"], "name": u.get("name", "")} for u in staff if u.get("tg_blocked_at")],
        "tracked_without_lessons": [{"id": u["id"], "name": u.get("name", "")} for u in staff
                                    if u["id"] not in with_lessons],
        "entries_without_tracked_teacher": [
            {"id": e["id"], "class": classes[e["class_id"]].get("name", ""), "weekday": e.get("weekday"),
             "start": e.get("start"), "teacher": (users.get(e.get("user_id")) or {}).get("name", "")}
            for e in without_teacher],
    }


def settings_view() -> Dict[str, Any]:
    values = store.get_settings()
    return {"values": {k: v for k, v in values.items() if not store.SETTINGS[k].get("hidden")},
            "fields": [{"key": k, "label": spec["label"], "description": spec["description"],
                        "type": {bool: "bool", date: "date"}.get(spec["type"], "int"),
                        "min": spec.get("min"), "max": spec.get("max")}
                       for k, spec in store.SETTINGS.items() if not spec.get("hidden")]}


def update_settings(user: Dict[str, Any], values: Dict[str, Any]) -> Dict[str, Any]:
    clean = {}
    for key, value in values.items():
        if key not in store.SETTINGS or store.SETTINGS[key].get("hidden"):
            raise CheckinError("Такой настройки нет")
        try:
            clean[key] = store.clean_setting(key, value)
        except ValueError as exc:
            raise CheckinError(str(exc))
    with store.tx() as conn:
        before = store.get_settings(conn)
        changed = {k: v for k, v in clean.items() if before.get(k) != v}
        for key, value in changed.items():
            store.set_setting(conn, key, value)
        if changed:
            store.audit(conn, user, "settings", None, "update", {k: before[k] for k in changed}, changed)
    if "lesson_horizon_days" in changed:
        reconcile()
    return settings_view()


def overview(now: Optional[datetime] = None) -> Dict[str, Any]:
    now = now or clock.now_utc()
    database = db.load_db()
    with store.tx() as conn:
        settings = store.get_settings(conn)
        waiting = conn.execute("SELECT COUNT(*) FROM planned_lessons WHERE status IN (?, ?)",
                               (d.NO_CHECKIN, d.NEEDS_REVIEW)).fetchone()[0]
        today = conn.execute("SELECT COUNT(*) FROM planned_lessons WHERE date = ? AND status != ?",
                             (clock.today(now).isoformat(), d.CANCELLED)).fetchone()[0]
    return {
        "bot": {"enabled": config.BOT_ENABLED, "username": config.BOT_USERNAME or None},
        "chat_connected": bool(settings["report_chat_id"]),
        "today": clock.today(now).isoformat(), "now": clock.hhmm(now),
        "counts": {"queue": waiting, "today": today, "tracked": len(tracked_ids(database))},
        "readiness": readiness(database, now),
    }


# ── Школы и сотрудники (поля отметок) ─────────────────────────────────────────

def set_school_location(user: Dict[str, Any], school_id: int, address: str, lat: Optional[float],
                        lon: Optional[float], radius_m: int) -> Dict[str, Any]:
    if (lat is None) != (lon is None):
        raise CheckinError("Укажите и широту, и долготу — или очистите обе")
    result: Dict[str, Any] = {}

    def _apply(database: Dict[str, Any]):
        school = db.find_school(database, school_id)
        if not school:
            raise NotFound("Школа не найдена")
        fields = ("address", "lat", "lon", "radius_m")
        result["before"] = {f: school.get(f) for f in fields}
        school.update(address=(address or "").strip(), lat=lat, lon=lon, radius_m=radius_m)
        result["after"] = {f: school.get(f) for f in fields}
        result["school"] = dict(school)
        return None if result["before"] != result["after"] else db.NO_SAVE

    db.transaction(_apply)
    if result["before"] != result["after"]:
        with store.tx() as conn:
            store.audit(conn, user, "school", school_id, "location", result["before"], result["after"])
    # И без изменений: точку могли поставить раньше, чем появился пересчёт — «Сохранить» ещё раз
    result["school"]["rechecked"] = recheck_school_geo(user, result["school"])
    return result["school"]


def recheck_school_geo(user: Dict[str, Any], school: Dict[str, Any]) -> int:
    """Точку школы поставили или поправили — отметки «у школы нет координат» и «далеко от школы»
    пересчитываются по той же геолокации (domain.recheck_geo). Правка — в истории урока с причиной."""
    if not d.has_coords(school):
        return 0
    count = 0
    with store.tx() as conn:
        settings = store.get_settings(conn)
        lessons = store.rows(conn.execute(
            "SELECT * FROM planned_lessons WHERE school_id = ? AND status = ? AND checkin_id IS NOT NULL "
            "AND (flag LIKE ? OR flag LIKE ?)",
            (school["id"], d.NEEDS_REVIEW, f"%{d.FLAG_NO_COORDS}%", f"%{d.FLAG_FAR}%")))
        for lesson in lessons:
            checkin = store.row(conn.execute("SELECT * FROM checkins WHERE id = ?", (lesson["checkin_id"],)).fetchone())
            change = d.recheck_geo(lesson, checkin or {}, school, settings["grace_minutes"])
            if not change:
                continue
            fields = {"status": change["status"], "flag": change["flag"]}
            _update_lesson(conn, lesson["id"], fields)
            conn.execute("UPDATE checkins SET geo = ?, distance_m = ?, updated_at = ? WHERE id = ?",
                         (change["geo"], change["distance_m"], store.now(), checkin["id"]))
            store.audit(conn, user, "lesson", lesson["id"], "recheck", _snap(lesson), _snap(dict(lesson, **fields)),
                        "У школы отмечено место на карте — отметка сверена заново")
            count += 1
    return count


def school_points(school_id: int, days: int = 30, now: Optional[datetime] = None) -> List[Dict[str, Any]]:
    """Откуда преподаватели отмечались в этой школе за days дней — точками на карте в окне
    «Место на карте»: сразу видно, если точка школы стоит в стороне от того места, где они бывают."""
    now = now or clock.now_utc()
    names = {u["id"]: u.get("name", "") for u in db.load_db().get("users", [])}
    with store.tx() as conn:
        rows = store.rows(conn.execute(
            "SELECT * FROM checkins WHERE school_id = ? AND lat IS NOT NULL AND created_at >= ? "
            "AND status != 'replaced' ORDER BY id DESC LIMIT 300",
            (school_id, clock.iso(now - timedelta(days=days)))))
    return [{"lat": r["lat"], "lon": r["lon"], "accuracy_m": r["accuracy_m"], "distance_m": r["distance_m"],
             "geo": r["geo"], "teacher": names.get(r["user_id"], ""), "at": r["created_at"]} for r in rows]


FEED_STATUS = {"await_video": "ждём кругляшок", "accepted": "кругляшок принят", "no_video": "без кругляшка",
               "no_lesson": "нет урока", "replaced": "прислал точку заново"}


def feed(day: date, now: Optional[datetime] = None) -> Dict[str, Any]:
    """Лента отметок дня: каждая присланная точка — откуда, далеко ли от школы, какие уроки закрыла,
    есть ли кругляшок. И «нет урока» тоже: их раньше не было видно нигде. Для «нет урока» — ближайшая
    школа с точкой и расстояние до неё."""
    now = now or clock.now_utc()
    database = db.load_db()
    start = clock.at(day, "00:00")
    with store.tx() as conn:
        checkin_rows = store.rows(conn.execute(
            "SELECT * FROM checkins WHERE created_at >= ? AND created_at < ? ORDER BY created_at, id",
            (clock.iso(start), clock.iso(start + timedelta(days=1)))))
        closing_rows = store.rows(conn.execute(
            "SELECT c.*, l.ends_at, l.school_name FROM closings c JOIN planned_lessons l ON l.id = c.lesson_id "
            "WHERE c.date = ? ORDER BY c.id", (day.isoformat(),)))
        items = _feed_items(conn, checkin_rows, closing_rows, database, now)
    return {"date": day.isoformat(), "today": clock.today(now).isoformat(), "items": items}


def _feed_items(conn, checkin_rows: List[Dict[str, Any]], closing_rows: List[Dict[str, Any]],
                database: Dict[str, Any], now: datetime) -> List[Dict[str, Any]]:
    """Карточки ленты: отметки (точка, школа, расстояние, уроки, кругляшок) и фото кабинета — по времени.
    Для ленты дня и страницы сотрудника."""
    names = {u["id"]: u.get("name", "") for u in database.get("users", [])}
    schools = {s["id"]: s for s in database.get("schools", [])}
    with_point = [s for s in schools.values() if d.has_coords(s)]
    items = []
    if True:
        rows = checkin_rows
        for row in rows:
            school = schools.get(row.get("school_id"))
            nearest = None
            if not school and with_point and row.get("lat") is not None:
                distance, near = min(((d.distance_m(row["lat"], row["lon"], float(s["lat"]), float(s["lon"])), s)
                                      for s in with_point), key=lambda pair: pair[0])
                nearest = {"id": near["id"], "name": near.get("name", ""), "distance_m": int(round(distance))}
            lessons = _present_many(conn, _checkin_lessons(conn, row), database, now)
            items.append({
                "kind": "checkin", "date": clock.today(clock.parse(row["created_at"])).isoformat(),
                "id": row["id"], "user_id": row["user_id"], "teacher": names.get(row["user_id"], ""),
                "at": clock.hhmm(clock.parse(row["created_at"])), "created_at": row["created_at"],
                "status": row["status"], "status_label": FEED_STATUS.get(row["status"], row["status"]),
                "lat": row["lat"], "lon": row["lon"], "accuracy_m": row["accuracy_m"],
                "geo": row["geo"] or "", "distance_m": row["distance_m"],
                "school": ({"id": school["id"], "name": school.get("name", ""), "lat": school.get("lat"),
                            "lon": school.get("lon"), "radius_m": school.get("radius_m") or d.DEFAULT_RADIUS_M}
                           if school else None),
                "nearest": nearest, "video": bool(row.get("video_file_id")),
                "report_chat_id": row.get("report_chat_id"), "report_message_id": row.get("report_message_id"),
                "lessons": [{k: l[k] for k in ("id", "start", "end", "class", "state", "status_label", "flag_labels",
                                               "late_minutes")} for l in lessons],
            })
        # Фото кабинета после уроков — в ленту по времени: пришло — когда, нет — когда вышел срок
        for row in closing_rows:
            view = _closing_view(row)
            moment = row.get("received_at") or (row["deadline_at"] if row["status"] == "missed" else row["requested_at"])
            school = schools.get(row["school_id"]) or {}
            items.append(dict(view, kind="closing", date=row["date"], user_id=row["user_id"],
                              teacher=names.get(row["user_id"], ""),
                              at=clock.hhmm(clock.parse(moment)), created_at=moment,
                              school={"id": row["school_id"], "name": school.get("name") or row.get("school_name", "")},
                              until=clock.hhmm(clock.parse(row["ends_at"]))))
    items.sort(key=lambda item: clock.parse(item["created_at"]))
    return items


def checkin_video(checkin_id: int) -> str:
    """file_id кругляшка отметки — для показа в панели (скачивает бот)."""
    with store.tx() as conn:
        row = conn.execute("SELECT video_file_id FROM checkins WHERE id = ?", (checkin_id,)).fetchone()
    if not row:
        raise NotFound("Отметка не найдена")
    if not row[0]:
        raise NotFound("Кругляшок к этой отметке не прислан")
    return row[0]


STAFF_AUDIT_FIELDS = ("hourly_rate", "checkin_tracked", "tg_id", "tg_username", "name", "phone", "posts", "note")


def audit_staff(user: Dict[str, Any], target_id: int, action: str, before: Dict[str, Any],
                after: Dict[str, Any]) -> None:
    """Ставка, отметки, Telegram, имя, телефон, должности и заметка — в историю сотрудника
    (страница сотрудника). Записываются только изменившиеся поля."""
    changed = [f for f in STAFF_AUDIT_FIELDS if before.get(f) != after.get(f)]
    if not changed:
        return
    with store.tx() as conn:
        store.audit(conn, user, "user", target_id, action, {f: before.get(f) for f in changed},
                    {f: after.get(f) for f in changed})


def audit_staff_event(user: Dict[str, Any], target_id: int, action: str) -> None:
    """Событие без значений: новый пароль (сам пароль в историю не пишем), убранное фото."""
    with store.tx() as conn:
        store.audit(conn, user, "user", target_id, action, None, None)


# ── Отчёт ─────────────────────────────────────────────────────────────────────

def _since(settings: Dict[str, Any]) -> Optional[date]:
    """С какой даты часы по отметкам (настройка checkin_since); пусто — с самого начала."""
    value = settings.get("checkin_since") or ""
    return date.fromisoformat(value) if value else None


def _month_lessons(conn, database: Dict[str, Any], first: date, last: date, now: datetime,
                   settings: Dict[str, Any], user_id: Optional[int] = None) -> List[Dict[str, Any]]:
    """Уроки периода для табеля и отчёта: из «Отметок» и по расписанию (domain.month_lessons).
    user_id — только уроки этого учителя (выбираются после слияния: замена учитывается верно)."""
    planned = store.rows(conn.execute(
        "SELECT * FROM planned_lessons WHERE date >= ? AND date <= ? ORDER BY starts_at, id",
        (first.isoformat(), last.isoformat())))
    exceptions = store.rows(conn.execute(
        "SELECT * FROM exceptions WHERE date_to >= ? AND date_from <= ?", (first.isoformat(), last.isoformat())))
    since = _since(settings)
    scheduled = d.schedule_lessons(database, first, last, exceptions, backfill_before=since)
    lessons = d.month_lessons(planned, scheduled, database.get("users", []), since, now)
    return lessons if user_id is None else [l for l in lessons if l.get("user_id") == user_id]


def month_report(year: int, month: int, now: Optional[datetime] = None) -> Dict[str, Any]:
    now = now or clock.now_utc()
    if not 2000 <= year <= 2100 or not 1 <= month <= 12:
        raise CheckinError("Неверный месяц")
    first, last = clock.month_bounds(year, month)
    database = db.load_db()
    with store.tx() as conn:
        settings = store.get_settings(conn)
        lessons = _month_lessons(conn, database, first, last, now, settings)
        items = _present_many(conn, lessons, database, now)
    report = d.report(lessons, database.get("users", []), first, last, now, settings["grace_minutes"],
                      settings["lesson_as_hour"])
    report["month"] = f"{year:04d}-{month:02d}"
    report["lessons"] = items
    # Нагрузка в учебную неделю по расписанию — по ней считается зарплата (табель, Excel)
    week, load = weekly_hours(database, first, last, now, settings)
    report["week"] = {"from": week[0].isoformat(), "to": week[1].isoformat()}
    report["weekly"] = [{"user_id": uid, "hours": row["hours"],
                         "schools": [{"school_id": sid, "hours": h} for sid, h in row["schools"].items()]}
                        for uid, row in sorted(load.items())]
    for teacher in report["teachers"]:
        teacher["weekly_hours"] = (load.get(teacher.get("user_id")) or {}).get("hours", 0.0)
    return report


def weekly_hours(database: Dict[str, Any], first: date, last: date, now: datetime,
                 settings: Dict[str, Any]) -> tuple:
    """Нагрузка в учебную неделю (domain.weekly_load) для месяца first…last: по неделе с сегодняшним днём,
    у прошлого месяца — по его последней неделе, у будущего — по первой. ((понедельник, воскресенье), нагрузка)."""
    today = clock.today(now)
    reference = last if today > last else first if today < first else today
    monday, sunday = d.load_week(reference)
    lessons = d.schedule_lessons(database, monday, sunday, [])
    return (monday, sunday), d.weekly_load(lessons, bool(settings["lesson_as_hour"]))


# ── Бот преподавателя: привязка, язык, согласие, «мои уроки» ──────────────────

def user_by_tg(tg_id: int) -> Optional[Dict[str, Any]]:
    """Сотрудник по Telegram-аккаунту (копия записи из JSON-базы)."""
    return next((u for u in db.load_db().get("users", []) if u.get("tg_id") == tg_id), None)


def _actor(user: Dict[str, Any]) -> Dict[str, Any]:
    return {"id": user["id"], "name": user.get("name", "")}


def user_by_code(code: Optional[str]) -> Optional[Dict[str, Any]]:
    """Сотрудник по коду для бота (с карточки, из QR или набранный руками)."""
    return db.find_by_staff_code(db.load_db(), code)


def bind_code(code: str, tg_id: int, username: Optional[str],
              now: Optional[datetime] = None) -> tuple:
    """Привязка Telegram по коду сотрудника — как карточка ученика: код постоянный,
    срока у него нет, привязывается к первому аккаунту.

    Итог (статус, сотрудник): ok | already_me | taken (код у другого Telegram) |
    other_user (этот Telegram уже у другого сотрудника) | not_found.
    """
    now = now or clock.now_utc()
    result: Dict[str, Any] = {}

    def _apply(database: Dict[str, Any]):
        user = db.find_by_staff_code(database, code)
        if not user:
            result.update(status="not_found", user=None)
            return db.NO_SAVE
        if user.get("tg_id") == tg_id:
            result.update(status="already_me", user=dict(user))
            if username and user.get("tg_username") != username:
                user["tg_username"] = username
                return None
            return db.NO_SAVE
        if user.get("tg_id"):
            result.update(status="taken", user=None)
            return db.NO_SAVE
        mine = next((u for u in database.get("users", []) if u.get("tg_id") == tg_id), None)
        if mine:
            result.update(status="other_user", user=None)
            return db.NO_SAVE
        result["before"] = dict(user)
        user.update(tg_id=tg_id, tg_username=username, tg_bound_at=clock.iso(now), tg_blocked_at=None)
        result.update(status="ok", user=dict(user))
        return None

    db.transaction(_apply)
    status, user = result["status"], result.get("user")
    with store.tx() as conn:
        store.log_event(conn, f"code_{status}", (user or {}).get("id"), tg_id)
    if status == "ok":
        audit_staff(_actor(user), user["id"], "telegram_bound", result["before"], user)
    return status, user


def _update_user(user_id: int, **fields: Any) -> Optional[Dict[str, Any]]:
    result: Dict[str, Any] = {}

    def _apply(database: Dict[str, Any]):
        user = db.find_user(database, user_id)
        if not user:
            return db.NO_SAVE
        if all(user.get(k) == v for k, v in fields.items()):
            result["user"] = dict(user)
            return db.NO_SAVE
        user.update(fields)
        result["user"] = dict(user)
        return None

    db.transaction(_apply)
    return result.get("user")


def set_lang(user_id: int, lang: str) -> Optional[Dict[str, Any]]:
    from .locales import lang_of
    return _update_user(user_id, lang=lang_of(lang))


def give_consent(user_id: int, now: Optional[datetime] = None) -> Optional[Dict[str, Any]]:
    user = _update_user(user_id, consent_at=clock.iso(now or clock.now_utc()))
    if user:
        with store.tx() as conn:
            store.log_event(conn, "consent", user_id, user.get("tg_id"))
    return user


def set_blocked(tg_id: int, blocked: bool, now: Optional[datetime] = None) -> None:
    """Преподаватель заблокировал бота (или разблокировал) — видно администратору."""
    user = user_by_tg(tg_id)
    if not user:
        return
    stamp = clock.iso(now or clock.now_utc()) if blocked else None
    if bool(user.get("tg_blocked_at")) == blocked:
        return
    _update_user(user["id"], tg_blocked_at=stamp)
    with store.tx() as conn:
        store.log_event(conn, "bot_blocked" if blocked else "bot_unblocked", user["id"], tg_id)


def today_for(user_id: int, now: Optional[datetime] = None) -> Dict[str, Any]:
    """Уроки преподавателя на сегодня по часам школ — для «Мои уроки сегодня»."""
    now = now or clock.now_utc()
    reconcile(now)
    day = clock.today(now)
    with store.tx() as conn:
        lessons = store.rows(conn.execute(
            "SELECT * FROM planned_lessons WHERE user_id = ? AND date = ? ORDER BY starts_at, id",
            (user_id, day.isoformat())))
    return {"date": day, "lessons": [dict(_summary(l), late_minutes=l.get("late_minutes")) for l in lessons]}


# Поля урока для кабинета преподавателя — белый список: без ставки, сумм и служебного
CABINET_LESSON_FIELDS = ("id", "date", "start", "end", "school", "class", "room", "state", "status_label",
                         "late_minutes", "minutes", "hours", "flag_labels")
CABINET_SUMMARY_FIELDS = ("planned", "confirmed", "late", "late_minutes", "rejected", "pending", "ahead",
                          "cancelled", "minutes")


def _cabinet_lesson(item: Dict[str, Any]) -> Dict[str, Any]:
    out = {k: item.get(k) for k in CABINET_LESSON_FIELDS}
    out["checkin_at"] = (item.get("checkin") or {}).get("at")
    return out


def teacher_cabinet(user_id: int, year: int, month: int, now: Optional[datetime] = None) -> Dict[str, Any]:
    """Кабинет преподавателя в панели: уроки сегодня и за месяц со статусом отметки, часы
    и опоздания. Денег (ставки и сумм) здесь нет — их видит только администратор."""
    now = now or clock.now_utc()
    if not 1 <= month <= 12 or not 2020 <= year <= 2100:
        raise CheckinError("Такого месяца нет")
    database = db.load_db()
    reconcile(now, database)
    today = clock.today(now)
    first, last = clock.month_bounds(year, month)
    with store.tx() as conn:
        settings = store.get_settings(conn)
        lessons = _month_lessons(conn, database, first, last, now, settings, user_id)
        todays = store.rows(conn.execute(
            "SELECT * FROM planned_lessons WHERE user_id = ? AND date = ? ORDER BY starts_at, id",
            (user_id, today.isoformat())))
        shown = _present_many(conn, lessons, database, now)
        shown_today = _present_many(conn, todays, database, now)
    mine = [u for u in database.get("users", []) if u["id"] == user_id]
    report = d.report(lessons, mine, first, last, now, settings["grace_minutes"], settings["lesson_as_hour"])
    row = report["teachers"][0] if report["teachers"] else {}
    summary = {k: int(row.get(k) or 0) for k in CABINET_SUMMARY_FIELDS}
    summary["hours"] = d.hours(summary["minutes"])
    # Нагрузка в учебную неделю по расписанию — по ней считается зарплата
    week, load = weekly_hours(database, first, last, now, settings)
    mine_load = load.get(user_id) or {"hours": 0.0, "schools": {}}
    school_names = {s["id"]: s.get("name", "") for s in database.get("schools", [])}
    weekly = {"hours": mine_load["hours"], "from": week[0].isoformat(), "to": week[1].isoformat(),
              "schools": [{"name": school_names.get(sid, ""), "hours": h}
                          for sid, h in sorted(mine_load["schools"].items(), key=lambda p: school_names.get(p[0], ""))]}
    return {
        "year": year, "month": month, "today": today.isoformat(),
        "summary": summary, "weekly": weekly,
        "lessons": [_cabinet_lesson(item) for item in shown],
        "today_lessons": [_cabinet_lesson(item) for item in shown_today],
        "rules": {"before": settings["checkin_window_before_min"], "grace": settings["grace_minutes"],
                  "merge_gap": settings["merge_gap_min"], "whole_day": bool(settings["checkin_once_per_day"])},
    }


def staff_page(user_id: int, year: int, month: int, now: Optional[datetime] = None) -> Dict[str, Any]:
    """Страница сотрудника для администратора: работа за месяц (часы, «в неделю», опоздания, ставка и сумма),
    уроки месяца целиком (отметка, фото кабинета), его отметки и фото кабинета за месяц, история правок."""
    now = now or clock.now_utc()
    if not 1 <= month <= 12 or not 2020 <= year <= 2100:
        raise CheckinError("Такого месяца нет")
    database = db.load_db()
    person = db.find_user(database, user_id)
    if not person:
        raise NotFound("Сотрудник не найден")
    first, last = clock.month_bounds(year, month)
    with store.tx() as conn:
        settings = store.get_settings(conn)
        lessons = _month_lessons(conn, database, first, last, now, settings, user_id)
        shown = _present_many(conn, lessons, database, now)
        start, end = clock.at(first, "00:00"), clock.at(last + timedelta(days=1), "00:00")
        checkin_rows = store.rows(conn.execute(
            "SELECT * FROM checkins WHERE user_id = ? AND created_at >= ? AND created_at < ? ORDER BY created_at, id",
            (user_id, clock.iso(start), clock.iso(end))))
        closing_rows = store.rows(conn.execute(
            "SELECT c.*, l.ends_at, l.school_name FROM closings c JOIN planned_lessons l ON l.id = c.lesson_id "
            "WHERE c.user_id = ? AND c.date >= ? AND c.date <= ? ORDER BY c.id",
            (user_id, first.isoformat(), last.isoformat())))
        feed_items = _feed_items(conn, checkin_rows, closing_rows, database, now)
        history = _audit_rows(store.rows(conn.execute(
            "SELECT * FROM audit_log WHERE entity = 'user' AND entity_id = ? ORDER BY id DESC LIMIT 100", (user_id,))))
    report = d.report(lessons, [person], first, last, now, settings["grace_minutes"], settings["lesson_as_hour"])
    row = next((r for r in report["teachers"] if r.get("user_id") == user_id), None) or {}
    summary = {k: row.get(k) or 0 for k in CABINET_SUMMARY_FIELDS}
    summary.update(hours=d.hours(int(summary["minutes"])), rate=person.get("hourly_rate"), amount=row.get("amount"))
    week, load = weekly_hours(database, first, last, now, settings)
    mine = load.get(user_id) or {"hours": 0.0, "schools": {}}
    names = {s["id"]: s.get("name", "") for s in database.get("schools", [])}
    weekly = {"hours": mine["hours"], "from": week[0].isoformat(), "to": week[1].isoformat(),
              "schools": [{"name": names.get(sid, ""), "hours": h}
                          for sid, h in sorted(mine["schools"].items(), key=lambda p: names.get(p[0], ""))]}
    return {"user_id": user_id, "year": year, "month": month, "today": clock.today(now).isoformat(),
            "summary": summary, "weekly": weekly, "lessons": shown,
            "checkins": list(reversed(feed_items)), "history": history,
            "tracked": bool(person.get("checkin_tracked"))}


def month_for(user_id: int, now: Optional[datetime] = None) -> Dict[str, Any]:
    """Свой месяц: уроки, подтверждено, опоздания, часы. Сумм здесь нет — их видит администратор."""
    now = now or clock.now_utc()
    today = clock.today(now)
    first, last = clock.month_bounds(today.year, today.month)
    database = db.load_db()
    with store.tx() as conn:
        settings = store.get_settings(conn)
        lessons = _month_lessons(conn, database, first, last, now, settings, user_id)
    report = d.report(lessons, database.get("users", []), first, last, now, settings["grace_minutes"],
                      settings["lesson_as_hour"])
    row = report["teachers"][0] if report["teachers"] else {
        "planned": 0, "confirmed": 0, "late": 0, "pending": 0, "minutes": 0, "hours": 0.0}
    return {"year": today.year, "month": today.month, **{k: row[k] for k in
                                                          ("planned", "confirmed", "late", "pending", "minutes", "hours")}}


# ── Группа «Отметки»: очередь отправки, решения из группы, сводка ─────────────

NOTIFY_MAX_AGE = timedelta(hours=12)     # старше — не шлём: после простоя или при первом включении без лавины
REPORT_MAX_AGE = timedelta(hours=24)
REASON_TTL = timedelta(hours=2)          # сколько ждём ответ администратора с причиной
SUMMARY_HOUR = 9                         # сводка за прошлый месяц — 1-го числа после 09:00


def chat_admin(tg_id: int) -> Optional[Dict[str, Any]]:
    """Кто может решать уроки из группы: администратор или ответственный за отметки
    с привязанным Telegram."""
    user = user_by_tg(tg_id)
    return user if user and db.can_manage_checkins(user) else None


def set_report_chat(tg_id: int, chat_id: int, title: str = "") -> Optional[Dict[str, Any]]:
    admin = chat_admin(tg_id)
    if not admin:
        with store.tx() as conn:
            store.log_event(conn, "setchat_refused", None, tg_id, {"chat_id": chat_id})
        return None
    with store.tx() as conn:
        before = store.get_settings(conn)["report_chat_id"]
        store.set_setting(conn, "report_chat_id", chat_id)
        if before != chat_id:
            store.audit(conn, _actor(admin), "settings", None, "report_chat",
                        {"report_chat_id": before}, {"report_chat_id": chat_id, "title": title})
    return admin


def migrate_report_chat(old_chat_id: int, new_chat_id: int) -> bool:
    """Группа стала супергруппой — у неё новый номер, а отметки должны идти туда же."""
    with store.tx() as conn:
        if store.get_settings(conn)["report_chat_id"] != old_chat_id:
            return False
        store.set_setting(conn, "report_chat_id", new_chat_id)
        store.log_event(conn, "report_chat_migrated", payload={"from": old_chat_id, "to": new_chat_id})
    return True


def drop_report_chat(chat_id: int) -> bool:
    """Бота убрали из группы — больше туда не пишем; в панели будет видно «группа не подключена»."""
    with store.tx() as conn:
        if store.get_settings(conn)["report_chat_id"] != chat_id:
            return False
        store.set_setting(conn, "report_chat_id", 0)
        store.log_event(conn, "report_chat_dropped", payload={"chat_id": chat_id})
    return True


def _checkin_lessons(conn, checkin: Dict[str, Any]) -> List[Dict[str, Any]]:
    ids = store.loads(checkin.get("lesson_ids")) or []
    if not ids:
        return []
    return store.rows(conn.execute(
        f"SELECT * FROM planned_lessons WHERE id IN ({', '.join('?' * len(ids))}) ORDER BY starts_at", ids))


def _card(conn, lesson: Dict[str, Any], database: Dict[str, Any], now: datetime,
          settings: Dict[str, Any]) -> Dict[str, Any]:
    """Урок для карточки в группе. Карточка одна на блок (domain.blocks): если в блоке уроков
    несколько, в group — все они; кнопки карточки решают те из них, что ждут решения."""
    head = _present_many(conn, [lesson], database, now)[0]
    block = sorted((l for l in _block(conn, lesson, settings) if l["status"] != d.CANCELLED),
                   key=lambda l: l["starts_at"])
    if len(block) > 1:
        head["group"] = _present_many(conn, block, database, now)
    return head


def _block_awaits(conn, lesson: Dict[str, Any], settings: Dict[str, Any]) -> bool:
    """Ждёт ли решения хоть один урок блока — тогда карточка блока ещё нужна."""
    return any(l["status"] in d.AWAITING_DECISION for l in _block(conn, lesson, settings))


def outbox(now: Optional[datetime] = None) -> Dict[str, Any]:
    """Что отправить: копии отметок, карточки уроков, напоминания, карточки к закрытию.

    Слишком старое помечается пропущенным здесь же — после простоя сервера или при первом
    включении группа не получит пачку вчерашних карточек.
    """
    now = now or clock.now_utc()
    database = db.load_db()
    users = {u["id"]: u for u in database.get("users", [])}
    names = {uid: u.get("name", "") for uid, u in users.items()}
    schools = {s["id"]: s.get("name", "") for s in database.get("schools", [])}
    with store.tx() as conn:
        settings = store.get_settings(conn)
        chat_id = settings["report_chat_id"]
        stamp = store.now()
        oldest_report = clock.iso(now - REPORT_MAX_AGE)
        conn.execute("UPDATE checkins SET report_message_id = 0, updated_at = ? WHERE report_message_id IS NULL "
                     "AND status IN ('accepted', 'no_video') AND created_at < ?", (stamp, oldest_report))
        conn.execute("UPDATE notifications SET status = 'skipped' WHERE status = 'pending' AND created_at < ?",
                     (clock.iso(now - NOTIFY_MAX_AGE),))

        reports = []
        if chat_id:
            for checkin in store.rows(conn.execute(
                    "SELECT * FROM checkins WHERE report_message_id IS NULL AND status IN ('accepted', 'no_video') "
                    "ORDER BY id LIMIT 30")):
                lessons = _present_many(conn, _checkin_lessons(conn, checkin), database, now)
                reports.append({"checkin": checkin, "teacher": names.get(checkin["user_id"], ""),
                                "school": schools.get(checkin.get("school_id"), ""), "lessons": lessons})

        notes = []
        for note in store.rows(conn.execute(
                "SELECT * FROM notifications WHERE status = 'pending' ORDER BY id LIMIT 60")):
            lesson = store.row(conn.execute("SELECT * FROM planned_lessons WHERE id = ?",
                                            (note["lesson_id"],)).fetchone())
            if not lesson:
                conn.execute("UPDATE notifications SET status = 'skipped' WHERE id = ?", (note["id"],))
                continue
            if note["kind"] == "review" and not _block_awaits(conn, lesson, settings):
                conn.execute("UPDATE notifications SET status = 'skipped' WHERE id = ?", (note["id"],))
                continue
            if note["kind"] == "late_teacher" and (lesson["status"] != d.NO_CHECKIN
                                                   or clock.parse(lesson["ends_at"]) <= now):
                conn.execute("UPDATE notifications SET status = 'skipped' WHERE id = ?", (note["id"],))
                continue
            # Напоминание заранее: уже отметился или урок начался — не нужно
            if note["kind"] == "soon_teacher" and (lesson["status"] != d.PLANNED
                                                   or clock.parse(lesson["starts_at"]) <= now):
                conn.execute("UPDATE notifications SET status = 'skipped' WHERE id = ?", (note["id"],))
                continue
            # Фото кабинета: уже прислал или срок вышел — не просим
            if note["kind"] == "close_teacher":
                closing = conn.execute("SELECT status FROM closings WHERE lesson_id = ?", (lesson["id"],)).fetchone()
                if not closing or closing[0] != "await_photo":
                    conn.execute("UPDATE notifications SET status = 'skipped' WHERE id = ?", (note["id"],))
                    continue
            if note["kind"] == "review" and not chat_id:
                continue                                  # ждём, пока подключат группу
            teacher = users.get(lesson.get("user_id")) or {}
            shown = (_card(conn, lesson, database, now, settings) if note["kind"] == "review"
                     else _present_many(conn, [lesson], database, now)[0])
            notes.append({"note": note, "lesson": shown,
                          "teacher": {k: teacher.get(k) for k in ("id", "name", "tg_id", "lang", "tg_blocked_at",
                                                                  "consent_at")}})

        # Карточка закрывается, когда в её блоке не осталось уроков, ждущих решения
        closing = []
        for note in store.rows(conn.execute(
                "SELECT * FROM notifications WHERE kind = 'review' AND status = 'sent' ORDER BY id")):
            lesson = store.row(conn.execute("SELECT * FROM planned_lessons WHERE id = ?",
                                            (note["lesson_id"],)).fetchone())
            if not lesson or _block_awaits(conn, lesson, settings):
                continue
            closing.append({"note": note, "lesson": _card(conn, lesson, database, now, settings)})
            if len(closing) >= 60:
                break

        # Фото кабинета: пришло — фото в группу; срок вышел — «нет фото кабинета». Старше суток — не шлём
        conn.execute("UPDATE closings SET report_message_id = 0 WHERE status = 'received' AND report_message_id IS NULL "
                     "AND updated_at < ?", (oldest_report,))
        conn.execute("UPDATE closings SET missed_message_id = 0 WHERE status = 'missed' AND missed_message_id IS NULL "
                     "AND updated_at < ?", (oldest_report,))
        cabinets = []
        if chat_id:
            for row in store.rows(conn.execute(
                    "SELECT c.*, l.ends_at FROM closings c JOIN planned_lessons l ON l.id = c.lesson_id "
                    "WHERE (c.status = 'received' AND c.report_message_id IS NULL) "
                    "OR (c.status = 'missed' AND c.missed_message_id IS NULL) ORDER BY c.id LIMIT 30")):
                cabinets.append({"closing": row, "photos": store.loads(row["photos"]) or [],
                                 "teacher": names.get(row["user_id"], ""), "school": schools.get(row["school_id"], ""),
                                 "until": clock.hhmm(clock.parse(row["ends_at"]))})
    return {"chat_id": chat_id, "reports": reports, "notifications": notes, "closing": closing, "cabinets": cabinets}


def mark_report(checkin_id: int, chat_id: int, message_id: int, video_id: Optional[int]) -> None:
    with store.tx() as conn:
        conn.execute("UPDATE checkins SET report_chat_id = ?, report_message_id = ?, report_video_id = ?, "
                     "updated_at = ? WHERE id = ?", (chat_id, message_id, video_id, store.now(), checkin_id))


def mark_notification(note_id: int, status: str, chat_id: Optional[int] = None,
                      message_id: Optional[int] = None) -> None:
    with store.tx() as conn:
        if status == "sent":
            conn.execute("UPDATE notifications SET status = 'sent', chat_id = ?, message_id = ?, sent_at = ? "
                         "WHERE id = ?", (chat_id, message_id, store.now(), note_id))
        else:
            conn.execute("UPDATE notifications SET status = ? WHERE id = ?", (status, note_id))


def mark_blocked_by_user_id(user_id: int) -> None:
    """Сообщение преподавателю не дошло — он заблокировал бота."""
    user = _update_user(user_id, tg_blocked_at=clock.iso(clock.now_utc()))
    if user:
        with store.tx() as conn:
            store.log_event(conn, "bot_blocked", user_id, user.get("tg_id"))


def card_for(lesson_id: int, now: Optional[datetime] = None) -> Dict[str, Any]:
    """Урок в том виде, в каком его показывает карточка в группе."""
    now = now or clock.now_utc()
    database = db.load_db()
    with store.tx() as conn:
        return _card(conn, _lesson(conn, lesson_id), database, now, store.get_settings(conn))


def close_cards(lesson_id: int) -> List[Dict[str, Any]]:
    """Карточки урока в группе, которые пора закрыть после решения (их правит бот)."""
    with store.tx() as conn:
        notes = store.rows(conn.execute(
            "SELECT * FROM notifications WHERE lesson_id = ? AND kind = 'review' AND status = 'sent'", (lesson_id,)))
        conn.execute("UPDATE notifications SET status = 'closed' WHERE lesson_id = ? AND kind = 'review' "
                     "AND status = 'sent'", (lesson_id,))
    return notes


def decide_from_chat(tg_id: int, lesson_id: int, action: str, reason: str) -> Dict[str, Any]:
    """Решение кнопкой в группе — те же правила, что в панели, и тот же журнал правок.
    Карточка одна на блок: решение ложится на все уроки блока, которые ждут решения."""
    admin = chat_admin(tg_id)
    if not admin:
        raise CheckinError("Решать уроки могут только администратор и ответственный за отметки")
    with store.tx() as conn:
        lesson = _lesson(conn, lesson_id)
        waiting = [l["id"] for l in _block(conn, lesson, store.get_settings(conn))
                   if l["status"] in d.AWAITING_DECISION]
    decide(_actor(admin) | {"role": admin.get("role")}, waiting or [lesson_id], action, reason)
    return admin


def ask_reason(chat_id: int, message_id: int, lesson_id: int, action: str, tg_id: int) -> None:
    admin = chat_admin(tg_id)
    if not admin:
        return
    with store.tx() as conn:
        conn.execute("INSERT OR REPLACE INTO pending_actions (chat_id, message_id, lesson_id, action, user_id, "
                     "created_at) VALUES (?, ?, ?, ?, ?, ?)",
                     (chat_id, message_id, lesson_id, action, admin["id"], store.now()))


def take_reason(chat_id: int, reply_to_id: int, tg_id: int, now: Optional[datetime] = None) -> Optional[Dict[str, Any]]:
    """Ответ с причиной на вопрос бота: только от того, кто нажал кнопку, и пока вопрос свежий."""
    now = now or clock.now_utc()
    admin = chat_admin(tg_id)
    if not admin:
        return None
    with store.tx() as conn:
        pending = store.row(conn.execute("SELECT * FROM pending_actions WHERE chat_id = ? AND message_id = ?",
                                         (chat_id, reply_to_id)).fetchone())
        if not pending or pending["user_id"] != admin["id"]:
            return None
        conn.execute("DELETE FROM pending_actions WHERE chat_id = ? AND message_id = ?", (chat_id, reply_to_id))
        conn.execute("DELETE FROM pending_actions WHERE created_at < ?", (clock.iso(now - REASON_TTL),))
    if now - clock.parse(pending["created_at"]) > REASON_TTL:
        return None
    return pending


def summary_due(now: Optional[datetime] = None) -> Optional[tuple]:
    """(год, месяц) прошлого месяца, если сегодня 1-е число после 09:00 и сводки ещё не было."""
    now = now or clock.now_utc()
    local = clock.local(now)
    if local.day != 1 or local.hour < SUMMARY_HOUR:
        return None
    year, month = (local.year - 1, 12) if local.month == 1 else (local.year, local.month - 1)
    with store.tx() as conn:
        if not store.get_settings(conn)["report_chat_id"]:
            return None
        if store.job_value(conn, f"summary:{year:04d}-{month:02d}"):
            return None
    return year, month


def mark_summary(year: int, month: int) -> None:
    with store.tx() as conn:
        store.set_job_value(conn, f"summary:{year:04d}-{month:02d}", store.now())

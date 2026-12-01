"""Отметки преподавателей, этап 3: сценарии над обеими базами — без Telegram.

Понедельник 23 ноября 2026, время по Ташкенту. Преподаватель — учитель из .env (id 2),
школа 1 с координатами, занятие по понедельникам 09:00–09:45.
"""
import sqlite3
from datetime import date, timedelta

import pytest
from openpyxl import load_workbook
from io import BytesIO as io_bytes

from backend import config, db, excel
from backend.checkin import clock, service, store
from backend.checkin import domain as d

MON = date(2026, 11, 23)
NEXT_MON = MON + timedelta(days=7)
LAT, LON = 41.311, 69.279
METRE = 1 / 111_195
ADMIN = {"id": 1, "name": "Администратор"}


def entry(entry_id, start="09:00", end="09:45", weekday=1, user_id=2, class_id=1, **extra):
    return dict({"id": entry_id, "class_id": class_id, "weekday": weekday, "start": start, "end": end,
                 "room": "12", "user_id": user_id, "created_at": "2026-01-01",
                 "valid_from": None, "valid_to": None}, **extra)


def prepare(*entries, coords=True, tracked=True):
    def _apply(database):
        school = database["schools"][0]
        school.update(lat=LAT if coords else None, lon=LON if coords else None, radius_m=150)
        teacher = db.find_user(database, 2)
        teacher.update(checkin_tracked=tracked, hourly_rate=90000, tg_id=900)
        database["schedule"] = list(entries)
    db.transaction(_apply)


def now_at(day, hhmm):
    moment = clock.at(day, hhmm)
    clock.freeze(moment)
    return moment


def lessons(day=MON):
    with store.tx() as conn:
        return store.rows(conn.execute("SELECT * FROM planned_lessons WHERE date = ? ORDER BY starts_at",
                                       (day.isoformat(),)))


def notifications():
    with store.tx() as conn:
        return [(r["lesson_id"], r["kind"], r["status"]) for r in
                conn.execute("SELECT * FROM notifications ORDER BY id")]


def morning(*entries, **kwargs):
    """Утро понедельника: планировщик уже разложил уроки (урок, который начался,
    в базе не появляется — его нужно разложить заранее)."""
    prepare(*entries, **kwargs)
    now_at(MON, "07:00")
    service.tick()


def by_breaks():
    """Отметка на уроки подряд, а не на весь день — для сценариев про две отдельные отметки."""
    with store.tx() as conn:
        store.set_setting(conn, "checkin_once_per_day", False)


def checkin(at, lat=LAT, lon=LON, **extra):
    return service.start_checkin(2, lat, lon, at, **extra)


def video(at, unique="vid-1", kind="video_note", forwarded=False):
    return service.finish_checkin(2, kind, forwarded, "file-" + unique, unique, at)


# ── Раскладка ────────────────────────────────────────────────────────────────

def test_reconcile_creates_lessons_once():
    prepare(entry(1))
    now_at(MON, "07:00")
    assert service.reconcile() == {"insert": 2, "update": 0, "delete": 0}
    assert service.reconcile() == {"insert": 0, "update": 0, "delete": 0}
    (only,) = lessons()
    assert only["status"] == "planned" and only["teacher_name"] == "Учитель" and only["school_name"]
    assert [l["date"] for l in lessons(NEXT_MON)] == ["2026-11-30"]
    with store.tx() as conn:
        events = [r["event_type"] for r in conn.execute("SELECT event_type FROM events")]
    assert events.count("reconcile_insert") == 2, "каждый шаг сверки — в журнале"


def test_untracked_teacher_gets_nothing():
    prepare(entry(1), tracked=False)
    now_at(MON, "07:00")
    service.tick()
    assert lessons() == []


def test_holiday_cancels_and_removing_it_brings_lesson_back():
    prepare(entry(1))
    now_at(MON, "07:00")
    service.reconcile()
    holiday = service.add_exception(ADMIN, {"kind": "holiday", "date_from": MON.isoformat(), "reason": "Навруз"})
    view = service.day_view(MON)
    assert view["lessons"][0]["status"] == "cancelled" and view["lessons"][0]["note"] == "Навруз"
    service.delete_exception(ADMIN, holiday["id"])
    assert lessons()[0]["status"] == "planned"
    with store.tx() as conn:
        actions = [r["action"] for r in conn.execute("SELECT action FROM audit_log WHERE entity = 'exception'")]
    assert actions == ["create", "delete"]


@pytest.mark.parametrize("data,message", [
    ({"kind": "holiday", "date_from": "2026-11-23", "user_id": 2, "reason": "x"}, "Праздник"),
    ({"kind": "cancel", "date_from": "2026-11-23", "reason": "x"}, "что отменить"),
    ({"kind": "substitute", "date_from": "2026-11-23", "entry_id": 1, "reason": "x"}, "кто заменяет"),
    ({"kind": "holiday", "date_from": "2026-11-23", "date_to": "2026-11-20", "reason": "x"}, "раньше"),
    ({"kind": "holiday", "date_from": "2026-01-01", "date_to": "2027-06-01", "reason": "x"}, "года"),
    ({"kind": "holiday", "date_from": "2026-11-23"}, "причину"),
])
def test_bad_exceptions_are_explained(data, message):
    prepare(entry(1))
    with pytest.raises(service.CheckinError, match=message):
        service.add_exception(ADMIN, data)


# ── Нет отметки → очередь ────────────────────────────────────────────────────

def test_no_checkin_goes_to_queue_once():
    prepare(entry(1))
    now_at(MON, "07:00")
    service.tick()
    now_at(MON, "09:14")
    service.tick()
    assert lessons()[0]["status"] == "planned"
    now_at(MON, "09:15")
    assert service.tick()["no_checkin"] == 1
    lesson_id = lessons()[0]["id"]
    assert lessons()[0]["status"] == "no_checkin"
    service.tick()
    assert notifications() == [(lesson_id, "review", "pending"), (lesson_id, "late_teacher", "pending")]
    assert [l["id"] for l in service.queue()] == [lesson_id]


def test_teacher_reminder_can_be_switched_off():
    prepare(entry(1))
    with store.tx() as conn:
        store.set_setting(conn, "notify_teacher_late", False)
    now_at(MON, "07:00")
    service.tick()
    now_at(MON, "09:20")
    service.tick()
    assert [kind for _, kind, _ in notifications()] == ["review"]


def test_reminder_before_lesson_once_per_school():
    """За 10 минут до первого урока в школе — напоминание; вторая школа в тот же день — своё."""
    def _second_school(database):
        database["schools"].append({"id": 2, "name": "ForKids", "theme": "notebook", "lat": LAT + 0.05,
                                    "lon": LON, "radius_m": 150})
        database["classes"].append({"id": 9, "school_id": 2, "name": "1-А"})
        teacher = db.find_user(database, 2)
        db.set_posts(teacher, {**teacher.get("posts", {}), "2": ["teacher"]})
    prepare(entry(1), entry(2, start="09:50", end="10:35"), entry(3, start="13:00", end="13:45", class_id=9))
    db.transaction(_second_school)
    now_at(MON, "07:00")
    service.tick()
    first, second, third = [l["id"] for l in lessons()]
    now_at(MON, "08:51")
    assert service.tick()["soon"] == 1
    assert service.tick()["soon"] == 0, "повтор не ставится"
    now_at(MON, "09:41")
    assert service.tick()["soon"] == 0, "второй урок той же школы — тот же блок"
    now_at(MON, "12:52")
    assert service.tick()["soon"] == 1
    soon = [(lid, status) for lid, kind, status in notifications() if kind == "soon_teacher"]
    assert soon == [(first, "pending"), (third, "pending")] and second not in dict(soon)
    out = service.outbox(clock.at(MON, "12:53"))
    assert [n["note"]["lesson_id"] for n in out["notifications"] if n["note"]["kind"] == "soon_teacher"] == [third], \
        "напоминание о начавшемся уроке не отправляется"


def test_reminder_before_lesson_skipped_after_checkin():
    prepare(entry(1))
    now_at(MON, "07:00")
    service.tick()
    now_at(MON, "08:52")
    service.tick()
    assert checkin(now_at(MON, "08:54"))["result"] == "await_video"
    video(clock.at(MON, "08:55"))
    out = service.outbox(clock.at(MON, "08:55"))
    assert not [n for n in out["notifications"] if n["note"]["kind"] == "soon_teacher"], "уже отметился"
    with store.tx() as conn:
        store.set_setting(conn, "remind_before_min", 0)
    assert service.remind_before(clock.at(MON, "08:52")) == 0, "0 — не напоминать"


# ── Табель: по расписанию до даты, передать и убрать урок ───────────────────

def _since(value):
    with store.tx() as conn:
        store.set_setting(conn, "checkin_since", value)


def _add_teacher(name="Петрова", tracked=False):
    def _apply(database):
        user = db.make_user(database, f"t{len(database['users'])}", name, "teacher", "Parol-2026", [1])
        user["checkin_tracked"] = tracked
        return user["id"]
    return db.transaction(_apply)


def test_month_report_counts_schedule_before_date():
    prepare(entry(1))                                   # по понедельникам 09:00
    _since(NEXT_MON.isoformat())                        # с 30.11 — по отметкам
    morning(entry(1))
    report = service.month_report(2026, 11, now_at(MON, "12:00"))
    row = report["teachers"][0]
    assert row["confirmed"] == 4 and row["hours"] == 4.0, "понедельники ноября до 30.11 — по расписанию"
    assert {l["source"] for l in report["lessons"] if l["date"] < NEXT_MON.isoformat()} == {"schedule"}
    assert all(l["status_label"] == "по расписанию" for l in report["lessons"] if l["source"] == "schedule")
    with pytest.raises(service.CheckinError, match="ГГГГ-ММ-ДД"):
        service.update_settings(ADMIN, {"checkin_since": "30.11.2026"})
    assert service.update_settings(ADMIN, {"checkin_since": ""})["values"]["checkin_since"] == ""


def test_transfer_started_lesson_to_another_teacher():
    morning(entry(1))
    other = _add_teacher("Петрова", tracked=True)
    lesson_id = lessons()[0]["id"]
    with pytest.raises(service.CheckinError, match="ещё не начался"):
        service.transfer_lesson(ADMIN, other, "Заменяла", lesson_id, now=clock.at(MON, "08:00"))
    with pytest.raises(service.CheckinError, match="причину"):
        service.transfer_lesson(ADMIN, other, "", lesson_id, now=clock.at(MON, "10:00"))
    moved = service.transfer_lesson(ADMIN, other, "Заменяла", lesson_id, now=clock.at(MON, "10:00"))
    assert (moved["user_id"], moved["original_user_id"], moved["status"]) == (other, 2, "approved")
    report = service.month_report(2026, 11, now_at(MON, "12:00"))
    hours = {r["user_id"]: r["hours"] for r in report["teachers"]}
    assert hours.get(other) == 1.0 and not hours.get(2), "час — заменившему"
    assert next(l for l in report["lessons"] if l["id"] == lesson_id)["original_teacher"] == "Учитель"
    with store.tx() as conn:
        audit = store.rows(conn.execute("SELECT * FROM audit_log WHERE entity = 'lesson' AND action = 'transfer'"))
    assert audit and audit[0]["reason"] == "Заменяла"
    back = service.transfer_lesson(ADMIN, 2, "Ошибся", lesson_id, now=clock.at(MON, "10:00"))
    assert (back["user_id"], back["original_user_id"]) == (2, None), "вернули исходному — замены нет"


def test_transfer_refuses_busy_teacher():
    other = _add_teacher("Петрова", tracked=True)
    morning(entry(1), entry(2, user_id=other, class_id=2))
    first = next(l for l in lessons() if l["user_id"] == 2)["id"]
    with pytest.raises(service.CheckinError, match="свой урок"):
        service.transfer_lesson(ADMIN, other, "Заменяла", first, now=clock.at(MON, "10:00"))


def test_transfer_and_void_schedule_lesson():
    prepare(entry(1))
    other = _add_teacher("Алишер", tracked=False)
    _since(NEXT_MON.isoformat())
    day = (MON - timedelta(days=7)).isoformat()
    service.transfer_lesson(ADMIN, other, "Заменял", entry_ids=[1], day=day)
    report = service.month_report(2026, 11, now_at(MON, "12:00"))
    hours = {r["user_id"]: r["hours"] for r in report["teachers"]}
    assert hours[other] == 1.0 and hours[2] == 3.0, "урок по расписанию — заменившему через календарь"
    service.void_lesson(ADMIN, "Тестовый урок", entry_ids=[1], day=MON.isoformat())
    report = service.month_report(2026, 11, now_at(MON, "12:00"))
    assert {r["user_id"]: r["hours"] for r in report["teachers"]}[2] == 2.0, "убранный урок не считается"


def test_holidays_remove_schedule_hours():
    """Каникулы 3–10 ноября: уроки по расписанию в эти дни не считаются; убрали каникулы — снова считаются."""
    prepare(entry(1))                                   # понедельники: 2, 9, 16, 23 ноября
    _since(NEXT_MON.isoformat())
    holiday = service.add_exception(ADMIN, {"kind": "holiday", "date_from": "2026-11-03", "date_to": "2026-11-10",
                                            "reason": "Осенние каникулы"})
    report = service.month_report(2026, 11, now_at(MON, "12:00"))
    assert report["teachers"][0]["hours"] == 3.0, "9 ноября — каникулы"
    assert any(l["date"] == "2026-11-09" and l["state"] == "cancelled" for l in report["lessons"])
    service.delete_exception(ADMIN, holiday["id"])
    assert service.month_report(2026, 11, now_at(MON, "12:00"))["teachers"][0]["hours"] == 4.0


def test_void_checkin_lesson():
    morning(entry(1))
    lesson_id = lessons()[0]["id"]
    service.void_lesson(ADMIN, "Тестовая отметка", lesson_id)
    assert lessons()[0]["status"] == "cancelled"
    assert not service.month_report(2026, 11, now_at(MON, "12:00"))["totals"]["hours"]


def test_waiting_for_video_holds_back_no_checkin():
    prepare(entry(1))
    now_at(MON, "07:00")
    service.tick()
    assert checkin(now_at(MON, "09:14"))["result"] == "await_video"
    clock.freeze(clock.at(MON, "09:15") + timedelta(seconds=30))
    service.tick()
    assert lessons()[0]["status"] == "planned", "преподаватель как раз отмечается"
    result = video(clock.at(MON, "09:15") + timedelta(seconds=40))
    assert result["result"] == "accepted"
    assert (lessons()[0]["status"], lessons()[0]["late_minutes"]) == ("late", 14)


# ── Отметка ──────────────────────────────────────────────────────────────────

def test_checkin_on_time():
    prepare(entry(1))
    now_at(MON, "07:00")
    service.tick()
    started = checkin(now_at(MON, "08:50"), accuracy=12.0, message_id=77)
    assert started["result"] == "await_video" and started["geo"] == "ok" and started["distance_m"] == 0
    assert started["deadline_sec"] == 120 and [l["start"] for l in started["lessons"]] == ["09:00"]
    finished = video(now_at(MON, "08:51"))
    assert finished["result"] == "accepted"
    lesson = lessons()[0]
    assert (lesson["status"], lesson["late_minutes"], lesson["flag"]) == ("checked_in", 0, "")
    assert lesson["checkin_id"] == started["checkin_id"]
    with store.tx() as conn:
        row = store.row(conn.execute("SELECT * FROM checkins WHERE id = ?", (started["checkin_id"],)).fetchone())
    assert row["status"] == "accepted" and row["video_file_id"] == "file-vid-1" and row["accuracy_m"] == 12.0
    assert notifications() == [], "вовремя — ничего не ждёт решения"


def test_one_checkin_closes_the_block():
    prepare(entry(1), entry(2, start="09:55", end="10:40"))
    now_at(MON, "07:00")
    service.tick()
    checkin(now_at(MON, "09:20"))
    video(now_at(MON, "09:21"))
    assert [(l["status"], l["late_minutes"]) for l in lessons()] == [("late", 20), ("checked_in", 0)]


def test_far_from_school_goes_to_review_with_a_card():
    prepare(entry(1))
    now_at(MON, "07:00")
    service.tick()
    started = checkin(now_at(MON, "08:55"), lat=LAT + 2000 * METRE)
    assert started["geo"] == "far" and started["distance_m"] == 2000
    video(now_at(MON, "08:56"))
    lesson = lessons()[0]
    assert (lesson["status"], lesson["flag"]) == ("needs_review", "far")
    assert notifications() == [(lesson["id"], "review", "pending")]


# ── Дни из журнала 30.11: одна отметка на день, ранний приход, повторная отметка ──

TIMUR_DAY = [("09:40", "10:25"), ("11:25", "12:10"), ("12:15", "13:00"), ("13:40", "14:25"), ("15:05", "15:50")]


def _ticks(*times):
    for hhmm in times:
        now_at(MON, hhmm)
        service.tick()


def test_timur_day_one_checkin_one_reminder():
    """Тимур 30.11: пять уроков в одной школе с перерывами 40–60 минут, на сервере «на проверку через
    1 минуту». Было: 4 «скоро урок» и 5 «урок идёт, а отметки нет». Стало: одно напоминание до урока,
    одно «отметки нет», а отметка в 10:21 закрыла весь день."""
    prepare(*[entry(i, start=s, end=e) for i, (s, e) in enumerate(TIMUR_DAY, 1)])
    with store.tx() as conn:
        store.set_setting(conn, "review_after_min", 1)
    _ticks("07:00", "09:31", "09:41")
    checkin(now_at(MON, "10:21"))
    video(now_at(MON, "10:21"))
    _ticks("11:16", "11:26", "12:16", "13:31", "13:41", "14:56", "15:06")
    assert [(l["status"], l["late_minutes"]) for l in lessons()] == [
        ("late", 41), ("checked_in", 0), ("checked_in", 0), ("checked_in", 0), ("checked_in", 0)]
    kinds = [kind for _, kind, _ in notifications()]
    assert kinds.count("soon_teacher") == 1 and kinds.count("late_teacher") == 1 and kinds.count("review") == 1


def test_no_checkin_all_day_one_reminder_and_one_card():
    """Не отметился весь день: одно «отметки нет» преподавателю и одна карточка в группу на блок."""
    prepare(*[entry(i, start=s, end=e) for i, (s, e) in enumerate(TIMUR_DAY, 1)])
    _ticks("07:00", "09:56", "11:41", "12:31", "13:56", "15:21")
    assert {l["status"] for l in lessons()} == {"no_checkin"}
    assert [(kind, status) for _, kind, status in notifications() if kind != "soon_teacher"] == [
        ("review", "pending"), ("late_teacher", "pending")]


def test_spartak_early_arrival_closes_the_day():
    """Спартак 30.11: в 07:50 уже в школе (50 м), первый урок в 09:45 — бот четыре раза отвечал
    «нет урока». Теперь отметка принимается на все уроки дня, напоминаний больше нет."""
    prepare(entry(1, start="09:45", end="10:25"), entry(2, start="12:45", end="13:25"),
            entry(3, start="15:00", end="15:40"))
    _ticks("07:00")
    started = checkin(now_at(MON, "07:50"), lat=LAT + 50 * METRE)
    assert started["result"] == "await_video" and [l["start"] for l in started["lessons"]] == ["09:45", "12:45", "15:00"]
    done = video(now_at(MON, "07:51"))
    assert done["whole_day"] is True and {l["status"] for l in done["lessons"]} == {"checked_in"}
    _ticks("09:36", "10:01", "12:36", "13:01")
    assert notifications() == [], "ни «скоро урок», ни «отметки нет»"
    far = checkin(now_at(MON, "16:30"), lat=LAT + 2000 * METRE)
    assert far == {"result": "no_lesson", "checkin_id": far["checkin_id"], "next": None}


def test_repeat_location_without_video_keeps_the_first_checkin():
    """Суннат 30.11: в 09:35 отметился с кругляшком (у школы ещё не было точки — на проверке),
    в 10:56 прислал точку ещё раз и не успел кругляшок. Уроки не должны стать «без кругляшка»."""
    prepare(entry(1, start="09:45", end="10:25"), entry(2, start="10:30", end="11:10"), coords=False)
    _ticks("07:00")
    first = checkin(now_at(MON, "09:35"))["checkin_id"]
    video(now_at(MON, "09:35"))
    assert {(l["status"], l["flag"]) for l in lessons()} == {("needs_review", "no_coords")}

    def _point(database):
        database["schools"][0].update(lat=LAT, lon=LON)
    db.transaction(_point)
    assert checkin(now_at(MON, "10:56"))["result"] == "await_video"
    _ticks("10:59")                                           # кругляшок не пришёл за 2 минуты
    after = lessons()
    assert {(l["flag"], l["checkin_id"]) for l in after} == {("no_coords", first)}, "первая отметка осталась"


def test_school_point_fixed_later_rechecks_far_checkins():
    """ForKids 30.11: точка школы стояла в 915 м от здания — отметка «далеко». Точку поправили на карте —
    отметка сверилась заново и урок засчитан; повторное сохранение ничего не меняет."""
    prepare(entry(1))

    def _wrong_point(database):
        database["schools"][0].update(lat=LAT + 915 * METRE, lon=LON)
    db.transaction(_wrong_point)
    now_at(MON, "07:00")
    service.tick()
    checkin(now_at(MON, "08:55"))
    video(now_at(MON, "08:56"))
    assert (lessons()[0]["status"], lessons()[0]["flag"]) == ("needs_review", "far")
    assert service.set_school_location(ADMIN, 1, "", LAT, LON, 150)["rechecked"] == 1
    assert (lessons()[0]["status"], lessons()[0]["flag"]) == ("checked_in", "")
    assert service.set_school_location(ADMIN, 1, "", LAT, LON, 150)["rechecked"] == 0
    detail = service.lesson_detail(lessons()[0]["id"])
    assert detail["checkin"]["school"] == {"lat": LAT, "lon": LON, "radius_m": 150}, "окну урока — круг школы для карты"


def _closings():
    with store.tx() as conn:
        return store.rows(conn.execute("SELECT * FROM closings ORDER BY id"))


def test_cabinet_photo_after_last_lesson():
    """После последнего урока дня — напоминание и запрос фото кабинета; фото пришло — напоминание
    уже не уходит; в «Отметках» у последнего урока — «фото кабинета», в ленте — карточка."""
    prepare(entry(1), entry(2, start="11:00", end="11:45"))
    now_at(MON, "07:00")
    service.tick()
    checkin(now_at(MON, "08:55"))
    video(now_at(MON, "08:56"))
    now_at(MON, "11:46")
    assert service.tick()["closings"] == 1
    (closing,) = _closings()
    last = lessons()[1]
    assert (closing["lesson_id"], closing["status"]) == (last["id"], "await_photo")
    assert (last["id"], "close_teacher", "pending") in notifications()
    assert service.tick()["closings"] == 0, "второй раз не просим"

    result = service.receive_closing_photo(2, "photo-1", "pu-1", now_at(MON, "11:50"))
    assert result == {"result": "ok", "reply": True, "late": False}
    assert service.receive_closing_photo(2, "photo-1", "pu-1", now_at(MON, "11:51"))["problem"] == "duplicate"
    album = service.receive_closing_photo(2, "photo-2", "pu-2", now_at(MON, "11:51"), media_group_id="g1")
    assert album["reply"] is True
    assert service.receive_closing_photo(2, "photo-3", "pu-3", now_at(MON, "11:51"), media_group_id="g1")["reply"] is False, \
        "альбом — один ответ"
    assert _closings()[0]["status"] == "received" and len(store.loads(_closings()[0]["photos"])) == 3
    service.outbox()
    assert (last["id"], "close_teacher", "skipped") in notifications(), "фото есть — напоминание не нужно"

    view = service.day_view(MON)
    assert view["lessons"][1]["closing"]["status"] == "received" and view["lessons"][1]["closing"]["photos"] == 3
    assert view["lessons"][0]["closing"] is None
    feed = service.feed(MON)["items"]
    assert [i["kind"] for i in feed] == ["checkin", "closing"] and feed[1]["status_label"] == "фото кабинета"
    assert service.closing_photo(closing["id"], 2) == "photo-3"


def test_cabinet_photo_missed_and_early():
    prepare(entry(1))
    now_at(MON, "07:00")
    service.tick()
    checkin(now_at(MON, "08:55"))
    video(now_at(MON, "08:56"))
    assert service.receive_closing_photo(2, "p", "pu", now_at(MON, "09:20")) == {"result": "too_early", "time": "09:40"}
    _ticks_at = ["09:46", "10:45"]
    for hhmm in _ticks_at:
        now_at(MON, hhmm)
        service.tick()
    assert _closings()[0]["status"] == "missed", "через час без фото — «нет фото кабинета»"
    late = service.receive_closing_photo(2, "p", "pu", now_at(MON, "11:00"))
    assert late == {"result": "ok", "reply": True, "late": True} and _closings()[0]["status"] == "received"


def test_break_between_lessons_is_not_the_end_of_the_day():
    """Ошибка 01.12.2026: в перерыве между уроками (10:30–11:10, следующий в 12:00) бот писал «уроки
    закончились». Теперь запрос — только за 5 минут до конца последнего урока дня; поставленный раньше
    (не у последнего урока) — убирается при следующем шаге."""
    prepare(entry(1, start="10:30", end="11:10"), entry(2, start="12:00", end="12:40"))
    now_at(MON, "07:00")
    service.tick()
    checkin(now_at(MON, "08:49"))
    video(now_at(MON, "08:49"))
    for hhmm in ("11:11", "11:30", "12:34"):
        now_at(MON, hhmm)
        service.tick()
        assert _closings() == [], hhmm
    first = lessons()[0]
    with store.tx() as conn:                       # запрос, поставленный по-старому — у урока 10:30
        conn.execute("INSERT INTO closings (user_id, school_id, date, lesson_id, status, requested_at, deadline_at, "
                     "created_at, updated_at) VALUES (2, 1, ?, ?, 'missed', ?, ?, ?, ?)",
                     (MON.isoformat(), first["id"], *([clock.iso(clock.now_utc())] * 4)))
    now_at(MON, "12:35")
    assert service.tick()["closings"] == 1
    (closing,) = _closings()
    assert closing["lesson_id"] == lessons()[1]["id"], "запрос — у последнего урока, старый убран"


def test_photo_during_checkin_is_not_a_cabinet_photo():
    prepare(entry(1))
    now_at(MON, "07:00")
    service.tick()
    checkin(now_at(MON, "08:50"))
    assert service.receive_closing_photo(2, "p", "pu", now_at(MON, "08:51")) is None, "идёт отметка — нужен кругляшок"
    assert service.receive_closing_photo(3, "p", "pu", now_at(MON, "08:51")) is None, "уроков нет"


def test_month_report_has_weekly_load():
    """Отчёт месяца и Excel — с часами в учебную неделю по расписанию (по ним считается зарплата)."""
    prepare(entry(1), entry(2, start="11:00", end="11:45"), entry(3, weekday=3))
    now_at(MON, "07:00")
    report = service.month_report(2026, 11)
    assert report["week"] == {"from": "2026-11-23", "to": "2026-11-29"}
    assert report["weekly"] == [{"user_id": 2, "hours": 3.0, "schools": [{"school_id": 1, "hours": 3.0}]}]
    assert report["teachers"][0]["weekly_hours"] == 3.0
    sheet = load_workbook(io_bytes(excel.build_hours_report(report, "x")))["Преподаватели"]
    header = [c.value for c in sheet[1]]
    assert sheet.cell(row=2, column=header.index("Часов в неделю") + 1).value == 3.0
    december = service.month_report(2026, 12)
    assert december["week"]["from"] == "2026-11-30", "будущий месяц — по его первой неделе"


def test_school_without_coords_goes_to_review():
    prepare(entry(1), coords=False)
    now_at(MON, "07:00")
    service.tick()
    assert checkin(now_at(MON, "08:55"))["geo"] == "no_coords"
    video(now_at(MON, "08:56"))
    assert lessons()[0]["flag"] == "no_coords"


def test_school_location_set_later_rechecks_checkins():
    """Точку школы поставили после отметки: отметка сверяется заново по той же геолокации —
    рядом — урок засчитан; далеко — на проверке «далеко от школы»."""
    prepare(entry(1), entry(2, start="11:00", end="11:45"), coords=False)
    by_breaks()
    now_at(MON, "07:00")
    service.tick()
    checkin(now_at(MON, "08:55"))
    video(now_at(MON, "08:56"))
    first = lessons()[0]
    assert (first["status"], first["flag"]) == ("needs_review", "no_coords")
    school = service.set_school_location(ADMIN, 1, "ул. Навои, 1", LAT, LON, 150)
    assert school["rechecked"] == 1
    first = lessons()[0]
    assert (first["status"], first["flag"]) == ("checked_in", ""), "рядом со школой — засчитан"
    with store.tx() as conn:
        audit = store.rows(conn.execute("SELECT * FROM audit_log WHERE entity = 'lesson' AND action = 'recheck'"))
        geo = conn.execute("SELECT geo FROM checkins").fetchone()[0]
    assert audit and "место на карте" in audit[0]["reason"] and geo == "ok"

    service.set_school_location(ADMIN, 1, "", None, None, 150)          # точку убрали
    second_checkin = service.start_checkin(2, LAT + 2000 * METRE, LON, now_at(MON, "10:55"))
    assert second_checkin["geo"] == "no_coords"
    video(now_at(MON, "10:56"), unique="vid-2")
    service.set_school_location(ADMIN, 1, "", LAT, LON, 150)
    second = lessons()[1]
    assert (second["status"], second["flag"]) == ("needs_review", "far"), "далеко — остаётся на проверке"


def test_location_without_lesson_is_logged():
    morning(entry(1))
    result = checkin(now_at(MON, "12:00"))
    assert result["result"] == "no_lesson"
    with store.tx() as conn:
        row = store.row(conn.execute("SELECT * FROM checkins").fetchone())
    assert row["status"] == "no_lesson" and row["lat"] == LAT
    assert lessons()[0]["status"] == "planned", "урок не создаётся и не трогается"


def test_already_checked_in():
    prepare(entry(1))
    checkin(now_at(MON, "08:50"))
    video(now_at(MON, "08:51"))
    again = checkin(now_at(MON, "08:58"))
    assert again["result"] == "already" and again["lessons"][0]["status"] == "checked_in"


@pytest.mark.parametrize("extra,problem", [
    ({"forwarded": True}, "forwarded"), ({"venue": True}, "venue"), ({"live_period": 900}, "live"),
])
def test_bad_locations_are_rejected(extra, problem):
    prepare(entry(1))
    result = checkin(now_at(MON, "08:50"), **extra)
    assert result == {"result": "problem", "problem": problem}
    with store.tx() as conn:
        assert conn.execute("SELECT COUNT(*) FROM checkins").fetchone()[0] == 0


def test_not_tracked_teacher():
    prepare(entry(1), tracked=False)
    assert checkin(now_at(MON, "08:50")) == {"result": "not_tracked"}


def test_bad_videos_are_rejected_and_wait_continues():
    prepare(entry(1))
    assert video(now_at(MON, "08:40"))["problem"] == "no_pending"
    checkin(now_at(MON, "08:50"))
    assert video(now_at(MON, "08:50"), forwarded=True)["problem"] == "forwarded"
    assert video(now_at(MON, "08:50"), kind="video")["problem"] == "not_video_note"
    assert video(now_at(MON, "08:51"))["result"] == "accepted", "после отказа можно записать заново"


def test_same_video_twice_is_rejected():
    prepare(entry(1), entry(2, start="12:00", end="12:45"))
    by_breaks()
    checkin(now_at(MON, "08:50"))
    video(now_at(MON, "08:51"), unique="same")
    checkin(now_at(MON, "11:50"))
    assert video(now_at(MON, "11:51"), unique="same")["problem"] == "duplicate"


def test_video_three_minutes_late_means_no_video():
    prepare(entry(1))
    checkin(now_at(MON, "08:50"))
    result = video(now_at(MON, "08:53"))
    assert result["result"] == "problem" and result["problem"] == "late"
    lesson = lessons()[0]
    assert (lesson["status"], lesson["flag"]) == ("needs_review", "no_video")


def test_expired_wait_and_new_checkin_resolves_it():
    prepare(entry(1))
    checkin(now_at(MON, "08:50"))
    now_at(MON, "08:53")
    assert service.tick()["expired"] == 1
    assert lessons()[0]["flag"] == "no_video"
    checkin(now_at(MON, "08:55"))
    video(now_at(MON, "08:56"), unique="vid-2")
    assert lessons()[0]["status"] == "checked_in", "свежая честная отметка снимает спорную"


def test_admin_decision_during_wait_is_not_overwritten():
    morning(entry(1))
    checkin(now_at(MON, "09:20"))
    lesson_id = lessons()[0]["id"]
    service.decide(ADMIN, [lesson_id], "approve", "Видел сам")
    assert video(now_at(MON, "09:21"))["lessons"] == []
    assert lessons()[0]["status"] == "approved"


def test_checkin_after_reject_goes_to_review():
    morning(entry(1))
    now_at(MON, "09:20")
    service.tick()
    service.decide(ADMIN, [lessons()[0]["id"]], "reject", "Не приехал")
    checkin(now_at(MON, "09:30"))
    video(now_at(MON, "09:31"))
    assert (lessons()[0]["status"], lessons()[0]["flag"]) == ("needs_review", "after_reject")


def test_second_location_replaces_waiting_one():
    prepare(entry(1))
    first = checkin(now_at(MON, "08:50"))
    second = checkin(now_at(MON, "08:51"))
    with store.tx() as conn:
        statuses = {r["id"]: r["status"] for r in conn.execute("SELECT id, status FROM checkins")}
    assert statuses == {first["checkin_id"]: "replaced", second["checkin_id"]: "await_video"}


# ── Решения администратора ───────────────────────────────────────────────────

def _missed():
    morning(entry(1), entry(2, start="10:00", end="10:45"))
    now_at(MON, "10:30")
    service.tick()
    return [l["id"] for l in lessons()]


def test_decision_needs_a_reason():
    first, _ = _missed()
    with pytest.raises(service.CheckinError, match="причину"):
        service.decide(ADMIN, [first], "approve", "  ")


def test_approve_and_reject_with_history():
    first, second = _missed()
    service.decide(ADMIN, [first, second], "approve", "Был на месте, телефон сел")
    assert [l["status"] for l in lessons()] == ["approved", "approved"]
    service.decide(ADMIN, [second], "reject", "Ушёл раньше")
    detail = service.lesson_detail(second)
    assert detail["status"] == "rejected" and detail["reviewed_by"] == "Администратор"
    assert [(h["action"], h["before"]["status"], h["after"]["status"], h["reason"]) for h in detail["history"]] == \
        [("approve", "no_checkin", "approved", "Был на месте, телефон сел"),
         ("reject", "approved", "rejected", "Ушёл раньше")]
    assert "password_hash" not in str(detail["history"])


def test_batch_is_all_or_nothing():
    morning(entry(1), entry(2, start="12:00", end="12:45"))
    now_at(MON, "10:00")
    service.tick()
    started, future = [l["id"] for l in lessons()]
    with pytest.raises(service.CheckinError, match="ещё не начался"):
        service.decide(ADMIN, [started, future], "approve", "Пачкой")
    assert lessons()[0]["status"] == "no_checkin", "первый урок пачки не тронут"


def test_cancel_and_reopen():
    prepare(entry(1))
    now_at(MON, "07:00")
    service.tick()
    lesson_id = lessons()[0]["id"]
    service.decide(ADMIN, [lesson_id], "cancel", "Школа на карантине")
    lesson = lessons()[0]
    assert (lesson["status"], lesson["cancel_source"], lesson["note"]) == ("cancelled", "admin", "Школа на карантине")
    service.reconcile()
    assert lessons()[0]["status"] == "cancelled", "сверка не отменяет решение администратора"
    service.decide(ADMIN, [lesson_id], "reopen", "Карантин сняли")
    assert lessons()[0]["status"] == "planned"


def test_reopen_of_holiday_points_to_calendar():
    prepare(entry(1))
    now_at(MON, "07:00")
    service.add_exception(ADMIN, {"kind": "holiday", "date_from": MON.isoformat(), "reason": "Праздник"})
    with pytest.raises(service.CheckinError, match="календаре"):
        service.decide(ADMIN, [lessons()[0]["id"]], "reopen", "Вернуть")


def test_manual_hours():
    first, _ = _missed()
    service.set_hours(ADMIN, first, 1.5, "Провёл сдвоенный урок")
    assert d.counted_minutes(lessons()[0]) == 90
    with pytest.raises(service.CheckinError, match="четверть"):
        service.set_hours(ADMIN, first, 1.3, "x")
    service.set_hours(ADMIN, first, None, "Ошибся")
    assert lessons()[0]["hours_override"] is None
    assert [h["action"] for h in service.lesson_detail(first)["history"]] == ["hours", "hours"]


def test_one_off_lesson_survives_reconcile():
    prepare()
    now_at(MON, "07:00")
    lesson = service.add_lesson(ADMIN, 2, 1, MON.isoformat(), "15:00", "15:45", "", "Перенос с пятницы")
    assert lesson["status"] == "planned" and lesson["entry_id"] is None
    service.tick()
    assert [l["id"] for l in lessons()] == [lesson["id"]]
    past = service.add_lesson(ADMIN, 2, 1, (MON - timedelta(days=3)).isoformat(), "10:00", "10:45", "",
                              "Забыли внести")
    assert past["status"] == "no_checkin" and (past["id"], "review", "pending") in notifications()
    with pytest.raises(service.CheckinError, match="не отмечается"):
        service.add_lesson(ADMIN, 1, 1, MON.isoformat(), "15:00", "15:45", "", "x")


# ── Просмотр ─────────────────────────────────────────────────────────────────

def test_day_view_states_and_stars_hint():
    morning(entry(1), entry(2, start="12:00", end="12:45"))
    by_breaks()

    def _stars(database):
        database["lessons"].append({"id": 900, "class_id": 1, "date": MON.isoformat(), "awards": {"101": 2},
                                    "undone": {}, "total_stars": 2})
    db.transaction(_stars)
    checkin(now_at(MON, "09:10"))
    video(now_at(MON, "09:11"))
    view = service.day_view(MON)
    first, second = view["lessons"]
    assert (first["state"], first["start"], first["status_label"], first["late_minutes"]) == ("late", "09:00", "опоздал", 10)
    assert first["stars_given"] is True and first["checkin"]["video"] is True and first["checkin"]["at"] == "09:10"
    assert second["state"] == "ahead"
    assert view["counts"] == {"late": 1, "ahead": 1} and view["today"] == "2026-11-23"


def test_overview_shows_what_blocks_checkins():
    prepare(entry(1), entry(2, start="12:00", end="12:45", user_id=None), coords=False)

    def _unbind(database):
        db.find_user(database, 2)["tg_id"] = None
    db.transaction(_unbind)
    ready = service.overview(now_at(MON, "07:00"))["readiness"]
    assert [s["id"] for s in ready["schools_without_coords"]] == [1]
    assert [u["id"] for u in ready["tracked_without_telegram"]] == [2]
    assert [e["id"] for e in ready["entries_without_tracked_teacher"]] == [2]
    assert ready["tracked_without_lessons"] == []


def test_overview_warns_about_tracked_teacher_without_lessons():
    """Занятие внёс администратор и не выбрал учителя — оно записалось на него самого."""
    prepare(entry(1, user_id=1))
    ready = service.overview(now_at(MON, "07:00"))["readiness"]
    assert [u["id"] for u in ready["tracked_without_lessons"]] == [2]
    assert [e["id"] for e in ready["entries_without_tracked_teacher"]] == [1]


# ── Отчёт и Excel ────────────────────────────────────────────────────────────

def test_lesson_counts_as_hour_by_default():
    """Правило центра: засчитанный урок — 1 час, сколько бы он ни шёл; сумма — час × ставку."""
    morning(entry(1, end="09:50"), entry(2, start="10:00", end="10:45"))
    checkin(now_at(MON, "08:55"))
    video(now_at(MON, "08:56"))
    now_at(MON, "11:00")
    service.tick()
    report = service.month_report(2026, 11)
    (row,) = report["teachers"]
    assert row["confirmed"] == 2 and row["minutes"] == 120 and row["hours"] == 2
    assert [l["hours"] for l in report["lessons"][:2]] == [1, 1]
    # Ручная правка часов урока по-прежнему главнее
    first = lessons()[0]["id"]
    service.set_hours(ADMIN, first, 1.5, "Сдвоенный")
    assert service.month_report(2026, 11)["teachers"][0]["minutes"] == 150


def test_month_report_and_excel():
    with store.tx() as conn:
        store.set_setting(conn, "lesson_as_hour", False)      # часы по длительности урока
    morning(entry(1, end="09:50"), entry(2, start="10:00", end="10:45"))
    checkin(now_at(MON, "08:55"))
    video(now_at(MON, "08:56"))
    now_at(MON, "11:00")
    service.tick()
    second = lessons()[1]["id"]
    service.decide(ADMIN, [second], "reject", "Не был")
    report = service.month_report(2026, 11)
    (row,) = report["teachers"]
    assert (row["confirmed"], row["rejected"], row["minutes"], row["amount"]) == (1, 1, 50, 75000)
    assert report["month"] == "2026-11" and len(report["lessons"]) >= 2

    book = load_workbook(__import__("io").BytesIO(excel.build_hours_report(report, "Часы")))
    assert book.sheetnames == ["Преподаватели", "Школы", "Уроки"]
    teacher_row = [c.value for c in book["Преподаватели"][2]]
    assert teacher_row[0] == "Учитель" and teacher_row[8] == 0.83 and teacher_row[10] == 75000
    lesson_rows = [[c.value for c in r] for r in book["Уроки"].iter_rows(min_row=2)]
    assert ["2026-11-23", "09:00", "09:50"] == lesson_rows[0][:3] and lesson_rows[1][6] == "не засчитан"


def test_report_rejects_bad_month():
    with pytest.raises(service.CheckinError):
        service.month_report(2026, 13)


# ── Бэкап ────────────────────────────────────────────────────────────────────

def test_nightly_snapshot_and_restore():
    prepare(entry(1))
    now_at(MON, "02:59")
    assert service.tick()["daily"] is False, "до 03:00 — рано"
    now_at(MON, "03:30")
    assert service.tick()["daily"] is True
    assert service.tick()["daily"] is False, "раз в сутки"
    assert config.CHECKIN_BACKUP_FILE.exists()
    count = len(lessons())

    config.CHECKIN_DB_FILE.unlink()             # распаковали data/ из архива: живого файла там нет
    assert store.restore_if_missing() is True
    store._ready_for = None
    assert len(lessons()) == count
    assert store.restore_if_missing() is False, "живую базу снимок не перетирает"
    conn = sqlite3.connect(str(config.CHECKIN_DB_FILE))
    try:
        assert conn.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
    finally:
        conn.close()


def test_lesson_added_after_start_is_not_created():
    """Занятие внесли в 10:30 на 09:00 сегодня — урока нет и в очередь он не падает."""
    prepare(entry(1))
    now_at(MON, "10:30")
    service.tick()
    assert lessons() == [] and notifications() == []


# ── Планировщик ──────────────────────────────────────────────────────────────

def test_scheduler_tick_and_lifecycle(monkeypatch):
    import asyncio

    from backend.checkin import scheduler

    morning(entry(1))
    assert scheduler.run_once()["reconcile"] == {"insert": 0, "update": 0, "delete": 0}
    assert scheduler.status()["last_tick"] == clock.iso(clock.now_utc())

    def _broken():
        raise RuntimeError("диск")
    monkeypatch.setattr(service, "tick", _broken)
    with pytest.raises(RuntimeError):
        scheduler.run_once()
    assert scheduler.status()["last_error"].endswith("RuntimeError")

    async def _start_stop():
        scheduler.start()
        await asyncio.sleep(0)
        running = scheduler.status()["scheduler"]
        await scheduler.stop()
        return running
    assert asyncio.run(_start_stop()) is True
    assert scheduler.status()["scheduler"] is False

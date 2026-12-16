"""Рейтинги, активность ученика и статистика школы — чистые функции над базой.

Место в рейтинге считается по звёздам, **заработанным за всё время**: текущий баланс
плюс всё, что ученик потратил на призы. Иначе ребёнок, забравший приз, «падал» бы
в рейтинге — и копить на приз становилось бы невыгодно.
"""
import re
from datetime import date, datetime, timedelta
from typing import Any, Dict, Iterable, List, Optional

from . import db
from .checkin.domain import cancelled_by_calendar, entry_active_on, entry_bounds, is_kindergarten

TOP_SIZE = 5
IDLE_LESSONS = 3          # столько уроков подряд без звёзд — «давно без звёзд»
WEEKS_STUDENT = 8
WEEKS_SCHOOL = 12

# Записи истории, которые не заработаны на уроке: стартовый баланс и импорт из таблицы
NOT_EARNED_REASONS = ("Стартовый баланс", "Импорт из таблицы")
_PARALLEL = re.compile(r"^\s*(\d{1,2})(?!\d)")


# ── Мелкие помощники ──────────────────────────────────────────────────────────

def parse_day(value: Any) -> Optional[date]:
    try:
        return datetime.strptime(str(value)[:10], "%Y-%m-%d").date()
    except (TypeError, ValueError):
        return None


def today() -> date:
    return parse_day(db.today())


def earned(student: Dict[str, Any]) -> int:
    """Заработано за всё время: баланс + всё списанное (призы и списания учителя)."""
    spent = sum(-int(h.get("delta", 0)) for h in student.get("history", []) if int(h.get("delta", 0)) < 0)
    return int(student.get("total_stars", 0)) + spent


def is_earning(entry: Dict[str, Any]) -> bool:
    """Начисление, заработанное ребёнком (а не стартовый баланс)."""
    return int(entry.get("delta", 0)) > 0 and entry.get("reason") not in NOT_EARNED_REASONS


def is_prize(entry: Dict[str, Any]) -> bool:
    return int(entry.get("delta", 0)) < 0 and (
        bool(entry.get("prize_id")) or str(entry.get("reason", "")).startswith("Приз"))


def parallel_of(class_name: str) -> Optional[int]:
    """«5-А», «5 Б», «10-Ф1» → 5, 5, 10. Кружок без номера параллели не имеет."""
    match = _PARALLEL.match(class_name or "")
    return int(match.group(1)) if match else None


def week_start(day: date) -> date:
    return day - timedelta(days=day.weekday())


def school_of_class(database: Dict[str, Any], class_id: Optional[int]) -> Optional[int]:
    cls = db.find_class(database, class_id) if class_id else None
    return cls["school_id"] if cls else None


# ── Рейтинги: класс, параллель, школа ─────────────────────────────────────────

def ranking(students: Iterable[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """По заработанным звёздам, при равенстве — по алфавиту. Скрытые не участвуют."""
    visible = [s for s in students if not s.get("rating_hidden")]
    return sorted(visible, key=lambda s: (-earned(s), s.get("name", "").lower()))


def scope_students(database: Dict[str, Any], student: Dict[str, Any], scope: str) -> Optional[List[Dict[str, Any]]]:
    """Ученики для рейтинга нужного уровня. None — уровня нет (например, кружок без параллели)."""
    cls = db.find_class(database, student.get("class_id"))
    if not cls:
        return None
    if scope == "class":
        return db.class_students(database, cls["id"])
    classes = db.school_classes(database, cls["school_id"])
    if scope == "parallel":
        grade = parallel_of(cls["name"])
        same = [c["id"] for c in classes if grade is not None and parallel_of(c["name"]) == grade]
        if len(same) < 2:
            return None
        return [s for s in database["students"] if s.get("class_id") in same]
    ids = {c["id"] for c in classes}
    if len(ids) < 2:
        return None
    return [s for s in database["students"] if s.get("class_id") in ids]


def leaderboard(database: Dict[str, Any], student: Dict[str, Any], students: List[Dict[str, Any]],
                card) -> Dict[str, Any]:
    """Топ-5, строка самого ученика, место и «сколько до следующего места».
    card(student, place) — как показать строку (кабинет решает, какие поля отдавать)."""
    ranked = ranking(students)
    my_index = next((i for i, s in enumerate(ranked) if s["id"] == student["id"]), None)
    top = [card(s, i + 1) for i, s in enumerate(ranked[:TOP_SIZE])]
    me_row = card(student, my_index + 1) if my_index is not None and my_index >= TOP_SIZE else None
    gap = next_name = None
    if my_index:
        ahead = ranked[my_index - 1]
        gap = max(1, earned(ahead) - earned(student) + 1)
        next_name = ahead["name"]
    return {
        "top": top,
        "me": me_row,
        "my_place": my_index + 1 if my_index is not None else None,
        "class_size": len(ranked),
        "gap_to_next": gap,
        "next_name": next_name,
    }


# ── Активность ученика ────────────────────────────────────────────────────────

def class_lessons(database: Dict[str, Any], class_id: Optional[int]) -> List[Dict[str, Any]]:
    """Уроки класса с раскладкой по ученикам — от новых к старым.
    Уроки до обновления (без раскладки) не знают, кому что досталось, — пропускаем."""
    lessons = [l for l in database.get("lessons", [])
               if l.get("class_id") == class_id and isinstance(l.get("awards"), dict)
               and (l["awards"] or l.get("undone"))]
    return sorted(lessons, key=lambda l: (str(l.get("date", "")), int(l.get("id") or 0)), reverse=True)


def student_activity(database: Dict[str, Any], student: Dict[str, Any], now: Optional[date] = None) -> Dict[str, Any]:
    now = now or today()
    history = student.get("history", [])
    gains = [(parse_day(h.get("date")), int(h["delta"])) for h in history if is_earning(h)]
    gains = [(d, v) for d, v in gains if d]

    def stars_since(days: int) -> int:
        start = now - timedelta(days=days - 1)
        return sum(v for d, v in gains if start <= d <= now)

    this_week = week_start(now)
    weeks = []
    for k in range(WEEKS_STUDENT - 1, -1, -1):
        start = this_week - timedelta(weeks=k)
        end = start + timedelta(days=6)
        weeks.append({"week": start.isoformat(), "stars": sum(v for d, v in gains if start <= d <= end)})

    lessons = class_lessons(database, student.get("class_id"))
    key = str(student["id"])
    got = [key in l.get("awards", {}) for l in lessons]
    streak = 0
    for hit in got:
        if not hit:
            break
        streak += 1
    idle = 0
    for hit in got:
        if hit:
            break
        idle += 1
    month_ago = now - timedelta(days=29)
    recent = [l for l in lessons if (parse_day(l.get("date")) or now) >= month_ago]
    recent_hit = sum(1 for l in recent if key in l.get("awards", {}))

    last_star = max((d for d, _ in gains), default=None)
    return {
        "week": stars_since(7),
        "month": stars_since(30),
        "earned": earned(student),
        "weeks": weeks,
        "streak": streak,
        "idle_lessons": idle,
        "idle": idle >= IDLE_LESSONS,
        "lessons_30": len(recent),
        "lessons_30_with_stars": recent_hit,
        "last_star": last_star.isoformat() if last_star else None,
        "last_seen": student.get("last_seen"),
        "prizes": sum(1 for h in history if is_prize(h)),
    }


# ── Посещаемость ──────────────────────────────────────────────────────────────
# По умолчанию ученик был; в записи урока хранятся только отклонения (attendance):
# absent — не был, late — опоздал, excused — уважительная причина. Был = не absent и не excused.

ATTENDANCE_MARKS = ("absent", "late", "excused")


def _in_period(value: Any, start: Optional[date], end: Optional[date]) -> bool:
    d = parse_day(value)
    return bool(d) and (start is None or d >= start) and (end is None or d <= end)


def lessons_of_class(database: Dict[str, Any], class_id: Optional[int],
                     start: Optional[date] = None, end: Optional[date] = None) -> List[Dict[str, Any]]:
    """Все записи уроков класса за период — со звёздами и без (урок с одной посещаемостью тоже урок).
    Общий урок объединённых классов — у каждого класса своя запись, поэтому класс считает его один раз."""
    return [l for l in database.get("lessons", [])
            if l.get("class_id") == class_id and _in_period(l.get("date"), start, end)]


def _attendance(lessons: List[Dict[str, Any]], student_ids: Iterable[int]) -> Dict[str, Any]:
    ids = [str(i) for i in student_ids]
    counts = {mark: 0 for mark in ATTENDANCE_MARKS}
    for lesson in lessons:
        marks = lesson.get("attendance") or {}
        for key in ids:
            if marks.get(key) in counts:
                counts[marks[key]] += 1
    total = len(lessons) * len(ids)
    present = total - counts["absent"] - counts["excused"]
    return {"lessons": len(lessons), **counts, "missed": counts["absent"] + counts["excused"],
            "rate": round(100 * present / total) if total else None}


# ── Оценки ────────────────────────────────────────────────────────────────────
# Пятибалльная шкала 1–5, в записи урока — только поставленные (grades: {id ученика: оценка}).

def _grades(lessons: List[Dict[str, Any]], student_ids: Iterable[int]) -> Dict[str, Any]:
    """Сколько оценок у этих учеников на этих уроках и средняя (до десятых; оценок нет — None)."""
    ids = {str(i) for i in student_ids}
    values = [int(v) for lesson in lessons for key, v in (lesson.get("grades") or {}).items() if key in ids]
    return {"count": len(values), "avg": round(sum(values) / len(values), 1) if values else None}


def grades_of(database: Dict[str, Any], student: Dict[str, Any],
              start: Optional[date] = None, end: Optional[date] = None) -> Dict[str, Any]:
    """Оценки ученика на уроках его класса за период: сколько и средняя."""
    return _grades(lessons_of_class(database, student.get("class_id"), start, end), [student["id"]])


def class_grades(database: Dict[str, Any], class_id: int,
                 start: Optional[date] = None, end: Optional[date] = None) -> Dict[str, Any]:
    kids = [s["id"] for s in database.get("students", []) if s.get("class_id") == class_id]
    return _grades(lessons_of_class(database, class_id, start, end), kids)


def attendance_of(database: Dict[str, Any], student: Dict[str, Any],
                  start: Optional[date] = None, end: Optional[date] = None) -> Dict[str, Any]:
    """Посещаемость ученика по урокам его класса: сколько уроков, не был / опоздал / уважительная,
    пропусков (не был + уважительная) и rate — доля уроков, где был или опоздал, в процентах
    (уроков нет — None). Отметки ученика в чужих классах (перевели) не считаются."""
    return _attendance(lessons_of_class(database, student.get("class_id"), start, end), [student["id"]])


def class_attendance(database: Dict[str, Any], class_id: int,
                     start: Optional[date] = None, end: Optional[date] = None) -> Dict[str, Any]:
    """То же по классу: по всем его нынешним ученикам (удалённые не считаются). rate — доля
    «ученико-уроков», где ученик был."""
    kids = [s["id"] for s in database.get("students", []) if s.get("class_id") == class_id]
    return _attendance(lessons_of_class(database, class_id, start, end), kids)


# ── Расписание ────────────────────────────────────────────────────────────────

def class_schedule(database: Dict[str, Any], class_id: Optional[int]) -> List[Dict[str, Any]]:
    """Действующие сегодня занятия класса по дням недели и времени, с именем учителя.
    Закрытое или ещё не начавшееся занятие ребёнок не увидит «следующим уроком».
    Урок вдвоём — одной строкой, учителя через запятую."""
    names = {u["id"]: u.get("name", "") for u in database.get("users", [])}
    now = today()
    active = [e for e in database.get("schedule", []) if e.get("class_id") == class_id and entry_active_on(e, now)]
    items = [dict(group[0], teacher=", ".join(n for n in dict.fromkeys(names.get(e.get("user_id"), "") for e in group) if n),
                  tag_name=db.tag_name(database, group[0].get("tag")))
             for group in db.class_lessons(active)]
    return sorted(items, key=lambda e: (e["weekday"], e["start"]))


def schedule_plan(database: Dict[str, Any], class_ids: Iterable[int], start: Optional[date], end: date) -> Dict[str, int]:
    """Сколько занятий было по расписанию с start по end включительно (planned) и на скольких
    из них прошёл урок со звёздами (held). Занятие считается с того дня, как его внесли
    в расписание, поэтому held никогда не больше planned."""
    ids = set(class_ids)
    held_days = {(l.get("class_id"), str(l.get("date", ""))[:10]) for l in database.get("lessons", [])
                 if l.get("class_id") in ids}
    planned = held = 0
    # Урок вдвоём — два занятия, а урок у класса один
    for entry in (group[0] for group in db.class_lessons(e for e in database.get("schedule", [])
                                                          if e.get("class_id") in ids)):
        valid_from, valid_to = entry_bounds(entry)
        created = valid_from or end
        first = max(created, start) if start else created
        last = min(end, valid_to) if valid_to else end
        day = first + timedelta(days=(entry["weekday"] - 1 - first.weekday()) % 7)
        while day <= last:
            planned += 1
            held += (entry["class_id"], day.isoformat()) in held_days
            day += timedelta(weeks=1)
    return {"planned": planned, "held": held}


def planned_lessons(database: Dict[str, Any], class_ids: Iterable[int], start: Optional[date], end: date) -> int:
    return schedule_plan(database, class_ids, start, end)["planned"]


# ── План занятий (MDs/08-teacher-desk.md, этап 5) ──────────────────────────────

PLAN_FULL, PLAN_SHORT, PLAN_OVER = "full", "short", "over"


def _explicit_bounds(entry: Dict[str, Any]) -> tuple:
    """Срок занятия для плана — только явный (valid_from, valid_to): план считает весь период,
    и прошлое, и будущее, а не с того дня, как занятие внесли в таблицу."""
    return parse_day(entry.get("valid_from")), parse_day(entry.get("valid_to"))


def scheduled_by_day(database: Dict[str, Any], class_id: int, start: date, end: date,
                     exceptions: Iterable[Dict[str, Any]] = ()) -> Dict[date, int]:
    """Уроки класса по расписанию с start по end включительно — по дням. Праздники и отмены из
    «Отметок» вычитаются (checkin.domain.cancelled_by_calendar). Общий урок — у каждого класса свой."""
    cls = db.find_class(database, class_id)
    if not cls:
        return {}
    calendar = list(exceptions)
    school = db.find_school(database, cls["school_id"])
    result: Dict[date, int] = {}
    # Урок вдвоём — один урок класса; снят, только если сняли его у всех учителей
    for group in db.class_lessons(e for e in database.get("schedule", []) if e.get("class_id") == class_id):
        entry = group[0]
        weekday = entry.get("weekday")
        if not isinstance(weekday, int) or not 1 <= weekday <= 7:
            continue
        valid_from, valid_to = _explicit_bounds(entry)
        first = max(start, valid_from) if valid_from else start
        last = min(end, valid_to) if valid_to else end
        day = first + timedelta(days=(weekday - first.isoweekday()) % 7)
        while day <= last:
            if not all(cancelled_by_calendar(e, day, cls["school_id"], calendar,
                                             is_kindergarten(school, cls, e.get("lesson"))) for e in group):
                result[day] = result.get(day, 0) + 1
            day += timedelta(weeks=1)
    return result


def held_by_day(database: Dict[str, Any], class_id: int, start: date, end: date,
                scheduled: Dict[date, int]) -> Dict[date, int]:
    """Проведённые уроки класса по дням — записи журнала (со звёздами или только посещаемостью).
    Общий урок — у каждого класса своя запись, значит один на класс. Несколько записей в один день
    считаются не больше, чем уроков в этот день по расписанию (звёзды за урок сохранили дважды —
    урок один); урок вне расписания — один."""
    count: Dict[date, int] = {}
    for lesson in database.get("lessons", []):
        day = parse_day(lesson.get("date"))
        if lesson.get("class_id") == class_id and day and start <= day <= end:
            count[day] = count.get(day, 0) + 1
    return {day: min(n, max(1, scheduled.get(day, 0))) for day, n in count.items()}


def plan_status(database: Dict[str, Any], plan: Dict[str, Any], today: date,
                exceptions: Iterable[Dict[str, Any]] = ()) -> Dict[str, Any]:
    """Сколько уроков класса по плану, по расписанию и в журнале за период плана.

    planned — по плану; scheduled — даст расписание за весь период; held — проведено;
    passed — по расписанию уже должно было пройти к today; ahead — ещё будет до конца периода;
    left — сколько осталось провести по плану. Сегодняшний урок, если он уже в журнале, —
    в passed, иначе — в ahead. state: full — в расписании ровно по плану, short — меньше
    (diff — на сколько), over — больше. on_track — успеваем ли: held + ahead >= planned;
    behind — на сколько не успеваем."""
    start, end = parse_day(plan.get("date_from")), parse_day(plan.get("date_to"))
    planned = int(plan.get("lessons") or 0)
    if not start or not end or end < start:
        empty = {"planned": planned, "scheduled": 0, "held": 0, "passed": 0, "ahead": 0}
        return {**empty, "left": planned, "state": PLAN_SHORT, "diff": planned, "on_track": planned == 0,
                "behind": planned}
    by_day = scheduled_by_day(database, plan["class_id"], start, end, exceptions)
    done = held_by_day(database, plan["class_id"], start, end, by_day)
    scheduled = sum(by_day.values())
    held = sum(done.values())
    on_today = by_day.get(today, 0)
    held_today = min(on_today, done.get(today, 0))
    passed = sum(n for day, n in by_day.items() if day < today) + held_today
    ahead = sum(n for day, n in by_day.items() if day > today) + on_today - held_today
    state = PLAN_FULL if scheduled == planned else PLAN_SHORT if scheduled < planned else PLAN_OVER
    return {
        "planned": planned,
        "scheduled": scheduled,
        "held": held,
        "passed": passed,
        "left": max(0, planned - held),
        "ahead": ahead,
        "state": state,
        "diff": abs(scheduled - planned),
        "on_track": held + ahead >= planned,
        "behind": max(0, planned - held - ahead),
    }


def plan_teachers(database: Dict[str, Any], plan: Dict[str, Any]) -> List[int]:
    """Учителя класса по расписанию — те, чьи занятия действуют в период плана."""
    start, end = parse_day(plan.get("date_from")), parse_day(plan.get("date_to"))
    ids: List[int] = []
    for entry in database.get("schedule", []):
        if entry.get("class_id") != plan.get("class_id") or entry.get("user_id") is None:
            continue
        valid_from, valid_to = _explicit_bounds(entry)
        if (valid_to and start and valid_to < start) or (valid_from and end and valid_from > end):
            continue
        if entry["user_id"] not in ids:
            ids.append(entry["user_id"])
    return ids


def plans_overlap(a: Dict[str, Any], b: Dict[str, Any]) -> bool:
    """Пересекаются ли периоды двух планов (даты включительно)."""
    return str(a["date_from"]) <= str(b["date_to"]) and str(b["date_from"]) <= str(a["date_to"])


# ── Статистика школы ──────────────────────────────────────────────────────────

def school_stats(database: Dict[str, Any], school_id: Optional[int], days: Optional[int],
                 school_ids: Optional[Iterable[int]] = None) -> Dict[str, Any]:
    """Статистика школы — или нескольких школ вместе (school_ids, «Все школы» в панели:
    school_id тогда None). Счёт тот же, меняется только, какие классы берутся."""
    now = today()
    start = now - timedelta(days=days - 1) if days else None
    wanted = [school_id] if school_ids is None else list(school_ids)
    order = {sid: i for i, sid in enumerate(wanted)}
    school_names = {s["id"]: s.get("name", "") for s in database.get("schools", [])}
    classes = sorted((c for c in database["classes"] if c["school_id"] in order),
                     key=lambda c: (order[c["school_id"]], parallel_of(c["name"]) or 99, c["name"]))
    class_ids = {c["id"] for c in classes}
    class_school = {c["id"]: c["school_id"] for c in classes}
    students = [s for s in database["students"] if s.get("class_id") in class_ids]

    def in_period(value: Any) -> bool:
        d = parse_day(value)
        return bool(d) and (start is None or d >= start) and d <= now

    awarded = spent = prizes = 0
    active_ids = set()
    per_class: Dict[int, Dict[str, int]] = {c["id"]: {"stars": 0, "active": 0} for c in classes}
    for s in students:
        got_here = 0
        for h in s.get("history", []):
            if not in_period(h.get("date")):
                continue
            if is_earning(h):
                awarded += int(h["delta"])
                got_here += int(h["delta"])
            elif int(h.get("delta", 0)) < 0:
                spent -= int(h["delta"])
                prizes += 1 if is_prize(h) else 0
        if got_here:
            active_ids.add(s["id"])
            per_class[s["class_id"]]["stars"] += got_here
            per_class[s["class_id"]]["active"] += 1

    lessons = [l for l in database.get("lessons", []) if l.get("class_id") in class_ids and in_period(l.get("date"))]
    lessons_per_class: Dict[int, int] = {}
    for l in lessons:
        lessons_per_class[l["class_id"]] = lessons_per_class.get(l["class_id"], 0) + 1

    # Звёзды по неделям — 12 последних недель, независимо от выбранного периода
    this_week = week_start(now)
    weeks = []
    for k in range(WEEKS_SCHOOL - 1, -1, -1):
        w0 = this_week - timedelta(weeks=k)
        w1 = w0 + timedelta(days=6)
        total = 0
        for s in students:
            for h in s.get("history", []):
                d = parse_day(h.get("date"))
                if d and w0 <= d <= w1 and is_earning(h):
                    total += int(h["delta"])
        weeks.append({"week": w0.isoformat(), "stars": total})

    seen = sum(1 for s in students if in_period(s.get("last_seen")))

    class_rows = []
    seats = present = 0           # ученико-уроки за период и сколько из них ученик был
    for c in classes:
        kids = [s for s in students if s.get("class_id") == c["id"]]
        stars = per_class[c["id"]]["stars"]
        visits = class_attendance(database, c["id"], start, now)
        total = visits["lessons"] * len(kids)
        seats += total
        present += total - visits["missed"]
        class_rows.append({
            "id": c["id"], "name": c["name"], "parallel": parallel_of(c["name"]),
            "school_id": c["school_id"], "school": school_names.get(c["school_id"], ""),
            "students": len(kids), "active": per_class[c["id"]]["active"], "stars": stars,
            "avg": round(stars / len(kids), 1) if kids else 0,
            "lessons": lessons_per_class.get(c["id"], 0),
            "attendance": visits["rate"], "missed": visits["missed"],
            "grade_avg": class_grades(database, c["id"], start, now)["avg"],
            **schedule_plan(database, [c["id"]], start, now),
        })

    class_names = {c["id"]: c["name"] for c in classes}
    student_rows = []
    for s in students:
        act = student_activity(database, s, now)
        visits = attendance_of(database, s, start, now)
        period = sum(int(h["delta"]) for h in s.get("history", []) if is_earning(h) and in_period(h.get("date")))
        student_rows.append({
            "id": s["id"], "name": s["name"], "class_id": s["class_id"],
            "school_id": class_school.get(s["class_id"]),
            "class_name": class_names.get(s["class_id"], ""), "parallel": parallel_of(class_names.get(s["class_id"], "")),
            "earned": earned(s), "period": period, "balance": s.get("total_stars", 0),
            "hidden": bool(s.get("rating_hidden")), "idle": act["idle"], "idle_lessons": act["idle_lessons"],
            "last_star": act["last_star"], "last_seen": s.get("last_seen"),
            "avatar": s.get("avatar"), "attendance": visits["rate"], "missed": visits["missed"],
            "grade_avg": grades_of(database, s, start, now)["avg"],
        })

    # Общий урок объединённых классов — по записи у каждого класса (group общий);
    # у класса это урок, а у учителя и школы — один урок, а не несколько.
    def lesson_key(index: int, lesson: Dict[str, Any]) -> Any:
        return ("group", lesson["group"]) if lesson.get("group") else ("one", index)

    lesson_count = len({lesson_key(i, l) for i, l in enumerate(lessons)})
    names = {u["id"]: u.get("name", "") for u in database.get("users", [])}
    teachers: Dict[Any, Dict[str, Any]] = {}
    counted = set()
    for i, l in enumerate(lessons):
        key = l.get("user_id")
        row = teachers.setdefault(key, {"user_id": key, "name": names.get(key, "") if key else "", "lessons": 0, "stars": 0})
        if lesson_key(i, l) not in counted:
            counted.add(lesson_key(i, l))
            row["lessons"] += 1
        row["stars"] += int(l.get("total_stars", 0))

    return {
        "school_id": school_id,
        "schools": [{"id": sid, "name": school_names.get(sid, "")} for sid in wanted],
        "days": days,
        "from": start.isoformat() if start else None,
        "to": now.isoformat(),
        "totals": {
            "students": len(students), "active": len(active_ids), "awarded": awarded, "spent": spent,
            "prizes": prizes, "lessons": lesson_count, "seen": seen,
            "attendance": round(100 * present / seats) if seats else None,
            "grade_avg": _grades(lessons, [s["id"] for s in students])["avg"],
            **schedule_plan(database, class_ids, start, now),
        },
        "weeks": weeks,
        "classes": class_rows,
        "students": student_rows,
        "teachers": sorted(teachers.values(), key=lambda t: -t["lessons"]),
    }

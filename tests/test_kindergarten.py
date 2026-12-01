"""Детские сады (схема 18): школа-сад отдельным разделом, группа сада в школе (нулевка),
урок во втором времени уроков; каникулы «для кого» — школьные каникулы садовские уроки не снимают."""
from datetime import date, timedelta

from backend import db, stats
from backend.checkin import clock, domain as d, service, store
from conftest import load_db

MON = date(2026, 11, 23)
ADMIN = {"id": 1, "name": "Администратор"}


def entry(entry_id, class_id, start="09:00", end="09:45", lesson=None, user_id=2):
    return {"id": entry_id, "class_id": class_id, "weekday": 1, "start": start, "end": end, "room": "",
            "user_id": user_id, "created_at": "2026-01-01", "valid_from": None, "valid_to": None,
            "lesson": lesson}


def holiday(exc_id, scope, school_id=None):
    return {"id": exc_id, "kind": d.HOLIDAY, "date_from": MON.isoformat(), "date_to": MON.isoformat(),
            "school_id": school_id, "entry_id": None, "user_id": None, "substitute_user_id": None,
            "reason": "Каникулы", "scope": scope}


# ── Правило ───────────────────────────────────────────────────────────────────

def test_is_kindergarten():
    school, garden = {"kind": "school"}, {"kind": "kindergarten"}
    assert d.is_kindergarten(garden, {}, 1), "школа-сад"
    assert d.is_kindergarten(school, {"kindergarten": True}, 1), "нулевка — группа сада в школе"
    assert d.is_kindergarten(school, {}, 101), "второе время уроков"
    assert not d.is_kindergarten(school, {"kindergarten": False}, 3)
    assert not d.is_kindergarten(None, None, None)


def _database():
    return {
        "schools": [{"id": 1, "name": "Томпсон", "kind": "school"}, {"id": 2, "name": "ForKids", "kind": "kindergarten"}],
        "classes": [{"id": 1, "school_id": 1, "name": "5-А"}, {"id": 2, "school_id": 1, "name": "Нулевка", "kindergarten": True},
                    {"id": 3, "school_id": 2, "name": "Старшая"}, {"id": 4, "school_id": 1, "name": "Сад"}],
        "users": [{"id": 2, "name": "Тимур", "role": "teacher", "checkin_tracked": True}],
        "schedule": [entry(1, 1), entry(2, 2, "10:00", "10:45"), entry(3, 3, "09:30", "10:00"),
                     entry(4, 4, "11:00", "11:30", lesson=101)],
        "lessons": [],
    }


def test_school_holiday_keeps_kindergarten_lessons():
    """Каникулы «школьные классы»: урок 5-А снят, а нулевка, сад ForKids и второе время — идут."""
    database = _database()
    status = lambda scope: {l["entry_id"]: l["status"] for l in d.expected_lessons(database, MON, MON, [holiday(1, scope)])}
    assert status("school") == {1: d.CANCELLED, 2: d.PLANNED, 3: d.PLANNED, 4: d.PLANNED}
    assert status("kindergarten") == {1: d.PLANNED, 2: d.CANCELLED, 3: d.CANCELLED, 4: d.CANCELLED}
    assert set(status("").values()) == {d.CANCELLED}, "«все» — как раньше"


def test_plan_count_respects_scope():
    """План занятий (stats) считает каникулы так же, как отметки."""
    database = _database()
    calendar = [holiday(1, "school")]
    assert stats.scheduled_by_day(database, 1, MON, MON, calendar) == {}
    assert stats.scheduled_by_day(database, 2, MON, MON, calendar) == {MON: 1}
    assert stats.scheduled_by_day(database, 4, MON, MON, calendar) == {MON: 1}


# ── API ───────────────────────────────────────────────────────────────────────

def test_new_kindergarten_gets_garden_bells_and_no_rewards(teacher):
    r = teacher.post("/api/schools", json={"name": "Детский сад «Солнышко»", "kind": "kindergarten"})
    assert r.status_code == 200, r.text
    garden = r.json()["school"]
    assert garden["kind"] == "kindergarten" and garden["rewards"] is False
    assert garden["bells"][0] == {"start": "09:30", "end": "10:00"} and len(garden["bells"]) == 5
    assert garden["bells"][-1] == {"start": "11:30", "end": "12:00"}, "по 30 минут без перемен"
    school = teacher.post("/api/schools", json={"name": "Школа № 2"}).json()["school"]
    assert school["kind"] == "school" and school["rewards"] is True and school["bells"][0]["start"] == "08:00"
    assert teacher.post("/api/schools", json={"name": "X", "kind": "college"}).status_code == 422


def test_school_kind_changes_and_name_stays(teacher):
    r = teacher.patch("/api/schools/1", json={"kind": "kindergarten"})
    assert r.status_code == 200 and r.json()["school"]["kind"] == "kindergarten"
    saved = db.find_school(load_db(), 1)
    assert saved["kind"] == "kindergarten" and saved["name"], "название не тронуто"
    assert teacher.patch("/api/schools/1", json={"name": "ForKids"}).json()["school"]["kind"] == "kindergarten"


def test_class_marked_as_kindergarten_group(teacher):
    r = teacher.patch("/api/classes/1", json={"kindergarten": True})
    assert r.status_code == 200 and r.json()["class"]["kindergarten"] is True
    assert db.find_class(load_db(), 1)["kindergarten"] is True
    assert db.find_class(load_db(), 2)["kindergarten"] is False


def test_migration_marks_old_schools_as_schools(teacher):
    database = load_db()
    assert database["version"] == 18 and {s["kind"] for s in database["schools"]} == {"school"}


# ── Каникулы «для кого» в «Отметках» ──────────────────────────────────────────

def test_holiday_scope_saved_and_checked(teacher):
    r = teacher.post("/api/checkin/exceptions", json={"kind": "holiday", "date_from": "2026-11-03", "date_to": "2026-11-10",
                                                      "scope": "school", "reason": "Осенние каникулы"})
    assert r.status_code == 200, r.text
    assert r.json()["exception"]["scope"] == "school"
    listed = teacher.get("/api/checkin/exceptions").json()["exceptions"]
    assert listed[0]["scope"] == "school"
    cancel = teacher.post("/api/checkin/exceptions", json={"kind": "cancel", "date_from": "2026-11-03", "school_id": 1,
                                                           "scope": "school", "reason": "Ремонт"}).json()["exception"]
    assert cancel["scope"] == "", "«для кого» — только у каникул"
    assert teacher.post("/api/checkin/exceptions", json={"kind": "holiday", "date_from": "2026-11-03",
                                                         "scope": "все", "reason": "x"}).status_code == 422


def test_school_holiday_keeps_kindergarten_hours_in_report(teacher):
    """Каникулы «школьные классы» в табеле: часы садовской группы остаются, школьные — нет."""
    def _apply(database):
        database["classes"].append({"id": 50, "school_id": 1, "name": "Нулевка", **db.CLASS_PROFILE_DEFAULTS,
                                    "kindergarten": True})
        database["schedule"] = [entry(1, 1), entry(2, 50, "10:00", "10:45")]
    db.transaction(_apply)
    with store.tx() as conn:
        store.set_setting(conn, "checkin_since", "2026-12-01")      # ноябрь — по расписанию
    service.add_exception(ADMIN, {"kind": "holiday", "date_from": MON.isoformat(), "scope": "school",
                                  "reason": "Каникулы"})
    clock.freeze(clock.at(MON + timedelta(days=1), "12:00"))
    lessons = [l for l in service.month_report(2026, 11)["lessons"] if l["date"] == MON.isoformat()]
    by_class = {l["class"]: l["status"] for l in lessons}
    assert by_class == {"5-А": d.CANCELLED, "Нулевка": d.BY_SCHEDULE}

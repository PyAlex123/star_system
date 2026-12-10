"""Второе время уроков школы (bells2): детский сад рядом со школьными уроками в одной таблице.
Номера его уроков в занятиях — 101, 102, …"""
from datetime import date

from backend import db, stats
from backend.checkin import domain
from conftest import load_db

MAIN = [("09:00", "09:45"), ("09:50", "10:35"), ("10:40", "11:25"), ("11:30", "12:15"), ("12:20", "13:05")]
GARDEN = [("09:30", "10:00"), ("10:00", "10:30"), ("10:30", "11:00"), ("11:00", "11:30"), ("11:30", "12:00")]


def put_bells(client, main=MAIN, second=GARDEN, name="Детский сад", school_id=1, **extra):
    body = {"bells": [{"start": s, "end": e} for s, e in main], "days": 5, **extra}
    if second is not None:
        body["bells2"] = {"name": name, "bells": [{"start": s, "end": e} for s, e in second]}
    elif "bells2" not in extra:
        body["bells2"] = None
    return client.put(f"/api/schedule/bells/{school_id}", json=body)


def cell(client, lesson, weekday=1, class_id=1, **kw):
    return client.put("/api/schedule/cell", json={"school_id": 1, "weekday": weekday, "lesson": lesson,
                                                  "class_id": class_id, **kw})


def test_migration_adds_empty_second_time(teacher):
    school = teacher.get("/api/state").json()["schools"][0]
    assert school["bells2"] is None
    assert load_db()["version"] == db.DB_VERSION == 19


def test_second_time_saved_and_overlaps_main(teacher):
    r = put_bells(teacher)
    assert r.status_code == 200, r.text
    second = r.json()["bells2"]
    assert second["name"] == "Детский сад" and len(second["bells"]) == 5
    school = db.find_school(load_db(), 1)
    assert db.bell_at(school, 101) == {"start": "09:30", "end": "10:00"}
    assert db.bell_at(school, 2) == {"start": "09:50", "end": "10:35"}
    assert db.bell_at(school, 106) is None and db.bell_at(school, 6) is None
    log = teacher.get("/api/state").json()["schedule_log"][0]["text"]
    assert log == "Второе время уроков «Детский сад»: 5 уроков, первый 09:30–10:00"


def test_second_time_checks(teacher):
    r = put_bells(teacher, second=[("10:00", "10:30"), ("10:20", "10:50")])
    assert r.status_code == 400 and "2-й урок (Детский сад) начинается раньше" in r.json()["detail"]
    r = put_bells(teacher, second=[("09:50", "10:35")])
    assert r.status_code == 400 and "есть и в основном времени" in r.json()["detail"]
    assert put_bells(teacher, name="  ").status_code == 400
    assert put_bells(teacher, second=[]).status_code == 422


def test_cell_in_second_time_takes_its_bell(teacher):
    put_bells(teacher)
    r = cell(teacher, 101)
    assert r.status_code == 200, r.text
    entry = r.json()["entry"]
    assert (entry["lesson"], entry["start"], entry["end"]) == (101, "09:30", "10:00")
    assert cell(teacher, 102, class_id=2).status_code == 200
    assert cell(teacher, 106).status_code == 400, "такого урока во втором времени нет"
    assert cell(teacher, 113).status_code == 422
    log = teacher.get("/api/state").json()["schedule_log"][0]["text"]
    assert log.startswith("Пн, 2-й урок (Детский сад): поставлен 5-Б")


def test_same_class_cannot_sit_in_overlapping_rows(teacher):
    put_bells(teacher)
    cell(teacher, 1)                                   # 09:00–09:45
    r = cell(teacher, 101)                             # 09:30–10:00 — тот же класс
    assert r.status_code == 400 and "уже есть занятие 09:00–09:45" in r.json()["detail"]


def test_second_time_moves_lessons_and_guards_removal(teacher):
    put_bells(teacher)
    cell(teacher, 103)
    moved = put_bells(teacher, second=[(s, e) for s, e in [("09:35", "10:05"), ("10:05", "10:35"), ("10:35", "11:05")]])
    assert moved.status_code == 200, moved.text
    entry = load_db()["schedule"][0]
    assert (entry["lesson"], entry["start"], entry["end"]) == (103, "10:35", "11:05"), "занятие переехало со своим уроком"
    r = put_bells(teacher, second=[("09:35", "10:05")])
    assert r.status_code == 400 and "«Детский сад» после 1-го стоят занятия" in r.json()["detail"]
    r = put_bells(teacher, second=None)
    assert r.status_code == 400 and "«Детский сад» стоят занятия" in r.json()["detail"]
    cell(teacher, 103, class_id=None)
    assert put_bells(teacher, second=None).status_code == 200
    assert db.find_school(load_db(), 1)["bells2"] is None
    assert teacher.get("/api/state").json()["schedule_log"][0]["text"] == "Второе время уроков «Детский сад» убрано"


def test_old_clients_keep_second_time(teacher):
    put_bells(teacher)
    r = teacher.put("/api/schedule/bells/1", json={"bells": [{"start": s, "end": e} for s, e in MAIN], "days": 6})
    assert r.status_code == 200 and r.json()["bells2"]["name"] == "Детский сад", "без поля bells2 второе время остаётся"


def test_form_lesson_lands_in_second_time_row(teacher):
    put_bells(teacher)
    created = teacher.post("/api/schedule", json={"class_id": 1, "weekdays": [2], "start": "10:00",
                                                  "end": "10:30"}).json()["created"][0]
    assert created["lesson"] == 102, "время совпало с садовым уроком — занятие в его строке"


def test_garden_lesson_counts_as_hour(teacher):
    put_bells(teacher)
    cell(teacher, 101)
    database = load_db()
    for user in database["users"]:
        user["checkin_tracked"] = True
    for entry in database["schedule"]:
        entry["created_at"] = "2026-11-01"
    monday = date(2026, 11, 30)
    lessons = domain.expected_lessons(database, monday, monday, [])
    assert [(l["class_name"]) for l in lessons] == ["5-А"]
    held = dict(lessons[0], status=domain.CHECKED_IN)
    assert domain.duration_minutes(held) == 30
    assert domain.counted_minutes(held, True) == 60, "занятие сада 30 минут — как час"
    assert stats.planned_lessons(database, [1], monday, monday) == 1

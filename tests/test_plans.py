"""План занятий: сколько уроков должно пройти у класса за период (MDs/08-teacher-desk.md, этап 5)."""
import json
from datetime import date

import pytest

from backend import config, db, stats
from conftest import TEACHER_LOGIN, TEACHER_PASSWORD, load_db, panel_client

# ── Счёт (чистая функция) ────────────────────────────────────────────────────
# Ноябрь 2026: 2-е — понедельник. Период плана — 4 недели, со 2 по 29 ноября.

PERIOD = {"class_id": 1, "date_from": "2026-11-02", "date_to": "2026-11-29"}


def entry(eid, weekday, class_id=1, user=7, valid_from=None, valid_to=None):
    return {"id": eid, "class_id": class_id, "weekday": weekday, "start": "08:00", "end": "08:45", "room": "",
            "user_id": user, "created_at": "2026-11-20", "lesson": 1, "valid_from": valid_from, "valid_to": valid_to}


def record(day, class_id=1, **extra):
    return {"id": hash((day, class_id, json.dumps(extra, sort_keys=True))) % 10 ** 6, "class_id": class_id,
            "date": day, "total_stars": 3, "awards": {}, "undone": {}, "attendance": {}, **extra}


def base(schedule, lessons=()):
    return {"schools": [{"id": 1, "name": "Школа"}, {"id": 2, "name": "Вторая"}],
            "classes": [{"id": 1, "school_id": 1, "name": "5-А"}, {"id": 2, "school_id": 1, "name": "5-Б"}],
            "schedule": schedule, "lessons": list(lessons), "users": []}


def status(database, lessons, today, exceptions=(), **plan):
    return stats.plan_status(database, {**PERIOD, "lessons": lessons, **plan}, date.fromisoformat(today), exceptions)


def test_two_lessons_a_week_whole_period_including_future():
    """Расписание считается на весь период, а не с того дня, как занятие внесли (created_at — 20.11)."""
    database = base([entry(1, 1), entry(2, 3)])
    got = status(database, 8, "2026-11-01")
    assert (got["scheduled"], got["passed"], got["ahead"], got["held"]) == (8, 0, 8, 0), "период в будущем"
    assert got["state"] == "full" and got["on_track"] is True and got["left"] == 8


def test_entry_with_validity_period():
    database = base([entry(1, 1), entry(2, 3, valid_to="2026-11-15"), entry(3, 5, valid_from="2026-11-23")])
    got = status(database, 8, "2026-11-01")
    assert got["scheduled"] == 4 + 2 + 1, "Пн — 4, Ср до 15-го — 2, Пт с 23-го — 1"


def test_held_counts_one_per_lesson_and_off_schedule():
    lessons = [record("2026-11-02"), record("2026-11-02", total_stars=1),     # звёзды сохранили дважды — урок один
               record("2026-11-04"),
               record("2026-11-06"),                                          # урок вне расписания — тоже урок
               record("2026-11-09", class_id=2),                              # другой класс
               record("2026-10-30"), record("2026-11-30")]                    # вне периода
    database = base([entry(1, 1), entry(2, 3)], lessons)
    got = status(database, 8, "2026-12-01")
    assert got["held"] == 3 and got["left"] == 5
    assert (got["passed"], got["ahead"]) == (8, 0), "период в прошлом"
    assert got["on_track"] is False and got["behind"] == 5


def test_two_lessons_same_day_count_twice():
    database = base([entry(1, 1), entry(2, 1)], [record("2026-11-02"), record("2026-11-02"), record("2026-11-02")])
    assert status(database, 8, "2026-11-03")["held"] == 2, "по расписанию два урока в понедельник — не больше двух"


def test_joint_lesson_is_one_per_class():
    joint = [record("2026-11-02", group=1, joint_names="5-А + 5-Б"), record("2026-11-02", class_id=2, group=1)]
    database = base([entry(1, 1), entry(2, 1, class_id=2)], joint)
    assert status(database, 4, "2026-11-03")["held"] == 1
    assert status(database, 4, "2026-11-03", class_id=2)["held"] == 1


def test_holidays_and_cancels_are_subtracted():
    database = base([entry(1, 1, user=7), entry(2, 3, user=8)])
    holiday = {"id": 1, "kind": "holiday", "date_from": "2026-11-09", "date_to": "2026-11-11", "school_id": None,
               "user_id": None, "entry_id": None}
    assert status(database, 8, "2026-11-01", [holiday])["scheduled"] == 6, "праздник снял Пн и Ср одной недели"
    other_school = {**holiday, "school_id": 2}
    assert status(database, 8, "2026-11-01", [other_school])["scheduled"] == 8, "праздник другой школы"
    sick = {"id": 2, "kind": "cancel", "date_from": "2026-11-16", "date_to": "2026-11-29", "school_id": None,
            "user_id": 8, "entry_id": None}
    assert status(database, 8, "2026-11-01", [sick])["scheduled"] == 6, "отмена у одного учителя — только его уроки"
    # Заменяющий заболел — урок, который он заменял, тоже снят; сама замена урок не снимает
    swap = {"id": 3, "kind": "substitute", "date_from": "2026-11-02", "date_to": "2026-11-02", "school_id": None,
            "user_id": 7, "entry_id": None, "substitute_user_id": 9}
    assert status(database, 8, "2026-11-01", [swap])["scheduled"] == 8
    sub_sick = {**sick, "id": 4, "user_id": 9, "date_from": "2026-11-02", "date_to": "2026-11-02"}
    assert status(database, 8, "2026-11-01", [swap, sub_sick])["scheduled"] == 7


def test_today_lesson_moves_from_ahead_to_passed_when_held():
    database = base([entry(1, 1), entry(2, 3)], [record("2026-11-02"), record("2026-11-04"), record("2026-11-09")])
    before = status(database, 8, "2026-11-16")
    assert (before["passed"], before["ahead"], before["held"]) == (4, 4, 3), "сегодняшний урок ещё впереди"
    database["lessons"].append(record("2026-11-16"))
    after = status(database, 8, "2026-11-16")
    assert (after["passed"], after["ahead"], after["held"]) == (5, 3, 4)
    assert after["passed"] + after["ahead"] == after["scheduled"] == 8


@pytest.mark.parametrize("planned,state,diff", [(8, "full", 0), (9, "short", 1), (11, "short", 3), (7, "over", 1)])
def test_state_on_borders(planned, state, diff):
    got = status(base([entry(1, 1), entry(2, 3)]), planned, "2026-11-01")
    assert (got["state"], got["diff"]) == (state, diff)


def test_on_track_on_borders():
    database = base([entry(1, 1), entry(2, 3)], [record("2026-11-02"), record("2026-11-04")])
    # к 10.11: проведено 2, по расписанию впереди ещё 5 (Ср 11-го и три недели) → успеваем на 7
    assert status(database, 7, "2026-11-10")["on_track"] is True
    got = status(database, 8, "2026-11-10")
    assert got["on_track"] is False and got["behind"] == 1 and got["state"] == "full"
    assert status(database, 6, "2026-11-10")["on_track"] is True


def test_teachers_of_period():
    database = base([entry(1, 1, user=7), entry(2, 3, user=8, valid_to="2026-10-31"), entry(3, 5, user=9),
                     entry(4, 2, user=None), entry(5, 4, user=7)])
    assert stats.plan_teachers(database, PERIOD) == [7, 9], "занятие кончилось до периода — не его учитель"


# ── API ──────────────────────────────────────────────────────────────────────

def new_plans(client, class_ids, date_from="2026-09-01", date_to="2026-10-31", lessons=16, note="1-я четверть"):
    return client.post("/api/plans", json={"class_ids": class_ids, "date_from": date_from, "date_to": date_to,
                                           "lessons": lessons, "note": note})


def test_create_for_several_classes(teacher):
    r = new_plans(teacher, [1, 2, 3, 2])
    assert r.status_code == 200, r.text
    created = r.json()["created"]
    assert [p["class_id"] for p in created] == [1, 2, 3] and r.json()["skipped"] == []
    assert len({p["id"] for p in created}) == 3
    assert created[0]["class_name"] == "5-А" and created[0]["status"]["planned"] == 16
    assert load_db()["settings"]["last_plan_id"] == max(p["id"] for p in created)


def test_overlapping_periods(teacher):
    assert new_plans(teacher, [1]).status_code == 200
    r = new_plans(teacher, [1], date_from="2026-10-31", date_to="2026-12-25", note="2-я четверть")
    assert r.status_code == 400 and "не пересекаются" in r.json()["detail"] and "«1-я четверть»" in r.json()["detail"]
    r = new_plans(teacher, [1, 2], date_from="2026-10-15", date_to="2026-12-25")
    assert r.status_code == 200
    assert [p["class_id"] for p in r.json()["created"]] == [2], "класс с пересечением пропущен"
    assert r.json()["skipped"][0]["class_id"] == 1 and "не пересекаются" in r.json()["skipped"][0]["reason"]
    assert new_plans(teacher, [1], date_from="2026-11-01", date_to="2026-12-25").status_code == 200, "встык — можно"


@pytest.mark.parametrize("change,code", [
    ({"date_from": "2026-11-01", "date_to": "2026-10-01"}, 400),
    ({"date_from": "2026-01-01", "date_to": "2027-02-05"}, 400),        # длиннее 400 дней
    ({"date_from": "2026-01-01", "date_to": "2027-02-04"}, 200),        # ровно 400
    ({"lessons": 0}, 422), ({"lessons": 401}, 422), ({"note": "x" * 81}, 422),
    ({"date_from": "01.09.2026"}, 422), ({"class_ids": []}, 422),
])
def test_plan_fields(teacher, change, code):
    body = {"class_ids": [1], "date_from": "2026-09-01", "date_to": "2026-10-31", "lessons": 16, "note": "", **change}
    assert teacher.post("/api/plans", json=body).status_code == code


def test_teacher_reads_does_not_change(teacher, school_teacher):
    plan = new_plans(teacher, [1]).json()["created"][0]
    r = school_teacher.get("/api/plans?school_id=1")
    assert r.status_code == 200 and [p["id"] for p in r.json()["plans"]] == [plan["id"]]
    assert "status" in r.json()["plans"][0] and "teachers" in r.json()["plans"][0]
    assert new_plans(school_teacher, [1]).status_code == 403
    assert school_teacher.patch(f"/api/plans/{plan['id']}", json={"lessons": 3}).status_code == 403
    assert school_teacher.delete(f"/api/plans/{plan['id']}").status_code == 403
    assert school_teacher.get(f"/api/plans/preview?class_id=1&date_from=2026-09-01&date_to=2026-10-31").status_code == 403
    assert school_teacher.get(f"/api/plans?school_id={school_teacher.other['school']}").status_code == 404, "чужая школа"
    state = school_teacher.get("/api/state").json()
    assert [p["id"] for p in state["plans"]] == [plan["id"]]


def test_school_management_reads_plans(teacher):
    teacher.post("/api/users", json={"login": "direktor", "name": "Директор", "password": "direktor-2026",
                                     "posts": {"1": ["director"]}})
    new_plans(teacher, [1])
    director = panel_client("direktor", "direktor-2026")
    assert len(director.get("/api/plans?school_id=1").json()["plans"]) == 1
    assert new_plans(director, [2]).status_code == 403


def test_foreign_plans_not_in_state(teacher, school_teacher):
    new_plans(teacher, [school_teacher.other["class"]])
    assert school_teacher.get("/api/state").json()["plans"] == []
    assert len(teacher.get("/api/state").json()["plans"]) == 1


def test_update_and_delete(teacher):
    first = new_plans(teacher, [1]).json()["created"][0]
    second = new_plans(teacher, [1], date_from="2026-11-01", date_to="2026-12-25", note="2-я").json()["created"][0]
    r = teacher.patch(f"/api/plans/{first['id']}", json={"lessons": 18, "note": "  Осень  "})
    assert r.status_code == 200 and (r.json()["plan"]["lessons"], r.json()["plan"]["note"]) == (18, "Осень")
    r = teacher.patch(f"/api/plans/{first['id']}", json={"date_to": "2026-11-05"})
    assert r.status_code == 400 and "«2-я»" in r.json()["detail"]
    assert teacher.patch(f"/api/plans/{first['id']}", json={"date_from": "2026-08-25"}).status_code == 200
    assert teacher.patch("/api/plans/999", json={"lessons": 3}).status_code == 404
    assert teacher.delete(f"/api/plans/{second['id']}").status_code == 200
    assert teacher.delete(f"/api/plans/{second['id']}").status_code == 404
    again = new_plans(teacher, [2]).json()["created"][0]
    assert again["id"] > second["id"], "номера не повторяются"


def test_deleting_class_or_school_drops_plans(teacher):
    new_plans(teacher, [1, 2])
    assert teacher.delete("/api/classes/2").status_code == 200
    assert [p["class_id"] for p in load_db()["plans"]] == [1]
    other = teacher.post("/api/schools", json={"name": "Вторая"}).json()["school"]["id"]
    cls = teacher.post("/api/classes", json={"school_id": other, "name": "1-А"}).json()["class"]["id"]
    new_plans(teacher, [cls])
    assert teacher.delete(f"/api/schools/{other}").status_code == 200
    assert [p["class_id"] for p in load_db()["plans"]] == [1]


def test_status_through_api_and_preview(teacher):
    def _apply(database):
        database["schedule"] = [entry(1, 1, user=None), entry(2, 3, user=None)]
    db.transaction(_apply)
    r = teacher.get("/api/plans/preview?class_id=1&date_from=2026-11-02&date_to=2026-11-29")
    assert r.json() == {"scheduled": 8}
    assert teacher.get("/api/plans/preview?class_id=1&date_from=2026-11-29&date_to=2026-11-02").status_code == 400
    assert teacher.get("/api/plans/preview?class_id=999&date_from=2026-11-02&date_to=2026-11-29").status_code == 404
    plan = new_plans(teacher, [1], date_from="2026-11-02", date_to="2026-11-29", lessons=10).json()["created"][0]
    assert plan["status"]["scheduled"] == 8 and plan["status"]["state"] == "short" and plan["status"]["diff"] == 2


def test_school_without_rewards_counts_attendance_lessons(teacher):
    assert teacher.put("/api/schools/1/rewards", json={"rewards": False}).status_code == 200
    r = teacher.post("/api/lessons/complete", json={"class_id": 1, "date": "2026-11-02", "awards": [],
                                                    "attendance": [{"student_id": 101, "status": "absent"}]})
    assert r.status_code == 200, r.text
    plan = new_plans(teacher, [1], date_from="2026-11-01", date_to="2026-11-30", lessons=8).json()["created"][0]
    assert plan["status"]["held"] == 1


def test_migration_adds_plans():
    data = json.loads(json.dumps(db.DEFAULT_DB))
    data.pop("plans")
    data["version"] = 14
    data["users"] = [{"id": 1, "login": "admin", "name": "Админ", "role": "superadmin", "school_ids": [], "posts": {},
                      "password_hash": "x", "session_key": "k"}]
    config.DB_FILE.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    migrated = db.load_db()
    assert migrated["plans"] == [] and migrated["version"] == db.DB_VERSION == 17
    mtime = config.DB_FILE.stat().st_mtime_ns
    assert db.load_db() == migrated and config.DB_FILE.stat().st_mtime_ns == mtime, "повторно — без изменений"


def test_school_teacher_login_is_teacher():
    """Учитель из conftest ведёт уроки в школе 1 — на нём проверяется «читает, не меняет»."""
    me = panel_client(TEACHER_LOGIN, TEACHER_PASSWORD).get("/api/state").json()["me"]
    assert "teacher" in me["posts"]["1"]

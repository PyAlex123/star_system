"""Метки уроков: «Инф гос», «Инф кружок», «Робототехника» — у урока в расписании (схема 17)."""
from fastapi.testclient import TestClient

from backend import db
from backend.main import app
from conftest import load_db, panel_client, TEACHER_LOGIN, TEACHER_PASSWORD


def cell(client, lesson=1, weekday=1, **kw):
    body = {"school_id": 1, "weekday": weekday, "lesson": lesson, "class_id": 1}
    body.update(kw)
    return client.put("/api/schedule/cell", json=body)


def tags_of(weekday=1, lesson=1):
    return [e.get("tag") for e in load_db()["schedule"] if e["weekday"] == weekday and e.get("lesson") == lesson]


def test_migration_adds_tags(teacher):
    state = teacher.get("/api/state").json()
    assert [t["name"] for t in state["lesson_tags"]] == ["Инф гос", "Инф кружок", "Робототехника"]
    assert load_db()["version"] == db.DB_VERSION == 17


def test_tag_is_common_for_the_whole_lesson(teacher):
    teacher.post("/api/users", json={"login": "petrova", "name": "Петрова", "school_ids": [1]})
    assert cell(teacher, class_ids=[1, 2], tag="t3").status_code == 200
    assert tags_of() == ["t3"] * 4, "объединённые классы × два учителя — метка у всех занятий"
    cell(teacher, class_ids=[1, 2], tag="t1")
    assert tags_of() == ["t1"] * 4
    assert cell(teacher, class_ids=[1, 2]).json().get("unchanged") is True, "без tag — метка остаётся"
    cell(teacher, class_ids=[1, 2], tag=None)
    assert tags_of() == [None] * 4
    log = teacher.get("/api/state").json()["schedule_log"]
    assert log[0]["text"] == "Пн, 1-й урок, 5-А + 5-Б: метка Инф гос → —"
    assert log[1]["text"] == "Пн, 1-й урок, 5-А + 5-Б: метка Робототехника → Инф гос"
    assert cell(teacher, class_ids=[1, 2], tag="t9").status_code == 422


def test_new_lesson_takes_the_class_usual_tag(teacher):
    cell(teacher, lesson=1, weekday=1, tag="t3")
    cell(teacher, lesson=2, weekday=1, tag="t3")
    cell(teacher, lesson=3, weekday=1, tag="t1")
    cell(teacher, lesson=1, weekday=2)
    assert tags_of(weekday=2) == ["t3"], "новый урок класса — самая частая его метка"
    cell(teacher, lesson=2, weekday=2, class_id=2)
    assert tags_of(weekday=2, lesson=2) == [None], "у класса без меток — без метки"
    created = teacher.post("/api/schedule", json={"class_id": 1, "weekdays": [4], "start": "15:00",
                                                  "end": "15:45"}).json()["created"]
    assert created[0]["tag"] == "t3"


def test_patch_shares_tag_in_cell(teacher):
    cell(teacher, class_ids=[1, 2], tag="t2")
    first = load_db()["schedule"][0]
    r = teacher.patch(f"/api/schedule/{first['id']}", json={"tag": "t3"})
    assert r.status_code == 200, r.text
    assert tags_of() == ["t3", "t3"], "кабинет и метка у урока общие"
    assert "метка Инф кружок → Робототехника" in teacher.get("/api/state").json()["schedule_log"][0]["text"]


def test_only_admin_renames_tags(teacher):
    body = {"tags": [{"id": "t1", "name": "Информатика (гос)", "short": "Гос"},
                     {"id": "t2", "name": "Кружок", "short": "Кр"},
                     {"id": "t3", "name": "Робототехника", "short": "Робо"}]}
    plain = panel_client(TEACHER_LOGIN, TEACHER_PASSWORD)
    assert plain.put("/api/schedule/tags", json=body).status_code == 403
    r = teacher.put("/api/schedule/tags", json=body)
    assert r.status_code == 200 and r.json()["lesson_tags"][0]["name"] == "Информатика (гос)"
    assert db.lesson_tags(load_db())[1] == {"id": "t2", "name": "Кружок", "short": "Кр"}
    assert teacher.put("/api/schedule/tags", json={"tags": body["tags"][:2]}).status_code == 422
    bad = {"tags": [dict(t, short="  ") for t in body["tags"]]}
    assert teacher.put("/api/schedule/tags", json=bad).status_code == 400


def test_student_sees_tag_name(teacher, student_headers):
    cell(teacher, tag="t3")
    me = TestClient(app).get("/api/me", headers=student_headers(101)).json()
    assert me["schedule"][0]["tag_name"] == "Робототехника"

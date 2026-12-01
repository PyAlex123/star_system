"""Рабочий стол учителя, этап 2 (схема 14): у класса кабинет и классный руководитель,
у сотрудника телефон. ТЗ — MDs/08-teacher-desk.md §3."""
import json

import pytest
from fastapi.testclient import TestClient

from backend import config, db
from backend.main import app
from conftest import load_db, panel_client

LOGIN, PASSWORD = "alisher.r", "alisher-2026"
HEAD = {"room": "12", "head_name": "Иванова Анна Петровна", "head_phone": "+998 90 123-45-67"}


@pytest.fixture
def two_schools(teacher):
    """Сотрудник — учитель в школе 1 и директор (без уроков) в школе 2."""
    second = teacher.post("/api/schools", json={"name": "Школа на Чиланзаре"}).json()["school"]["id"]
    cls = teacher.post("/api/classes", json={"school_id": second, "name": "9-А"}).json()["class"]["id"]
    r = teacher.post("/api/users", json={"login": LOGIN, "name": "Алишер Р.", "password": PASSWORD,
                                         "posts": {"1": ["teacher"], str(second): ["director"]}})
    assert r.status_code == 200, r.text
    client = panel_client(LOGIN, PASSWORD)
    client.ids = {"school": second, "class": cls, "user": r.json()["user"]["id"]}
    return client


# ── Схема 14 ─────────────────────────────────────────────────────────────────

def test_v13_gets_class_and_staff_fields():
    data = json.loads(json.dumps(db.DEFAULT_DB))
    data["version"] = 13
    data["classes"] = [{"id": 1, "school_id": 1, "name": "5-А"}, {"id": 2, "school_id": 1, "name": "5-Б", "room": "7"}]
    data["users"] = [{"id": 1, "login": "admin", "name": "Админ", "role": "superadmin", "school_ids": [], "posts": {},
                      "password_hash": "x", "session_key": "k"}]
    config.DB_FILE.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    migrated = db.load_db()
    assert migrated["version"] == db.DB_VERSION == 18
    assert migrated["classes"][0] == {"id": 1, "school_id": 1, "name": "5-А", "room": "", "head_name": "", "head_phone": "",
                                     "kindergarten": False}
    assert migrated["classes"][1]["room"] == "7", "заполненное не затирается"
    assert all(u["phone"] == "" for u in migrated["users"])
    mtime = config.DB_FILE.stat().st_mtime_ns
    assert db.load_db() == migrated and config.DB_FILE.stat().st_mtime_ns == mtime, "повторно — без изменений"


def test_new_classes_get_empty_fields(teacher):
    one = teacher.post("/api/classes", json={"school_id": 1, "name": "7-В"}).json()["class"]
    many = teacher.post("/api/classes/bulk", json={"school_id": 1, "names": ["8-А", "8-Б"]}).json()["created"]
    r = teacher.post("/api/students/bulk", json=[{"school_id": 1, "class_name": "Кружок", "name": "Иванов Илья"}])
    assert r.status_code == 200, r.text
    imported = db.find_class_by_name(load_db(), 1, "Кружок")
    for cls in [one, *many, imported]:
        assert (cls["room"], cls["head_name"], cls["head_phone"]) == ("", "", ""), cls["name"]


# ── Правка класса ────────────────────────────────────────────────────────────

def test_teacher_edits_class_of_own_school(two_schools):
    r = two_schools.patch("/api/classes/1", json={**HEAD, "head_name": "  Иванова   Анна Петровна "})
    assert r.status_code == 200, r.text
    cls = db.find_class(load_db(), 1)
    assert (cls["room"], cls["head_name"], cls["head_phone"]) == ("12", "Иванова Анна Петровна", "+998 90 123-45-67")
    assert cls["name"] == "5-А", "название не трогали — не изменилось"
    # Пустые строки — убрать
    assert two_schools.patch("/api/classes/1", json={"room": "", "head_phone": ""}).status_code == 200
    cls = db.find_class(load_db(), 1)
    assert (cls["room"], cls["head_name"], cls["head_phone"]) == ("", "Иванова Анна Петровна", "")


def test_class_edit_rights(two_schools, teacher):
    third = teacher.post("/api/schools", json={"name": "Третья школа"}).json()["school"]["id"]
    foreign = teacher.post("/api/classes", json={"school_id": third, "name": "1-А"}).json()["class"]["id"]
    assert two_schools.patch(f"/api/classes/{foreign}", json=HEAD).status_code == 404, "чужая школа"
    assert two_schools.patch(f"/api/classes/{two_schools.ids['class']}", json=HEAD).status_code == 403, \
        "директор без уроков класс не правит"
    assert teacher.patch(f"/api/classes/{foreign}", json=HEAD).status_code == 200, "администратору — можно"


@pytest.mark.parametrize("field,size", [("room", 21), ("head_name", 81), ("head_phone", 31)])
def test_class_field_lengths(teacher, field, size):
    assert teacher.patch("/api/classes/1", json={field: "7" * size}).status_code == 422


def test_phone_is_cleaned_and_checked(teacher):
    r = teacher.patch("/api/classes/1", json={"head_phone": "12-34"})
    assert r.status_code == 400 and "7 цифр" in r.json()["detail"]
    assert teacher.patch("/api/classes/1", json={"head_phone": "+998 (90) 123-45-67 доб."}).status_code == 200
    assert db.find_class(load_db(), 1)["head_phone"] == "+998 (90) 123-45-67"


def test_student_does_not_see_class_head_phone(teacher, student_headers):
    teacher.patch("/api/classes/1", json=HEAD)
    r = TestClient(app).get("/api/me", headers=student_headers(101))
    assert r.status_code == 200
    assert "head_phone" not in r.text and "123-45-67" not in r.text and "Иванова Анна" not in r.text


def test_panel_sees_class_head(two_schools, teacher):
    teacher.patch("/api/classes/1", json=HEAD)
    cls = next(c for c in two_schools.get("/api/state").json()["classes"] if c["id"] == 1)
    assert cls["head_phone"] == HEAD["head_phone"] and cls["room"] == "12", "учителю школы — видно"


# ── Телефон сотрудника ───────────────────────────────────────────────────────

def test_admin_sets_staff_phone(teacher):
    r = teacher.post("/api/users", json={"login": "petrova", "name": "Петрова", "posts": {"1": ["teacher"]},
                                         "phone": "+998 91 000 11 22"})
    assert r.status_code == 200, r.text
    uid = r.json()["user"]["id"]
    assert r.json()["user"]["phone"] == "+998 91 000 11 22"
    assert teacher.patch(f"/api/users/{uid}", json={"phone": "90 555 44 33"}).status_code == 200
    assert db.find_user(load_db(), uid)["phone"] == "90 555 44 33"
    assert teacher.patch(f"/api/users/{uid}", json={"name": "Петрова А."}).status_code == 200
    assert db.find_user(load_db(), uid)["phone"] == "90 555 44 33", "без поля — телефон не трогаем"
    assert teacher.patch(f"/api/users/{uid}", json={"phone": "555"}).status_code == 400
    assert teacher.post("/api/users", json={"login": "sidorov", "name": "Сидоров", "phone": "1" * 31}).status_code == 422


def test_own_phone_in_cabinet(two_schools, teacher):
    r = two_schools.put("/api/auth/teacher/profile", json={"phone": "+998 93 777-00-11"})
    assert r.status_code == 200 and r.json()["phone"] == "+998 93 777-00-11"
    assert two_schools.get("/api/state").json()["me"]["phone"] == "+998 93 777-00-11"
    assert two_schools.put("/api/auth/teacher/profile", json={"phone": "12"}).status_code == 400
    assert two_schools.put("/api/auth/teacher/profile", json={"phone": ""}).json()["phone"] == ""
    # Директору без уроков свой телефон тоже можно
    director = teacher.post("/api/users", json={"login": "direktor", "name": "Директор", "password": "direktor-2026",
                                                "posts": {"1": ["director"]}}).json()["user"]["id"]
    assert panel_client("direktor", "direktor-2026").put("/api/auth/teacher/profile",
                                                          json={"phone": "71 200 00 00"}).status_code == 200
    assert db.find_user(load_db(), director)["phone"] == "71 200 00 00"


def test_staff_phone_hidden_from_colleagues(two_schools, teacher):
    uid = teacher.post("/api/users", json={"login": "petrova", "name": "Петрова", "posts": {"1": ["teacher"]},
                                           "phone": "+998 91 000 11 22"}).json()["user"]["id"]
    state = two_schools.get("/api/state").json()
    colleague = next(s for s in state["staff"] if s["id"] == uid)
    assert "phone" not in colleague and "000 11 22" not in json.dumps(state["staff"], ensure_ascii=False)
    admin_state = teacher.get("/api/state").json()
    assert next(u for u in admin_state["users"] if u["id"] == uid)["phone"] == "+998 91 000 11 22"

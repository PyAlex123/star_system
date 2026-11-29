"""Рабочий стол учителя, этап 3: посещаемость. По умолчанию ученик был; учитель отмечает
отклонения — не был (absent), опоздал (late), уважительная причина (excused).
ТЗ — MDs/08-teacher-desk.md §4."""
import io
import json
from datetime import date

from fastapi.testclient import TestClient
from openpyxl import load_workbook

from backend import config, db, excel, stats
from backend.main import app
from conftest import load_db, panel_client, student_record

DAY = "2026-11-20"


def complete(client, awards=(), attendance=(), class_id=1, class_ids=None, day=DAY):
    body = {"class_id": class_id, "date": day,
            "awards": [{"student_id": s, "stars": n} for s, n in awards],
            "attendance": [{"student_id": s, "status": st} for s, st in attendance]}
    if class_ids:
        body["class_ids"] = class_ids
    return client.post("/api/lessons/complete", json=body)


def lesson(index=0):
    return load_db()["lessons"][index]


def add_student(client, class_id, name):
    return client.post("/api/students", json={"class_id": class_id, "name": name}).json()["student"]["id"]


# ── Урок ─────────────────────────────────────────────────────────────────────

def test_lesson_without_stars_is_recorded(teacher):
    r = complete(teacher, attendance=[(101, "absent")])
    assert r.status_code == 200, r.text
    rec = lesson()
    assert rec["class_id"] == 1 and rec["total_stars"] == 0 and rec["awards"] == {}
    assert rec["attendance"] == {"101": "absent"}
    assert complete(teacher).status_code == 200, "и совсем без отметок — урок проведён"
    assert len(load_db()["lessons"]) == 2


def test_absent_and_excused_get_no_stars_late_does(teacher):
    for status in ("absent", "excused"):
        r = complete(teacher, awards=[(101, 3)], attendance=[(101, status)])
        assert r.status_code == 400 and "звёзды поставить нельзя" in r.json()["detail"], status
        assert "Иванов Артём" in r.json()["detail"]
    assert load_db()["lessons"] == [] and student_record(101)["total_stars"] == 34, "урок не прошёл целиком"
    r = complete(teacher, awards=[(101, 3), (102, 2)], attendance=[(101, "late"), (102, "absent")])
    assert r.status_code == 400, "звёзды отсутствующему 102 — весь урок отклонён"
    r = complete(teacher, awards=[(101, 3)], attendance=[(101, "late"), (102, "absent")])
    assert r.status_code == 200, r.text
    assert lesson()["attendance"] == {"101": "late", "102": "absent"} and lesson()["awards"] == {"101": 3}


def test_marks_only_for_students_of_the_lesson(teacher, school_teacher):
    other = add_student(teacher, 2, "Сидоров Пётр")          # 5-Б, а урок у 5-А
    r = complete(teacher, attendance=[(other, "absent")])
    assert r.status_code == 400 and "учится не в классе" in r.json()["detail"]
    r = complete(teacher, attendance=[(school_teacher.other["student"], "late")])
    assert r.status_code == 400, "ученик чужой школы"
    assert complete(teacher, attendance=[(99999, "late")]).status_code == 400
    r = complete(teacher, attendance=[(101, "late"), (101, "absent")])
    assert r.status_code == 400 and "дважды" in r.json()["detail"]
    r = teacher.post("/api/lessons/complete", json={"class_id": 1, "date": DAY,
                                                     "attendance": [{"student_id": 101, "status": "ill"}]})
    assert r.status_code == 422


def test_joint_lesson_keeps_marks_per_class(teacher):
    other = add_student(teacher, 2, "Сидоров Пётр")
    r = complete(teacher, awards=[(102, 2)], attendance=[(101, "absent"), (other, "late")], class_ids=[2])
    assert r.status_code == 200, r.text
    records = {l["class_id"]: l for l in load_db()["lessons"]}
    assert records[1]["attendance"] == {"101": "absent"}
    assert records[2]["attendance"] == {str(other): "late"}
    assert records[1]["group"] == records[2]["group"]


# ── Правка после урока ───────────────────────────────────────────────────────

def test_edit_mark_after_lesson(teacher):
    complete(teacher, awards=[(102, 4)])
    lid = lesson()["id"]
    url = f"/api/lessons/{lid}/attendance"
    r = teacher.put(url, json={"student_id": 101, "status": "excused"})
    assert r.status_code == 200 and r.json()["attendance"] == {"101": "excused"}
    assert teacher.put(url, json={"student_id": 101, "status": "excused"}).json().get("unchanged") is True
    assert teacher.put(url, json={"student_id": 101, "status": None}).json()["attendance"] == {}
    assert lesson()["attendance"] == {}

    r = teacher.put(url, json={"student_id": 102, "status": "absent"})
    assert r.status_code == 400 and "Сначала отмените звёзды" in r.json()["detail"]
    assert teacher.put(url, json={"student_id": 102, "status": "late"}).status_code == 200, "опоздал — можно"
    assert teacher.post(f"/api/lessons/{lid}/undo", json={"student_id": 102}).status_code == 200
    assert teacher.put(url, json={"student_id": 102, "status": "absent"}).status_code == 200, "звёзды отменены"

    other = add_student(teacher, 2, "Сидоров Пётр")
    r = teacher.put(url, json={"student_id": other, "status": "absent"})
    assert r.status_code == 400 and "не из класса" in r.json()["detail"]
    assert teacher.put("/api/lessons/99999/attendance", json={"student_id": 101, "status": "late"}).status_code == 404


def test_edit_mark_rights(teacher):
    second = teacher.post("/api/schools", json={"name": "Школа на Чиланзаре"}).json()["school"]["id"]
    cls = teacher.post("/api/classes", json={"school_id": second, "name": "9-А"}).json()["class"]["id"]
    kid = add_student(teacher, cls, "Каримов Азиз")
    third = teacher.post("/api/schools", json={"name": "Третья школа"}).json()["school"]["id"]
    far = teacher.post("/api/classes", json={"school_id": third, "name": "1-А"}).json()["class"]["id"]
    far_kid = add_student(teacher, far, "Чужой Ученик")
    complete(teacher, class_id=cls)
    here = lesson()["id"]
    complete(teacher, class_id=far)
    away = lesson()["id"]
    teacher.post("/api/users", json={"login": "alisher.r", "name": "Алишер Р.", "password": "alisher-2026",
                                     "posts": {"1": ["teacher"], str(second): ["director"]}})
    person = panel_client("alisher.r", "alisher-2026")
    assert person.put(f"/api/lessons/{away}/attendance", json={"student_id": far_kid, "status": "late"}).status_code == 404
    assert person.put(f"/api/lessons/{here}/attendance", json={"student_id": kid, "status": "late"}).status_code == 403, \
        "директор без уроков отметки не правит"


# ── Школа без системы наград ─────────────────────────────────────────────────

def test_school_without_rewards_marks_attendance_only(teacher):
    assert teacher.put("/api/schools/1/rewards", json={"rewards": False}).status_code == 200
    r = complete(teacher, awards=[(101, 2)])
    assert r.status_code == 400 and "посещаемост" in r.json()["detail"]
    r = complete(teacher, attendance=[(101, "absent")])
    assert r.status_code == 200, r.text
    lid = lesson()["id"]
    assert teacher.put(f"/api/lessons/{lid}/attendance", json={"student_id": 102, "status": "late"}).status_code == 200
    assert lesson()["attendance"] == {"101": "absent", "102": "late"}
    assert teacher.post(f"/api/lessons/{lid}/undo", json={}).status_code == 400, "звёзд здесь нет — и отмены"
    assert teacher.post("/api/students/deduct", json={"student_id": 101, "amount": 1}).status_code == 400
    assert student_record(101)["total_stars"] == 34


# ── Миграция и счёт ──────────────────────────────────────────────────────────

def test_old_lessons_get_empty_attendance():
    data = json.loads(json.dumps(db.DEFAULT_DB))
    data["version"] = 13
    data["lessons"] = [{"id": 1, "class_id": 1, "date": DAY, "total_stars": 0, "awards": {}, "undone": {}}]
    config.DB_FILE.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    migrated = db.load_db()
    assert migrated["lessons"][0]["attendance"] == {} and migrated["version"] == 16


def test_attendance_counts(teacher):
    complete(teacher, day="2026-11-02", attendance=[(101, "absent")])
    complete(teacher, day="2026-11-09", attendance=[(101, "late"), (102, "excused")])
    complete(teacher, day="2026-11-16", awards=[(101, 2)])
    complete(teacher, day="2026-11-23", attendance=[(101, "absent")])
    database = load_db()
    artem = db.find_student(database, 101)
    got = stats.attendance_of(database, artem)
    assert got == {"lessons": 4, "absent": 2, "late": 1, "excused": 0, "missed": 2, "rate": 50}, "опоздал — был"
    within = stats.attendance_of(database, artem, date(2026, 11, 9), date(2026, 11, 16))
    assert within["lessons"] == 2 and within["absent"] == 0 and within["rate"] == 100, "границы периода включительно"
    assert stats.attendance_of(database, artem, date(2026, 12, 1))["rate"] is None, "уроков нет — нет и процента"

    cls = stats.class_attendance(database, 1)
    assert (cls["lessons"], cls["missed"], cls["rate"]) == (4, 3, 62), "2 ученика × 4 урока = 8, был 5"
    empty = teacher.post("/api/classes", json={"school_id": 1, "name": "11-Я"}).json()["class"]["id"]
    assert stats.class_attendance(load_db(), empty)["rate"] is None, "пустой класс"
    teacher.delete("/api/students/102")
    assert stats.class_attendance(load_db(), 1)["missed"] == 2, "удалённого ученика не считаем"


def test_school_stats_and_panel_card_show_attendance(teacher, student_headers):
    complete(teacher, day=stats.today().isoformat(), attendance=[(101, "absent")])
    data = teacher.get("/api/stats?school_id=1").json()
    row = next(c for c in data["classes"] if c["id"] == 1)
    assert (row["attendance"], row["missed"]) == (50, 1)
    assert data["totals"]["attendance"] == 50
    kid = next(s for s in data["students"] if s["id"] == 101)
    assert (kid["attendance"], kid["missed"]) == (0, 1)
    card = teacher.get("/api/stats/student/101").json()["attendance"]
    assert card["month"]["absent"] == 1 and card["all"]["rate"] == 0
    me = TestClient(app).get("/api/me", headers=student_headers(101)).json()
    assert "attendance" not in json.dumps(me), "ученику посещаемость не отдаём"


def test_excel_export_has_attendance_columns(teacher):
    complete(teacher, attendance=[(101, "absent")])
    complete(teacher, day="2026-11-21", attendance=[(101, "excused"), (102, "late")])
    r = teacher.get("/api/excel/export?school_id=1")
    rows = list(load_workbook(io.BytesIO(r.content))["Журнал"].iter_rows(values_only=True))
    assert rows[0][4:7] == ("Уроков", "Пропусков", "Посещаемость, %") and rows[0] == excel.EXPORT_HEADERS
    by_name = {row[2]: row for row in rows[1:]}
    assert by_name["Иванов Артём"][4:7] == (2, 2, 0)
    assert by_name["Петрова София"][4:7] == (2, 0, 100)

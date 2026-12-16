"""Оценки в журнале (решение владельца 15.12.2026): пятибалльная шкала 1–5, одна оценка ученику за урок,
отдельно от звёзд, во всех школах (и без системы наград). Видят только сотрудники: в кабинет ученика не попадают."""
import io

from fastapi.testclient import TestClient
from openpyxl import load_workbook

from backend import db, excel, stats
from backend.main import app
from conftest import load_db, panel_client, student_record

DAY = "2026-11-20"


def complete(client, awards=(), attendance=(), grades=(), class_id=1, class_ids=None, day=DAY):
    body = {"class_id": class_id, "date": day,
            "awards": [{"student_id": s, "stars": n} for s, n in awards],
            "attendance": [{"student_id": s, "status": st} for s, st in attendance],
            "grades": [{"student_id": s, "grade": g} for s, g in grades]}
    if class_ids:
        body["class_ids"] = class_ids
    return client.post("/api/lessons/complete", json=body)


def lesson(index=0):
    return load_db()["lessons"][index]


def add_student(client, class_id, name):
    return client.post("/api/students", json={"class_id": class_id, "name": name}).json()["student"]["id"]


# ── Урок ─────────────────────────────────────────────────────────────────────

def test_grades_saved_with_lesson_apart_from_stars(teacher):
    r = complete(teacher, awards=[(101, 3)], grades=[(101, 5), (102, 2)])
    assert r.status_code == 200, r.text
    rec = lesson()
    assert rec["grades"] == {"101": 5, "102": 2}
    assert rec["awards"] == {"101": 3} and rec["total_stars"] == 3, "оценки звёзд не дают"
    assert not [h for h in student_record(102)["history"] if h.get("date") == DAY], "двойке звёзды не списываются"
    assert complete(teacher).status_code == 200 and lesson()["grades"] == {}, "урок без оценок — пустой словарь"


def test_grade_scale_one_to_five(teacher):
    for bad in (0, 6, -1):
        assert complete(teacher, grades=[(101, bad)]).status_code == 422, bad
    assert complete(teacher, grades=[(101, 1)]).status_code == 200, "единица — тоже оценка"
    r = complete(teacher, grades=[(101, 4), (101, 5)])
    assert r.status_code == 400 and "две оценки" in r.json()["detail"]


def test_no_grade_for_absent(teacher):
    for status in ("absent", "excused"):
        r = complete(teacher, attendance=[(101, status)], grades=[(101, 4)])
        assert r.status_code == 400 and "оценку поставить нельзя" in r.json()["detail"], status
    assert load_db()["lessons"] == [], "урок не прошёл целиком"
    r = complete(teacher, attendance=[(101, "late")], grades=[(101, 4)])
    assert r.status_code == 200, "опоздавшему — можно"


def test_grades_only_for_students_of_the_lesson(teacher, school_teacher):
    other = add_student(teacher, 2, "Сидоров Пётр")
    r = complete(teacher, grades=[(other, 5)])
    assert r.status_code == 400 and "учится не в классе" in r.json()["detail"]
    assert complete(teacher, grades=[(school_teacher.other["student"], 5)]).status_code == 400
    assert complete(teacher, grades=[(99999, 5)]).status_code == 400


def test_joint_lesson_keeps_grades_per_class(teacher):
    other = add_student(teacher, 2, "Сидоров Пётр")
    r = complete(teacher, grades=[(101, 5), (other, 3)], class_ids=[2])
    assert r.status_code == 200, r.text
    records = {l["class_id"]: l for l in load_db()["lessons"]}
    assert records[1]["grades"] == {"101": 5}
    assert records[2]["grades"] == {str(other): 3}


def test_school_without_rewards_gets_grades(teacher):
    assert teacher.put("/api/schools/1/rewards", json={"rewards": False}).status_code == 200
    r = complete(teacher, attendance=[(102, "absent")], grades=[(101, 4)])
    assert r.status_code == 200, r.text
    assert lesson()["grades"] == {"101": 4}
    lid = lesson()["id"]
    assert teacher.put(f"/api/lessons/{lid}/grades", json={"student_id": 101, "grade": 5}).status_code == 200


# ── Правка после урока ───────────────────────────────────────────────────────

def test_edit_grade_after_lesson(teacher):
    complete(teacher, grades=[(101, 3)])
    lid = lesson()["id"]
    url = f"/api/lessons/{lid}/grades"
    r = teacher.put(url, json={"student_id": 101, "grade": 4})
    assert r.status_code == 200 and r.json()["grades"] == {"101": 4}
    assert teacher.put(url, json={"student_id": 101, "grade": 4}).json().get("unchanged") is True
    assert teacher.put(url, json={"student_id": 102, "grade": 5}).json()["grades"] == {"101": 4, "102": 5}
    assert teacher.put(url, json={"student_id": 101, "grade": None}).json()["grades"] == {"102": 5}
    assert teacher.put(url, json={"student_id": 101, "grade": 7}).status_code == 422

    other = add_student(teacher, 2, "Сидоров Пётр")
    r = teacher.put(url, json={"student_id": other, "grade": 5})
    assert r.status_code == 400 and "не из класса" in r.json()["detail"]
    assert teacher.put("/api/lessons/99999/grades", json={"student_id": 101, "grade": 5}).status_code == 404


def test_grade_and_absence_exclude_each_other_after_lesson(teacher):
    complete(teacher, attendance=[(101, "absent")], grades=[(102, 4)])
    lid = lesson()["id"]
    r = teacher.put(f"/api/lessons/{lid}/grades", json={"student_id": 101, "grade": 5})
    assert r.status_code == 400 and "оценку поставить нельзя" in r.json()["detail"]
    r = teacher.put(f"/api/lessons/{lid}/attendance", json={"student_id": 102, "status": "absent"})
    assert r.status_code == 400 and "уберите оценку" in r.json()["detail"]
    assert teacher.put(f"/api/lessons/{lid}/attendance", json={"student_id": 102, "status": "late"}).status_code == 200
    assert teacher.put(f"/api/lessons/{lid}/grades", json={"student_id": 102, "grade": None}).status_code == 200
    assert teacher.put(f"/api/lessons/{lid}/attendance", json={"student_id": 102, "status": "absent"}).status_code == 200


def test_edit_grade_rights(teacher):
    second = teacher.post("/api/schools", json={"name": "Школа на Чиланзаре"}).json()["school"]["id"]
    cls = teacher.post("/api/classes", json={"school_id": second, "name": "9-А"}).json()["class"]["id"]
    kid = add_student(teacher, cls, "Каримов Азиз")
    complete(teacher, class_id=cls)
    here = lesson()["id"]
    teacher.post("/api/users", json={"login": "alisher.r", "name": "Алишер Р.", "password": "alisher-2026",
                                     "posts": {"1": ["teacher"], str(second): ["director"]}})
    person = panel_client("alisher.r", "alisher-2026")
    r = person.put(f"/api/lessons/{here}/grades", json={"student_id": kid, "grade": 5})
    assert r.status_code == 403, "директор без уроков оценки не ставит"


# ── Кто видит ────────────────────────────────────────────────────────────────

def test_student_does_not_see_grades(teacher, student_headers):
    complete(teacher, grades=[(101, 2)])
    kid = TestClient(app)
    headers = student_headers()
    for path in ("/api/me", "/api/me/poll"):
        r = kid.get(path, headers=headers)
        assert r.status_code == 200, (path, r.status_code)
        assert '"grade' not in r.text, f"{path} отдаёт оценки ученику"
    assert '"grades"' in teacher.get("/api/state").text, "сотрудникам — видны"


# ── Средняя оценка: статистика и выгрузка ────────────────────────────────────

def test_average_grade_in_stats_and_export(teacher):
    complete(teacher, grades=[(101, 5), (102, 4)])
    complete(teacher, grades=[(101, 4)], day="2026-11-21")
    database = db.load_db()
    assert stats.grades_of(database, db.find_student(database, 101)) == {"count": 2, "avg": 4.5}
    assert stats.class_grades(database, 1) == {"count": 3, "avg": 4.3}
    data = stats.school_stats(database, 1, None)
    row = next(c for c in data["classes"] if c["id"] == 1)
    assert row["grade_avg"] == 4.3 and data["totals"]["grade_avg"] == 4.3
    assert next(s for s in data["students"] if s["id"] == 101)["grade_avg"] == 4.5
    assert next(s for s in data["students"] if s["id"] == 103)["grade_avg"] is None, "без оценок — пусто"

    book = load_workbook(io.BytesIO(teacher.get("/api/excel/export?school_id=1").content))
    rows = list(book.active.iter_rows(values_only=True))
    assert rows[0] == excel.EXPORT_HEADERS
    head = list(rows[0])
    artem = next(r for r in rows if r[2] == "Иванов Артём")
    assert artem[head.index("Оценок")] == 2 and artem[head.index("Средняя оценка")] == 4.5

"""Учителя урока в расписании: по умолчанию — все учителя школы (обычно один, двое ведут вместе),
администратор — только вручную. Урок вдвоём — занятие на каждого учителя."""
from datetime import date

from backend import db, stats
from backend.checkin import domain
from conftest import load_db

TEACHER = 2          # «Учитель» — учитель школы 1 в тестовых данных


def cell(client, weekday=1, lesson=1, **kw):
    body = {"school_id": 1, "weekday": weekday, "lesson": lesson, "class_id": 1}
    body.update(kw)
    return client.put("/api/schedule/cell", json=body)


def second_teacher(client, login="petrova", name="Петрова", school_id=1):
    return client.post("/api/users", json={"login": login, "name": name,
                                           "posts": {str(school_id): ["teacher"]}}).json()["user"]["id"]


def lesson_users(weekday=1, lesson=1, class_id=1):
    return sorted(e["user_id"] for e in load_db()["schedule"]
                  if e["weekday"] == weekday and e.get("lesson") == lesson and e["class_id"] == class_id)


def test_default_is_the_school_teacher_not_admin(teacher):
    r = cell(teacher)
    assert r.status_code == 200, r.text
    assert lesson_users() == [TEACHER], "администратор ставит урок — учитель урока учитель школы"
    r = cell(teacher, weekday=2, user_ids=[1])
    assert r.status_code == 400 and "Администратор уроков не ведёт" in r.json()["detail"]


def test_lesson_on_admin_is_replaced_by_teacher(teacher):
    """Урок, записанный на администратора по старому умолчанию: первая же правка клетки его снимает."""
    def _on_admin(database):
        database["schedule"].append({"id": 900, "class_id": 1, "weekday": 3, "start": "08:00", "end": "08:45",
                                     "room": "", "user_id": 1, "created_at": "2026-11-01", "lesson": 1,
                                     "valid_from": None, "valid_to": None, "tag": None})
    db.transaction(_on_admin)
    assert cell(teacher, weekday=3, class_ids=[1, 2]).status_code == 200
    assert set(lesson_users(weekday=3, class_id=1) + lesson_users(weekday=3, class_id=2)) == {None}, \
        "администратор снят; учителя — в следующей правке"
    assert cell(teacher, weekday=3, class_ids=[1, 2], user_ids=[TEACHER]).status_code == 200
    assert lesson_users(weekday=3, class_id=1) == [TEACHER]


def test_two_teachers_of_school_both_by_default(teacher):
    petrova = second_teacher(teacher)
    other = second_teacher(teacher, "chuzhoi", "Чужой", school_id=teacher.post("/api/schools", json={"name": "Другая"})
                           .json()["school"]["id"])
    cell(teacher, class_ids=[1, 2])
    database = load_db()
    pairs = sorted((e["class_id"], e["user_id"]) for e in database["schedule"])
    assert pairs == sorted([(1, TEACHER), (1, petrova), (2, TEACHER), (2, petrova)]), "классы × учителя"
    assert other not in {e["user_id"] for e in database["schedule"]}, "учитель другой школы не подставляется"
    assert len({e["room"] for e in database["schedule"]}) == 1


def test_remove_and_change_teacher_keep_ids(teacher):
    petrova = second_teacher(teacher)
    cell(teacher)
    ids = {e["user_id"]: e["id"] for e in load_db()["schedule"]}
    r = cell(teacher, user_ids=[petrova])
    assert r.status_code == 200 and lesson_users() == [petrova]
    assert [e["id"] for e in load_db()["schedule"]] == [ids[petrova]], "у оставшегося учителя занятие прежнее"
    third = second_teacher(teacher, "ivanov", "Иванов")
    cell(teacher, user_ids=[third])
    assert [e["id"] for e in load_db()["schedule"]] == [ids[petrova]], "сменили единственного — занятие на месте"
    assert lesson_users() == [third]
    assert cell(teacher, user_ids=[third]).json().get("unchanged") is True
    assert cell(teacher, user_ids=[]).json()["entry"]["user_id"] is None, "пустой список — без учителя"


def test_new_class_keeps_cell_teachers(teacher):
    petrova = second_teacher(teacher)
    cell(teacher, user_ids=[petrova])
    cell(teacher, class_id=2)
    assert lesson_users(class_id=2) == [petrova], "класс вместо прежнего — учителя ячейки остаются"


def test_each_teacher_gets_own_lesson_and_hour(teacher):
    petrova = second_teacher(teacher)
    cell(teacher, class_ids=[1, 2])
    database = load_db()
    for user in database["users"]:
        user["checkin_tracked"] = True
    for entry in database["schedule"]:
        entry["created_at"] = "2026-11-01"
    monday = date(2026, 11, 2)
    lessons = domain.expected_lessons(database, monday, monday, [])
    assert sorted(l["user_id"] for l in lessons) == sorted([TEACHER, petrova]), "у каждого учителя свой урок"
    assert all(l["class_name"] == "5-А, 5-Б" for l in lessons), "объединённые классы — один урок учителя"
    # Для класса это один урок
    assert stats.planned_lessons(database, [1], monday, monday) == 1


def test_student_sees_one_row_with_both_teachers(teacher):
    second_teacher(teacher)
    cell(teacher)
    rows = stats.class_schedule(load_db(), 1)
    assert len(rows) == 1 and rows[0]["teacher"] == "Петрова, Учитель"


def test_form_lesson_for_both_and_time_moves_together(teacher):
    petrova = second_teacher(teacher)
    r = teacher.post("/api/schedule", json={"class_id": 1, "weekdays": [3], "start": "14:00", "end": "14:30"})
    created = r.json()["created"]
    assert sorted(e["user_id"] for e in created) == sorted([TEACHER, petrova])
    moved = teacher.patch(f"/api/schedule/{created[0]['id']}", json={"start": "15:00", "end": "15:30", "room": "7"})
    assert moved.status_code == 200, moved.text
    assert {(e["start"], e["room"]) for e in load_db()["schedule"]} == {("15:00", "7")}, "урок вдвоём переезжает целиком"
    same = teacher.patch(f"/api/schedule/{created[0]['id']}", json={"user_id": created[1]["user_id"]})
    assert same.status_code == 400, "второго занятия того же учителя на том же уроке не бывает"


def test_form_lesson_teachers_set_in_window(teacher):
    petrova = second_teacher(teacher)
    created = teacher.post("/api/schedule", json={"class_id": 1, "weekdays": [4], "start": "14:00", "end": "14:30",
                                                  "user_ids": [TEACHER]}).json()["created"]
    first = created[0]["id"]
    r = teacher.patch(f"/api/schedule/{first}", json={"user_ids": [TEACHER, petrova]})
    assert r.status_code == 200, r.text
    ids = {e["user_id"]: e["id"] for e in load_db()["schedule"]}
    assert sorted(ids) == sorted([TEACHER, petrova])
    teacher.patch(f"/api/schedule/{first}", json={"user_ids": [petrova]})
    schedule = load_db()["schedule"]
    assert [(e["id"], e["user_id"]) for e in schedule] == [(ids[petrova], petrova)], "занятие снятого учителя ушло"
    assert "учитель Учитель, Петрова → Петрова" in teacher.get("/api/state").json()["schedule_log"][0]["text"]


def test_deleted_or_released_teacher_leaves_lesson_to_the_other(teacher):
    petrova = second_teacher(teacher)
    ivanov = second_teacher(teacher, "ivanov", "Иванов")
    cell(teacher)
    teacher.delete(f"/api/users/{petrova}")
    assert lesson_users() == sorted([TEACHER, ivanov]), "занятие удалённого учителя уходит — урок у остальных"
    teacher.patch(f"/api/users/{ivanov}", json={"posts": {"1": ["director"]}})
    assert lesson_users() == [TEACHER], "перестал быть учителем — урок у оставшегося"
    teacher.patch(f"/api/users/{TEACHER}", json={"posts": {"1": ["director"]}})
    assert lesson_users() == [None], "последний учитель снят — урок без учителя"


def test_class_lessons_groups_only_different_teachers():
    base = {"class_id": 1, "weekday": 1, "start": "08:00", "end": "08:45", "valid_from": None, "valid_to": None}
    groups = db.class_lessons([dict(base, id=1, user_id=5), dict(base, id=2, user_id=6),
                               dict(base, id=3, user_id=5), dict(base, id=4, user_id=None)])
    assert [[e["id"] for e in g] for g in groups] == [[1, 2], [3], [4]]

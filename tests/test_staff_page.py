"""Страница сотрудника (#users/<id>): заметка администратора, история правок, работа за месяц."""
from datetime import date

from backend import db
from backend.checkin import clock, service, store
from conftest import TEACHER_LOGIN, TEACHER_PASSWORD, panel_client

MON = date(2026, 11, 23)
LAT, LON = 41.311, 69.279


def history(user_id=2):
    with store.tx() as conn:
        rows = store.rows(conn.execute("SELECT * FROM audit_log WHERE entity = 'user' AND entity_id = ? ORDER BY id",
                                       (user_id,)))
    return [(r["action"], store.loads(r["before"]), store.loads(r["after"])) for r in rows]


def test_note_is_only_for_admin(teacher):
    r = teacher.patch("/api/users/2", json={"note": "  Ведёт робототехнику, по вторникам — Бек  "})
    assert r.status_code == 200 and r.json()["user"]["note"] == "Ведёт робототехнику, по вторникам — Бек"
    me = panel_client(TEACHER_LOGIN, TEACHER_PASSWORD)
    state = me.get("/api/state").json()
    assert "note" not in state["me"], "сам сотрудник заметку не видит"
    assert all("note" not in person for person in state.get("staff", []))
    assert teacher.patch("/api/users/2", json={"note": "x" * 2001}).status_code == 422


def test_history_of_changes(teacher):
    """В историю — имя, телефон, заметка, должности (и из карточки школы), новый пароль (без пароля), фото."""
    teacher.patch("/api/users/2", json={"name": "Иванова А.", "phone": "+998 90 123-45-67", "note": "Заметка"})
    teacher.post("/api/users/2/password", json={})
    teacher.put("/api/schools/1/staff/2", json={"posts": ["teacher", "director"]})
    teacher.delete("/api/users/2/photo")
    rows = history()
    assert [action for action, _, _ in rows] == ["update", "password", "update", "photo"]
    assert set(rows[0][2]) == {"name", "phone", "note"}, "только изменившиеся поля"
    assert rows[1][1] is None and rows[1][2] is None, "пароль в историю не пишется"
    assert set(rows[2][2]) == {"posts"} and "director" in rows[2][2]["posts"]["1"]
    password = teacher.get("/api/state").json()["users"][1]["password_shown"]
    with store.tx() as conn:
        text = " ".join(str(r[0]) + str(r[1]) for r in conn.execute("SELECT before, after FROM audit_log"))
    assert password not in text


def test_staff_page_month_checkins_and_history(teacher):
    def _apply(database):
        database["schools"][0].update(lat=LAT, lon=LON, radius_m=150)
        db.find_user(database, 2).update(checkin_tracked=True, tg_id=900, hourly_rate=90000)
        database["schedule"] = [{"id": 1, "class_id": 1, "weekday": 1, "start": "09:00", "end": "09:45", "room": "12",
                                 "user_id": 2, "created_at": "2026-01-01", "valid_from": None, "valid_to": None}]
    db.transaction(_apply)
    clock.freeze(clock.at(MON, "07:00"))
    service.tick()
    service.start_checkin(2, LAT, LON, clock.at(MON, "08:50"))
    service.finish_checkin(2, "video_note", False, "f-1", "u-1", clock.at(MON, "08:51"))
    clock.freeze(clock.at(MON, "12:00"))
    teacher.patch("/api/users/2", json={"note": "Заметка"})

    data = teacher.get("/api/checkin/staff/2?month=2026-11").json()
    assert data["summary"]["hours"] == 1 and data["summary"]["rate"] == 90000 and data["summary"]["amount"] == 90000
    assert data["weekly"]["hours"] == 1.0 and data["weekly"]["schools"][0]["hours"] == 1.0
    today = [l for l in data["lessons"] if l["date"] == MON.isoformat()]
    assert today and today[0]["status"] == "checked_in" and today[0]["checkin"]["video"] is True
    assert data["checkins"][0]["kind"] == "checkin" and data["checkins"][0]["date"] == MON.isoformat()
    assert data["history"][0]["action"] == "update" and data["history"][0]["after"] == {"note": "Заметка"}

    assert teacher.get("/api/checkin/staff/999").status_code == 404
    assert teacher.get("/api/checkin/staff/2?month=2026-13").status_code == 400
    plain = panel_client(TEACHER_LOGIN, TEACHER_PASSWORD)
    assert plain.get("/api/checkin/staff/2").status_code == 403, "страница сотрудника — только администратору"

"""Администраторы (схема 19): права как у суперадмина, но заводит, меняет и удаляет их только суперадмин.
Суперадмин — учётка из .env (owner: true); администраторы — role «superadmin», owner: false."""
import copy

import pytest

from backend import db
from conftest import ADMIN_LOGIN, load_db, panel_client

ADMIN_A = ("admin.anna", "Anna-pass-2026")
ADMIN_B = ("admin.boris", "Boris-pass-2026")
ONLY_OWNER = "Администратора меняет только суперадмин"


def make_admin(owner, login, password, name="Администратор"):
    r = owner.post("/api/users", json={"login": login, "name": name, "password": password, "admin": True})
    assert r.status_code == 200, r.text
    return r.json()["user"]


@pytest.fixture
def owner_id():
    return next(u["id"] for u in db.load_db()["users"] if u["login"] == ADMIN_LOGIN)


@pytest.fixture
def admins(teacher):
    a = make_admin(teacher, *ADMIN_A, name="Анна")
    b = make_admin(teacher, *ADMIN_B, name="Борис")
    return a, b, panel_client(*ADMIN_A)


def test_bootstrap_superadmin_is_owner(owner_id):
    owner = next(u for u in load_db()["users"] if u["id"] == owner_id)
    assert owner["role"] == "superadmin" and owner["owner"] is True
    assert db.is_owner(owner)


def test_owner_creates_admin(teacher):
    user = make_admin(teacher, *ADMIN_A)
    assert user["role"] == "superadmin" and user["owner"] is False
    assert user["posts"] == {}
    # Пароль виден суперадмину, пока администратор его не сменит — как у сотрудников
    assert user["password_shown"] == ADMIN_A[1]
    state = panel_client(*ADMIN_A).get("/api/state").json()
    assert state["me"]["role"] == "superadmin" and state["me"]["owner"] is False


def test_admin_password_at_least_8(teacher):
    r = teacher.post("/api/users", json={"login": "short.admin", "name": "А", "password": "abc12", "admin": True})
    assert r.status_code == 400


def test_admin_has_full_rights(teacher, admins):
    _, _, admin = admins
    assert admin.post("/api/schools", json={"name": "Школа администратора"}).status_code == 200
    r = admin.post("/api/users", json={"login": "new.teacher", "name": "Учитель Новый",
                                       "posts": {"1": ["teacher"]}, "password": "Teacher-2026"})
    assert r.status_code == 200, r.text
    teacher_id = r.json()["user"]["id"]
    assert admin.post(f"/api/users/{teacher_id}/password", json={}).status_code == 200
    assert admin.patch(f"/api/users/{teacher_id}", json={"name": "Учитель Другой"}).status_code == 200
    assert admin.put("/api/settings/telegram-login", json={"enabled": False}).status_code == 200
    assert admin.get("/api/checkin/settings").status_code == 200
    assert admin.get(f"/api/users/{teacher_id}/qr.png").status_code == 200
    assert admin.delete(f"/api/users/{teacher_id}").status_code == 200


def test_admin_cannot_create_admin(admins):
    _, _, admin = admins
    r = admin.post("/api/users", json={"login": "third.admin", "name": "Третий", "password": "Third-2026",
                                       "admin": True})
    assert r.status_code == 403
    assert "только суперадмин" in r.json()["detail"]
    assert not any(u["login"] == "third.admin" for u in load_db()["users"])


@pytest.mark.parametrize("who", ["owner", "other_admin"])
def test_admin_cannot_change_owner_or_other_admin(admins, owner_id, who):
    _, b, admin = admins
    target = owner_id if who == "owner" else b["id"]
    before = copy.deepcopy(next(u for u in load_db()["users"] if u["id"] == target))
    calls = [
        admin.patch(f"/api/users/{target}", json={"name": "Захват", "phone": "+998901112233"}),
        admin.post(f"/api/users/{target}/password", json={"password": "Hacked-2026"}),
        admin.post(f"/api/users/{target}/code"),
        admin.delete(f"/api/users/{target}/telegram"),
        admin.delete(f"/api/users/{target}/photo"),
    ]
    for r in calls:
        assert r.status_code == 403, r.text
        assert r.json()["detail"] == ONLY_OWNER
    assert admin.get(f"/api/users/{target}/qr.png").status_code == 403
    assert admin.get(f"/cards/staff/{target}").status_code == 403
    r = admin.delete(f"/api/users/{target}")
    assert r.status_code in (400, 403)
    after = next(u for u in load_db()["users"] if u["id"] == target)
    assert after == before


def test_admin_can_print_own_card(admins):
    a, _, admin = admins
    assert admin.get(f"/api/users/{a['id']}/qr.png").status_code == 200
    assert admin.get(f"/cards/staff/{a['id']}").status_code == 200


def test_admin_does_not_see_admin_secrets(admins, owner_id, school_teacher):
    a, b, admin = admins
    users = {u["id"]: u for u in admin.get("/api/state").json()["users"]}
    for target in (owner_id, b["id"]):
        for field in db.ADMIN_ONLY_USER_FIELDS:
            assert field not in users[target], (target, field)
    # Себя и сотрудников — как раньше: пароль до смены и код для бота
    assert users[a["id"]]["bot_code"] and users[a["id"]]["password_shown"] == ADMIN_A[1]
    staff = next(u for u in users.values() if u["role"] == "teacher")
    assert staff["bot_code"]


def test_owner_sees_and_manages_admins(teacher, admins):
    a, _, admin = admins
    users = {u["id"]: u for u in teacher.get("/api/state").json()["users"]}
    assert users[a["id"]]["password_shown"] == ADMIN_A[1] and users[a["id"]]["bot_code"]
    assert teacher.get(f"/api/users/{a['id']}/qr.png").status_code == 200
    assert teacher.patch(f"/api/users/{a['id']}", json={"name": "Анна Петровна"}).status_code == 200
    # Новый пароль — все входы администратора завершаются
    r = teacher.post(f"/api/users/{a['id']}/password", json={"password": "Anna-new-2026"})
    assert r.status_code == 200
    assert admin.get("/api/state").status_code == 401
    assert panel_client(ADMIN_A[0], "Anna-new-2026").get("/api/state").status_code == 200
    assert teacher.delete(f"/api/users/{a['id']}").status_code == 200
    assert not any(u["id"] == a["id"] for u in load_db()["users"])


def test_admin_changing_own_password_hides_it(admins, teacher):
    a, _, admin = admins
    r = admin.post("/api/auth/teacher/password", json={"current": ADMIN_A[1], "new": "Anna-own-2026"})
    assert r.status_code == 200, r.text
    users = {u["id"]: u for u in teacher.get("/api/state").json()["users"]}
    assert users[a["id"]]["password_shown"] is None


def test_owner_cannot_be_deleted(teacher, owner_id):
    assert teacher.delete(f"/api/users/{owner_id}").status_code == 400


def test_staff_role_cannot_become_admin(teacher, school_teacher):
    staff = next(u for u in load_db()["users"] if u["role"] == "teacher")
    r = teacher.patch(f"/api/users/{staff['id']}", json={"role": "superadmin"})
    assert r.status_code == 422
    assert next(u for u in load_db()["users"] if u["id"] == staff["id"])["role"] == "teacher"


def test_migration_marks_only_old_superadmin_as_owner():
    data = copy.deepcopy(db.load_db())
    owner = next(u for u in data["users"] if u["role"] == "superadmin")
    owner.pop("owner")
    data["users"].append({**copy.deepcopy(owner), "id": 900, "login": "made.admin", "owner": False,
                          "bot_code": "ZZZZ9999"})
    data["version"] = 18
    assert db.migrate(data) is True
    assert data["version"] == db.DB_VERSION == 19
    assert owner["owner"] is True
    assert next(u for u in data["users"] if u["id"] == 900)["owner"] is False
    assert db.migrate(data) is False

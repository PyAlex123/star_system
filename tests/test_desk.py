"""Рабочий стол учителя, этап 4: задачи от руководства центра и просьбы учителей.
ТЗ — MDs/08-teacher-desk.md §5."""
import asyncio
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

import pytest

from backend import db
from backend.checkin import clock, notify
from backend.desk import logic, store
from conftest import TEACHER_LOGIN, TEACHER_PASSWORD, load_db, panel_client

TZ = ZoneInfo("Asia/Tashkent")


def make_teacher(admin, login, name, school="1", password="uchitel-2026"):
    r = admin.post("/api/users", json={"login": login, "name": name, "password": password,
                                       "posts": {school: ["teacher"]}})
    assert r.status_code == 200, r.text
    return r.json()["user"]["id"], panel_client(login, password)


@pytest.fixture
def people(teacher):
    """Руководство центра (teacher — суперадмин), учитель А (вход teacher) и учитель Б."""
    a_id = next(u["id"] for u in load_db()["users"] if u["login"] == TEACHER_LOGIN)
    b_id, b = make_teacher(teacher, "petrova", "Петрова Анна")
    return {"admin": teacher, "a": panel_client(TEACHER_LOGIN, TEACHER_PASSWORD), "a_id": a_id, "b": b, "b_id": b_id}


def new_task(admin, assignees, **kw):
    r = admin.post("/api/desk/tasks", json={"title": "Проверить тетради", "assignee_ids": assignees, **kw})
    assert r.status_code == 200, r.text
    return r.json()["tasks"]


def bind(user_id, tg_id, lang="ru"):
    def _apply(database):
        user = db.find_user(database, user_id)
        user.update(tg_id=tg_id, lang=lang, tg_blocked_at=None)
    db.transaction(_apply)


def outbox():
    with store.read() as conn:
        return store.rows(conn.execute("SELECT * FROM outbox ORDER BY id"))


# ── Задачи ───────────────────────────────────────────────────────────────────

def test_task_for_two_teachers_makes_two_tasks(people):
    tasks = new_task(people["admin"], [people["a_id"], people["b_id"]], body="К пятнице")
    assert [t["assignee_id"] for t in tasks] == [people["a_id"], people["b_id"]]
    assert all(t["status"] == "open" and t["kind"] == "task" for t in tasks)
    mine = people["a"].get("/api/desk/tasks").json()
    assert [t["assignee_id"] for t in mine["tasks"]] == [people["a_id"]], "учитель видит только свои"
    assert mine["counts"] == {"all": 1, "overdue": 0, "today": 1, "later": 0}, "без срока — «сегодня»"
    assert len(people["admin"].get("/api/desk/tasks").json()["tasks"]) == 2, "руководство — все"
    assert people["a"].get("/api/desk/count").json()["count"] == 1


def test_teacher_cannot_set_tasks(people):
    r = people["a"].post("/api/desk/tasks", json={"title": "x", "assignee_ids": [people["b_id"]]})
    assert r.status_code == 403
    r = people["admin"].post("/api/desk/tasks", json={"title": "x", "assignee_ids": [1]})
    assert r.status_code == 400 and "не учитель" in r.json()["detail"], "руководству центра задачи не ставятся"
    r = people["admin"].post("/api/desk/tasks", json={"title": "x", "assignee_ids": [99999]})
    assert r.status_code == 400


def test_done_and_reopen(people):
    task = new_task(people["admin"], [people["a_id"]])[0]
    url = f"/api/desk/tasks/{task['id']}"
    assert people["b"].post(f"{url}/done", json={}).status_code == 404, "чужая задача — как несуществующая"
    r = people["a"].post(f"{url}/done", json={"comment": "Проверила все 24 тетради"})
    assert r.status_code == 200 and r.json()["task"]["status"] == "done"
    assert r.json()["task"]["closed_by_name"] == "Учитель"
    assert people["a"].post(f"{url}/done", json={}).status_code == 403, "уже выполнена"
    assert people["a"].post(f"{url}/reopen").status_code == 403, "вернуть может только руководство"
    detail = people["a"].get(url).json()
    assert [c["body"] for c in detail["comments"]] == ["Проверила все 24 тетради"]
    r = people["admin"].post(f"{url}/reopen")
    assert r.status_code == 200 and r.json()["task"]["status"] == "open" and r.json()["task"]["closed_at"] is None
    assert people["admin"].post(f"{url}/reopen").status_code == 400


def test_admin_edits_task(people):
    task = new_task(people["admin"], [people["a_id"]])[0]
    url = f"/api/desk/tasks/{task['id']}"
    r = people["admin"].patch(url, json={"title": "Проверить тетради 5-А", "assignee_id": people["b_id"],
                                         "due": "2026-11-30T15:00"})
    assert r.status_code == 200, r.text
    got = r.json()["task"]
    assert got["assignee_name"] == "Петрова Анна" and got["due"] == "2026-11-30T15:00"
    assert got["due_at"] == int(datetime(2026, 11, 30, 10, 0, tzinfo=timezone.utc).timestamp()), "срок — по Ташкенту"
    assert people["a"].get(url).status_code == 404 and people["b"].get(url).status_code == 200
    assert people["a"].patch(url, json={"title": "x"}).status_code == 403
    assert people["admin"].patch(url, json={"due": "30.11"}).status_code == 400
    assert people["admin"].patch(url, json={"due": None}).json()["task"]["due_at"] is None


# ── Просьбы ──────────────────────────────────────────────────────────────────

def test_request_flow(people):
    r = people["a"].post("/api/desk/requests", json={"title": "Нужны карточки для 5-Б", "class_id": 2})
    assert r.status_code == 200, r.text
    req = r.json()["task"]
    assert (req["kind"], req["status"], req["school_id"], req["class_name"]) == ("request", "new", 1, "5-Б")
    assert people["admin"].get("/api/desk/count").json()["count"] == 1, "руководству — новые просьбы"
    assert people["admin"].post("/api/desk/requests", json={"title": "x"}).status_code == 403
    url = f"/api/desk/tasks/{req['id']}"
    assert people["admin"].patch(url, json={"status": "in_work"}).json()["task"]["status"] == "in_work"
    assert people["admin"].get("/api/desk/count").json()["count"] == 0
    r = people["admin"].patch(url, json={"status": "declined"})
    assert r.status_code == 400 and "почему" in r.json()["detail"]
    r = people["admin"].patch(url, json={"status": "declined", "reply": "Карточки напечатает школа"})
    got = r.json()["task"]
    assert got["status"] == "declined" and got["closed_at"] and got["reply"] == "Карточки напечатает школа"
    mine = people["a"].get("/api/desk/tasks?kind=request&status=closed").json()["tasks"]
    assert [t["reply"] for t in mine] == ["Карточки напечатает школа"], "учитель видит ответ"
    assert people["b"].get("/api/desk/tasks?kind=request&status=closed").json()["tasks"] == [], "чужие просьбы не видно"
    assert people["admin"].patch(url, json={"status": "new"}).status_code == 400
    assert people["admin"].post(f"{url}/reopen").json()["task"]["status"] == "in_work"


def test_teacher_deletes_only_own_new_request(people):
    first = people["a"].post("/api/desk/requests", json={"title": "Проектор"}).json()["task"]["id"]
    second = people["a"].post("/api/desk/requests", json={"title": "Маркеры"}).json()["task"]["id"]
    assert people["b"].delete(f"/api/desk/tasks/{first}").status_code == 404
    assert people["a"].delete(f"/api/desk/tasks/{first}").status_code == 200
    people["admin"].patch(f"/api/desk/tasks/{second}", json={"status": "in_work"})
    assert people["a"].delete(f"/api/desk/tasks/{second}").status_code == 403, "в работе — уже не удалить"
    task = new_task(people["admin"], [people["a_id"]])[0]
    assert people["a"].delete(f"/api/desk/tasks/{task['id']}").status_code == 403
    assert people["admin"].delete(f"/api/desk/tasks/{task['id']}").status_code == 200


def test_school_admin_is_not_in_desk(teacher):
    teacher.post("/api/users", json={"login": "direktor", "name": "Директор", "password": "direktor-2026",
                                     "posts": {"1": ["director"]}})
    director = panel_client("direktor", "direktor-2026")
    for path in ("/api/desk/tasks", "/api/desk/count", "/api/desk/tasks/1"):
        assert director.get(path).status_code == 403, path
    assert director.post("/api/desk/requests", json={"title": "x"}).status_code == 403
    r = teacher.post("/api/desk/tasks", json={"title": "x", "assignee_ids": [db.find_user_by_login(load_db(), "direktor")["id"]]})
    assert r.status_code == 400, "администрации школы задачи не ставятся"


def test_comments(people):
    task = new_task(people["admin"], [people["a_id"]])[0]
    url = f"/api/desk/tasks/{task['id']}/comments"
    assert people["a"].post(url, json={"body": "Начала"}).status_code == 200
    r = people["admin"].post(url, json={"body": "Спасибо"})
    assert [c["author_name"] for c in r.json()["comments"]] == ["Учитель", "Администратор"]
    assert people["b"].post(url, json={"body": "Я тоже"}).status_code == 404
    assert people["a"].post(url, json={"body": "   "}).status_code == 400
    assert people["a"].post(url, json={"body": ""}).status_code == 422
    listed = people["admin"].get("/api/desk/tasks").json()["tasks"][0]
    assert listed["comments"] == 2


def test_links_are_checked(people, teacher):
    r = people["admin"].post("/api/desk/tasks", json={"title": "x", "assignee_ids": [people["a_id"]],
                                                      "class_id": 2, "student_id": 101})
    assert r.status_code == 400 and "не из выбранного класса" in r.json()["detail"]
    task = new_task(people["admin"], [people["a_id"]], student_id=101)[0]
    assert (task["school_id"], task["class_id"], task["student_name"]) == (1, 1, "Иванов Артём"), "по ученику — класс и школа"
    other = teacher.post("/api/schools", json={"name": "Чужая школа"}).json()["school"]["id"]
    r = people["a"].post("/api/desk/requests", json={"title": "x", "school_id": other})
    assert r.status_code == 404, "школа не видна учителю"


@pytest.mark.parametrize("path,body", [
    ("/api/desk/tasks", {"title": "x" * 141, "assignee_ids": [2]}),
    ("/api/desk/tasks", {"title": "x", "body": "x" * 2001, "assignee_ids": [2]}),
    ("/api/desk/tasks", {"title": "x", "assignee_ids": []}),
    ("/api/desk/requests", {"title": "x" * 141}),
])
def test_field_lengths(teacher, path, body):
    assert teacher.post(path, json=body).status_code == 422


# ── Каскады ──────────────────────────────────────────────────────────────────

def test_deleting_staff_drops_open_tasks_keeps_requests(people):
    open_task = new_task(people["admin"], [people["b_id"]])[0]
    done_task = new_task(people["admin"], [people["b_id"]])[0]
    people["b"].post(f"/api/desk/tasks/{done_task['id']}/done", json={})
    req = people["b"].post("/api/desk/requests", json={"title": "Проектор"}).json()["task"]
    assert people["admin"].delete(f"/api/users/{people['b_id']}").status_code == 200
    with store.read() as conn:
        ids = {row["id"]: dict(row) for row in conn.execute("SELECT * FROM tasks")}
    assert open_task["id"] not in ids, "открытая задача удалённого — убрана"
    assert done_task["id"] in ids and ids[req["id"]]["author_name"] == "Петрова Анна", "выполненная и просьба — с именем"


def test_deleting_school_class_student_unlinks(people, teacher):
    by_student = new_task(people["admin"], [people["a_id"]], student_id=102)[0]
    by_class = new_task(people["admin"], [people["a_id"]], class_id=2)[0]
    assert teacher.delete("/api/students/102").status_code == 200
    assert teacher.delete("/api/classes/2").status_code == 200
    with store.read() as conn:
        rows = {r["id"]: dict(r) for r in conn.execute("SELECT * FROM tasks")}
    assert rows[by_student["id"]]["student_id"] is None and rows[by_student["id"]]["class_id"] == 1
    assert rows[by_class["id"]]["class_id"] is None and rows[by_class["id"]]["school_id"] == 1
    second = teacher.post("/api/schools", json={"name": "Вторая"}).json()["school"]["id"]
    task = new_task(people["admin"], [people["a_id"]], school_id=second)[0]
    assert teacher.delete(f"/api/schools/{second}").status_code == 200
    with store.read() as conn:
        assert store.get_task(conn, task["id"])["school_id"] is None, "задача осталась без школы"


# ── Корзины по срокам (чистая функция) ───────────────────────────────────────

def ts(y, mo, d, h, mi):
    return int(datetime(y, mo, d, h, mi, tzinfo=timezone.utc).timestamp())


def test_boxes_by_school_clock():
    now = ts(2026, 11, 26, 18, 30)                   # 23:30 в Ташкенте
    task = lambda due, status="open": {"kind": "task", "status": status, "due_at": due}  # noqa: E731
    assert logic.box(task(ts(2026, 11, 26, 18, 0)), now, TZ) == "overdue"
    assert logic.box(task(ts(2026, 11, 26, 18, 59)), now, TZ) == "today", "23:59 по Ташкенту — ещё сегодня"
    assert logic.box(task(ts(2026, 11, 26, 19, 30)), now, TZ) == "later", "00:30 по Ташкенту — уже завтра"
    assert logic.box(task(None), now, TZ) == "today", "без срока — сегодня"
    assert logic.box(task(ts(2026, 11, 20, 0, 0), "done"), now, TZ) is None, "выполненная — вне корзин"
    assert logic.box({"kind": "request", "status": "in_work", "due_at": None}, now, TZ) == "today"
    assert logic.box_counts([task(now - 1), task(None), task(now + 86400 * 3)], now, TZ) == \
        {"all": 3, "overdue": 1, "today": 1, "later": 1}


def test_list_filters_by_box(people):
    clock.freeze(datetime(2026, 11, 26, 6, 0, tzinfo=timezone.utc))    # 11:00 в Ташкенте
    new_task(people["admin"], [people["a_id"]], due="2026-11-25T18:00")
    new_task(people["admin"], [people["a_id"]], due="2026-11-26T15:00")
    new_task(people["admin"], [people["a_id"]], due="2026-12-01")
    data = people["a"].get("/api/desk/tasks").json()
    assert [t["box"] for t in data["tasks"]] == ["overdue", "today", "later"], "просроченные — сверху"
    assert data["counts"] == {"all": 3, "overdue": 1, "today": 1, "later": 1}
    assert len(people["a"].get("/api/desk/tasks?box=later").json()["tasks"]) == 1
    found = people["a"].get("/api/desk/tasks?q=тетради").json()["tasks"]
    assert len(found) == 3 and people["a"].get("/api/desk/tasks?q=глобус").json()["tasks"] == []


# ── Уведомления ──────────────────────────────────────────────────────────────

def test_notifications_queue_in_persons_language(people):
    bind(people["a_id"], 900, "uz")
    new_task(people["admin"], [people["a_id"], people["b_id"]], due="2026-11-30T15:00")
    queue = outbox()
    assert [(m["user_id"], m["kind"], m["lang"]) for m in queue] == [(people["a_id"], "desk_task_new", "uz")], \
        "без Telegram — в очередь не попадает"
    assert "yangi vazifa" in queue[0]["text"] and "30.11 15:00" in queue[0]["text"]

    admin_id = next(u["id"] for u in load_db()["users"] if u["login"] == "admin")
    bind(admin_id, 777, "ru")
    req = people["a"].post("/api/desk/requests", json={"title": "Нужен <проектор>"}).json()["task"]
    msg = outbox()[-1]
    assert (msg["user_id"], msg["kind"]) == (admin_id, "desk_request_new") and "&lt;проектор&gt;" in msg["text"]
    people["admin"].patch(f"/api/desk/tasks/{req['id']}", json={"status": "done", "reply": "Привезём в понедельник"})
    msg = outbox()[-1]
    assert (msg["user_id"], msg["kind"]) == (people["a_id"], "desk_request_reply") and "bajarildi" in msg["text"]
    task = new_task(people["admin"], [people["a_id"]])[0]
    people["a"].post(f"/api/desk/tasks/{task['id']}/done", json={"comment": "Готово"})
    msg = outbox()[-1]
    assert (msg["user_id"], msg["kind"]) == (admin_id, "desk_task_done") and "Готово" in msg["text"]


class FakeBot:
    def __init__(self):
        self.sent = []

    async def send_message(self, chat_id, text, reply_markup=None):
        self.sent.append((chat_id, text))
        return type("Message", (), {"message_id": len(self.sent)})()


def test_queue_is_sent_once_and_skips_unbound(people):
    bind(people["a_id"], 900)
    new_task(people["admin"], [people["a_id"]])
    bind(people["b_id"], 901)
    new_task(people["admin"], [people["b_id"]])

    def _unbind(database):
        db.find_user(database, people["b_id"])["tg_id"] = None
    db.transaction(_unbind)                       # отвязал Telegram, пока сообщение ждало
    bot = FakeBot()
    assert asyncio.run(notify._send_desk(bot)) == 1
    assert [chat for chat, _ in bot.sent] == [900]
    assert [m["status"] for m in outbox()] == ["sent", "skipped"]
    assert asyncio.run(notify._send_desk(FakeBot())) == 0, "второй раз не шлём"


def test_unseen_until_opened(people):
    clock.freeze(datetime(2026, 11, 26, 6, 0, tzinfo=timezone.utc))
    task = new_task(people["admin"], [people["a_id"]])[0]
    assert people["admin"].get("/api/desk/tasks").json()["tasks"][0]["unseen"] is False, "своё — просмотрено"
    assert people["a"].get("/api/desk/tasks").json()["tasks"][0]["unseen"] is True
    people["a"].get(f"/api/desk/tasks/{task['id']}")
    assert people["a"].get("/api/desk/tasks").json()["tasks"][0]["unseen"] is False
    clock.freeze(datetime(2026, 11, 26, 6, 5, tzinfo=timezone.utc))
    people["admin"].post(f"/api/desk/tasks/{task['id']}/comments", json={"body": "Как дела?"})
    assert people["a"].get("/api/desk/tasks").json()["tasks"][0]["unseen"] is True, "новый комментарий"

"""Чаты сотрудников (MDs/08-teacher-desk.md, этап 6): группы, личные чаты, непрочитанные, удаление,
картинки, ограничение частоты, сообщение в Telegram о личном."""
import io
from datetime import datetime, timedelta, timezone

import pytest
from PIL import Image

from backend import config, db
from backend.checkin import clock
from backend.desk import chat as rules
from backend.desk import store
from backend.routers import chats as chat_routes
from conftest import TEACHER_LOGIN, TEACHER_PASSWORD, jpeg_bytes, load_db, panel_client


def user_id(login):
    return next(u["id"] for u in load_db()["users"] if u["login"] == login)


@pytest.fixture
def people(teacher):
    """Руководство центра (teacher — администратор), учитель А (школа 1) и учитель Б (только вторая школа)."""
    second = teacher.post("/api/schools", json={"name": "Вторая школа"}).json()["school"]["id"]
    r = teacher.post("/api/users", json={"login": "petrova", "name": "Петрова Анна", "password": "uchitel-2026",
                                         "posts": {str(second): ["teacher"]}})
    assert r.status_code == 200, r.text
    return {"admin": teacher, "a": panel_client(TEACHER_LOGIN, TEACHER_PASSWORD), "b": panel_client("petrova", "uchitel-2026"),
            "a_id": user_id(TEACHER_LOGIN), "b_id": r.json()["user"]["id"], "admin_id": user_id("admin"), "second": second}


def chats_of(client):
    r = client.get("/api/chats")
    assert r.status_code == 200, r.text
    return r.json()


def chat_by(client, kind, school_id=None):
    return next(c for c in chats_of(client)["chats"] if c["kind"] == kind and (school_id is None or c["school_id"] == school_id))


def send(client, chat_id, body="", files=None):
    return client.post(f"/api/chats/{chat_id}/messages", data={"body": body}, files=files)


# ── Состав ───────────────────────────────────────────────────────────────────

def test_groups_follow_posts(people, teacher):
    teacher.post("/api/users", json={"login": "direktor", "name": "Директор", "password": "direktor-2026",
                                     "posts": {"1": ["director"]}})
    a = chats_of(people["a"])
    assert [(c["kind"], c["title"]) for c in a["chats"]] == [("all", "Все преподаватели"), ("school", "Наша школа")]
    everyone = chat_by(people["a"], "all")
    assert everyone["members"] == 3, "администратор и два учителя, директора без уроков нет"
    assert chat_by(people["a"], "school", 1)["members"] == 2, "группа школы — её учителя и руководство центра"
    b = chats_of(people["b"])
    assert [c["school_id"] for c in b["chats"] if c["kind"] == "school"] == [people["second"]]
    admin = chats_of(people["admin"])
    assert sorted(c["school_id"] for c in admin["chats"] if c["kind"] == "school") == [1, people["second"]]
    assert {c["name"] for c in a["colleagues"]} == {"Администратор", "Петрова Анна"}, "коллеги — без себя и без директора"


def test_school_admin_is_not_in_chats(people, teacher):
    teacher.post("/api/users", json={"login": "direktor", "name": "Директор", "password": "direktor-2026",
                                     "posts": {"1": ["director"]}})
    director = panel_client("direktor", "direktor-2026")
    for path in ("/api/chats", "/api/chats/unread", "/api/chats/1/messages"):
        assert director.get(path).status_code == 403, path
    assert send(director, 1, "Здравствуйте").status_code == 403
    r = people["a"].post("/api/chats/direct", json={"user_id": user_id("direktor")})
    assert r.status_code == 400, "с администрацией школы личного чата нет"


def test_foreign_chat_is_404(people):
    school_one = chat_by(people["a"], "school", 1)["id"]
    assert people["b"].get(f"/api/chats/{school_one}/messages").status_code == 404
    assert send(people["b"], school_one, "Привет").status_code == 404
    direct = people["a"].post("/api/chats/direct", json={"user_id": people["admin_id"]}).json()["chat"]["id"]
    assert people["b"].get(f"/api/chats/{direct}/messages").status_code == 404, "чужой личный чат"
    assert people["b"].get("/api/chats/999/messages").status_code == 404


def test_losing_post_hides_school_group(people, teacher):
    teacher.patch(f"/api/users/{people['b_id']}", json={"posts": {"1": ["teacher"], str(people["second"]): ["teacher"]}})
    second = chat_by(people["b"], "school", people["second"])["id"]
    assert send(people["b"], second, "Завтра совещание").status_code == 200
    teacher.patch(f"/api/users/{people['b_id']}", json={"posts": {"1": ["teacher"]}})
    assert people["b"].get(f"/api/chats/{second}/messages").status_code == 404
    assert all(c["id"] != second for c in chats_of(people["b"])["chats"])


def test_direct_chat_is_one_per_pair(people):
    first = people["a"].post("/api/chats/direct", json={"user_id": people["b_id"]}).json()["chat"]
    again = people["a"].post("/api/chats/direct", json={"user_id": people["b_id"]}).json()["chat"]
    back = people["b"].post("/api/chats/direct", json={"user_id": people["a_id"]}).json()["chat"]
    assert first["id"] == again["id"] == back["id"] and first["title"] == "Петрова Анна"
    assert people["a"].post("/api/chats/direct", json={"user_id": people["a_id"]}).status_code == 400
    assert people["a"].post("/api/chats/direct", json={"user_id": 999}).status_code == 400
    assert send(people["a"], first["id"], "Привет!").status_code == 200
    listed = chat_by(people["b"], "direct")
    assert listed["title"] == "Учитель" and listed["unread"] == 1 and listed["last"]["body"] == "Привет!"


# ── Сообщения, непрочитанные ─────────────────────────────────────────────────

def test_unread_and_read(people):
    everyone = chat_by(people["a"], "all")["id"]
    for text in ("Первое", "Второе"):
        assert send(people["b"], everyone, text).status_code == 200
    assert people["a"].get("/api/chats/unread").json() == {"count": 2}
    assert people["b"].get("/api/chats/unread").json() == {"count": 0}, "своё — не непрочитанное"
    page = people["a"].get(f"/api/chats/{everyone}/messages").json()
    assert [m["body"] for m in page["messages"]] == ["Первое", "Второе"] and page["read_id"] == 0
    last = page["messages"][-1]["id"]
    assert people["a"].post(f"/api/chats/{everyone}/read", json={"last_id": last + 100}).json()["last_read_id"] == last
    assert people["a"].get("/api/chats/unread").json() == {"count": 0}
    people["a"].post(f"/api/chats/{everyone}/read", json={"last_id": 0})
    assert people["a"].get("/api/chats/unread").json() == {"count": 0}, "прочитанное назад не откатывается"


def test_pages_and_polling(people):
    everyone = chat_by(people["admin"], "all")["id"]
    with store.write() as conn:
        for n in range(60):
            store.add_message(conn, everyone, people["b_id"], "Петрова Анна", f"№{n}", None)
    page = people["a"].get(f"/api/chats/{everyone}/messages").json()
    assert len(page["messages"]) == 50 and page["more"] is True and page["messages"][-1]["body"] == "№59"
    older = people["a"].get(f"/api/chats/{everyone}/messages?before={page['messages'][0]['id']}").json()
    assert [m["body"] for m in older["messages"]] == [f"№{n}" for n in range(10)] and older["more"] is False
    last = page["messages"][-1]["id"]
    assert people["a"].get(f"/api/chats/{everyone}/messages?after={last}").json()["messages"] == []
    send(people["b"], everyone, "Новое")
    assert [m["body"] for m in people["a"].get(f"/api/chats/{everyone}/messages?after={last}").json()["messages"]] == ["Новое"]


def test_text_length_and_empty(people):
    everyone = chat_by(people["a"], "all")["id"]
    assert send(people["a"], everyone, "я" * 2000).status_code == 200
    assert send(people["a"], everyone, "я" * 2001).status_code == 422
    r = send(people["a"], everyone, "   ")
    assert r.status_code == 400 and "картинку" in r.json()["detail"]


def test_line_breaks_are_kept_as_newlines(people):
    everyone = chat_by(people["a"], "all")["id"]
    assert send(people["a"], everyone, "Первая строка\r\nвторая").json()["message"]["body"] == "Первая строка\nвторая"


def test_html_is_stored_as_text(people):
    everyone = chat_by(people["a"], "all")["id"]
    send(people["a"], everyone, "<img src=x onerror=alert(1)>")
    assert people["b"].get(f"/api/chats/{everyone}/messages").json()["messages"][0]["body"] == "<img src=x onerror=alert(1)>"


# ── Удаление ─────────────────────────────────────────────────────────────────

def test_delete_own_within_a_day_and_any_by_admin(people):
    clock.freeze(datetime(2026, 11, 26, 6, 0, tzinfo=timezone.utc))
    everyone = chat_by(people["a"], "all")["id"]
    mine = send(people["a"], everyone, "Ошибся чатом").json()["message"]
    older = send(people["a"], everyone, "Старое").json()["message"]
    other = send(people["b"], everyone, "Чужое").json()["message"]
    assert mine["can_delete"] is True
    assert people["a"].delete(f"/api/chats/{everyone}/messages/{other['id']}").status_code == 403, "чужое — нельзя"
    assert people["a"].delete(f"/api/chats/{everyone}/messages/{mine['id']}").status_code == 200
    clock.freeze(datetime(2026, 11, 27, 6, 1, tzinfo=timezone.utc))
    assert people["a"].delete(f"/api/chats/{everyone}/messages/{older['id']}").status_code == 403, "прошли сутки"
    assert people["admin"].delete(f"/api/chats/{everyone}/messages/{older['id']}").status_code == 200
    assert people["admin"].delete(f"/api/chats/{everyone}/messages/{other['id']}").status_code == 200
    shown = people["b"].get(f"/api/chats/{everyone}/messages").json()["messages"]
    assert all(m["deleted"] and m["body"] == "" for m in shown), "строка «Сообщение удалено»"
    assert people["b"].get("/api/chats/unread").json() == {"count": 0}, "удалённое не непрочитанное"
    school_two = chat_by(people["b"], "school", people["second"])["id"]
    assert people["a"].delete(f"/api/chats/{school_two}/messages/{other['id']}").status_code == 404


# ── Картинки ─────────────────────────────────────────────────────────────────

def test_image_is_compressed_and_removed_with_message(people):
    everyone = chat_by(people["a"], "all")["id"]
    big = jpeg_bytes((3000, 2000))
    r = send(people["a"], everyone, "", files={"image": ("doska.jpg", big, "image/jpeg")})
    assert r.status_code == 200, r.text
    url = r.json()["message"]["image"]
    assert url.startswith("/static/uploads/chat/chat-") and url.endswith(".webp")
    path = config.CHAT_UPLOAD_DIR / url.rsplit("/", 1)[1]
    with Image.open(path) as picture:
        assert picture.size == (1280, 853), "длинная сторона 1280, пропорции свои"
    assert path.stat().st_size < len(big)
    assert people["b"].get(url).status_code == 200
    message_id = r.json()["message"]["id"]
    assert people["a"].delete(f"/api/chats/{everyone}/messages/{message_id}").status_code == 200
    assert not path.exists()
    r = send(people["a"], everyone, "", files={"image": ("note.txt", b"not an image", "text/plain")})
    assert r.status_code == 400 and not any(config.CHAT_UPLOAD_DIR.iterdir())


def test_deleting_school_drops_its_group(people, teacher):
    second = chat_by(people["b"], "school", people["second"])["id"]
    image = send(people["b"], second, "Фото", files={"image": ("a.jpg", jpeg_bytes(), "image/jpeg")}).json()["message"]["image"]
    assert teacher.delete(f"/api/schools/{people['second']}").status_code == 200
    with store.read() as conn:
        assert store.get_chat(conn, second) is None
    assert not (config.CHAT_UPLOAD_DIR / image.rsplit("/", 1)[1]).exists()


# ── Частота ──────────────────────────────────────────────────────────────────

def test_rate_limit(people):
    everyone = chat_by(people["a"], "all")["id"]
    for n in range(30):
        assert send(people["a"], everyone, f"{n}").status_code == 200
    r = send(people["a"], everyone, "ещё")
    assert r.status_code == 429 and "подождите" in r.json()["detail"]
    assert send(people["b"], everyone, "А я могу").status_code == 200, "лимит — у каждого свой"


# ── Telegram ─────────────────────────────────────────────────────────────────

def bind(uid, tg_id, lang="ru"):
    def _apply(database):
        db.find_user(database, uid).update(tg_id=tg_id, lang=lang, tg_blocked_at=None)
    db.transaction(_apply)


def outbox():
    with store.read() as conn:
        return store.rows(conn.execute("SELECT * FROM outbox ORDER BY id"))


def test_direct_message_goes_to_telegram_when_away(people):
    bind(people["b_id"], 901, "uz")
    direct = people["a"].post("/api/chats/direct", json={"user_id": people["b_id"]}).json()["chat"]["id"]
    chat_routes._seen.clear()                                   # Б панель не открывала
    send(people["a"], direct, "Завтра <b>урок</b> переносится")
    send(people["a"], direct, "И ещё одно")
    queue = outbox()
    assert [(m["user_id"], m["kind"], m["task_id"], m["lang"]) for m in queue] == [(people["b_id"], "chat_direct", direct, "uz")], \
        "раз в 10 минут на чат"
    assert queue[0]["text"] == "💬 Учитель: Завтра &lt;b&gt;урок&lt;/b&gt; переносится"
    everyone = chat_by(people["a"], "all")["id"]
    send(people["a"], everyone, "Всем привет")
    assert len(outbox()) == 1, "группы в Telegram не дублируются"
    people["b"].get("/api/chats/unread")                        # Б открыла панель
    with store.write() as conn:
        conn.execute("UPDATE outbox SET created_at = created_at - 3600")
    send(people["a"], direct, "Вы здесь?")
    assert len(outbox()) == 1, "адресат в панели — без Telegram"
    chat_routes._seen.clear()
    send(people["a"], direct, "", files={"image": ("a.jpg", jpeg_bytes(), "image/jpeg")})
    assert outbox()[-1]["text"] == "💬 Учитель: 📷 rasm"


def test_no_telegram_without_binding(people):
    direct = people["a"].post("/api/chats/direct", json={"user_id": people["b_id"]}).json()["chat"]["id"]
    chat_routes._seen.clear()
    send(people["a"], direct, "Привет")
    assert outbox() == []


def test_notify_rule_is_pure():
    now = 10_000.0
    bound = {"tg_id": 5}
    assert rules.should_notify(bound, None, now, False) is True, "после перезапуска — «не был»"
    assert rules.should_notify(bound, now - 599, now, False) is False
    assert rules.should_notify(bound, now - 600, now, False) is True
    assert rules.should_notify(bound, None, now, True) is False
    assert rules.should_notify({"tg_id": 5, "tg_blocked_at": "x"}, None, now, False) is False
    assert rules.should_notify({}, None, now, False) is False
    assert rules.preview("а" * 400).endswith("…") and len(rules.preview("а" * 400)) == rules.PREVIEW_MAX


def test_store_migrates_from_tasks_only_schema(tmp_path, monkeypatch):
    """База этапа 4 (версия 1) дописывается таблицами чатов, задачи на месте."""
    import sqlite3
    path = tmp_path / "desk.sqlite3"
    old = sqlite3.connect(path)
    version_one = store.SCHEMA.split("-- Чаты сотрудников")[0]          # схема этапа 4
    old.executescript(version_one + "INSERT INTO tasks (kind, title, author_id, status, created_at, updated_at) "
                      "VALUES ('task', 'Старая', 1, 'open', 0, 0); PRAGMA user_version = 1;")
    old.close()
    monkeypatch.setattr(store, "db_file", lambda: path)
    store.forget()
    with store.read() as conn:
        assert conn.execute("PRAGMA user_version").fetchone()[0] == store.SCHEMA_VERSION == 2
        assert conn.execute("SELECT title FROM tasks").fetchone()[0] == "Старая"
        assert conn.execute("SELECT COUNT(*) FROM chats").fetchone()[0] == 0
    store.forget()

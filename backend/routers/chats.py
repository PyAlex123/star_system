"""Чаты сотрудников — /api/chats (MDs/08-teacher-desk.md, этап 6).

Общая группа «Все преподаватели», группа каждой школы, где есть учителя, и личные чаты двух сотрудников.
Группы создаются сами; их состав не хранится — доступ проверяется по должностям при каждом запросе
(backend/desk/chat.py). Администрация школы без уроков в чатах не участвует — require_chat на уровне
роутера (403 раньше проверки тела запроса).

Обновление — опросом (открытый чат раз в 4 с, список и значок раз в 20 с). Каждый запрос отмечает, что
сотрудник сейчас в панели: личное сообщение уходит в Telegram, только если адресата нет 10 минут.
Отметка живёт в памяти процесса — как счётчики ratelimit.py; после перезапуска «не был» у всех.
JSON-база читается до обращения к SQLite. Не больше 30 сообщений в минуту от одного сотрудника.
"""
import html
import threading
import time
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile, status

from .. import config, db, images, ratelimit, schemas
from ..checkin.locales import lang_of, t
from ..desk import chat as rules
from ..desk import store
from ..security import require_chat
from .common import bad_request, not_found

router = APIRouter(prefix="/api/chats", tags=["chats"], dependencies=[Depends(require_chat)])

_seen: Dict[int, float] = {}
_seen_lock = threading.Lock()


def touch(user_id: int) -> None:
    with _seen_lock:
        _seen[user_id] = time.time()


def last_seen(user_id: int) -> Optional[float]:
    with _seen_lock:
        return _seen.get(user_id)


def me(user: Dict[str, Any] = Depends(require_chat)) -> Dict[str, Any]:
    """Сотрудник запроса; заодно отметка «сейчас в панели»."""
    touch(user["id"])
    return user


def _photo(user: Optional[Dict[str, Any]]) -> Optional[str]:
    avatar = (user or {}).get("avatar") or {}
    return avatar.get("value") if avatar.get("type") == "photo" else None


def _chat_or_404(conn, chat_id: int, user: Dict[str, Any], schools: List[Dict[str, Any]]) -> Dict[str, Any]:
    """Чат, к которому у человека есть доступ сейчас; чужой — как несуществующий."""
    found = store.get_chat(conn, chat_id)
    if not found or not rules.can_access(user, found, schools):
        raise not_found("Чат не найден")
    return found


def _message(row: Dict[str, Any], user: Dict[str, Any], now: int,
             users: Dict[int, Dict[str, Any]]) -> Dict[str, Any]:
    deleted = bool(row.get("deleted_at"))
    return {
        "id": row["id"], "chat_id": row["chat_id"], "author_id": row["author_id"],
        "author_name": row.get("author_name", ""), "author_photo": _photo(users.get(row["author_id"])),
        "body": "" if deleted else row.get("body", ""), "image": None if deleted else row.get("image"),
        "created_at": row["created_at"], "deleted": deleted, "can_delete": rules.can_delete(row, user, now),
    }


def _ensure_groups(school_ids: List[int]) -> None:
    """Общая группа и группы школ — создаются сами при первом обращении."""
    with store.read() as conn:
        have_all = conn.execute("SELECT 1 FROM chats WHERE kind = 'all'").fetchone() is not None
        have = {r[0] for r in conn.execute("SELECT school_id FROM chats WHERE kind = 'school'")}
    if have_all and set(school_ids) <= have:
        return
    with store.write() as conn:
        store.group_chat(conn, rules.ALL)
        for school_id in school_ids:
            store.group_chat(conn, rules.SCHOOL, school_id)


def _my_chats(conn, user: Dict[str, Any], database: Dict[str, Any]) -> List[Dict[str, Any]]:
    """Мои чаты (группы по текущему составу и личные) с числом непрочитанных."""
    schools = database.get("schools", [])
    group_ids = [r["id"] for r in store.rows(conn.execute("SELECT * FROM chats WHERE kind != 'direct'"))
                 if rules.can_access(user, dict(r), schools)]
    return [c for c in store.chats_of(conn, user["id"], group_ids) if rules.can_access(user, c, schools)]


# ── Список и значок ──────────────────────────────────────────────────────────

@router.get("")
def list_chats(user: Dict[str, Any] = Depends(me)):
    """Мои чаты: название, последнее сообщение, непрочитанные; коллеги — для нового личного чата."""
    database = db.load_db()
    users = {u["id"]: u for u in database.get("users", [])}
    schools = {s["id"]: s for s in database.get("schools", [])}
    _ensure_groups(rules.group_schools(user, database.get("schools", []), users.values()))
    now = store.now()
    with store.read() as conn:
        found = _my_chats(conn, user, database)
        lasts = {c["id"]: store.message(conn, c["last_id"]) for c in found if c.get("last_id")}
    order = {rules.ALL: 0, rules.SCHOOL: 1, rules.DIRECT: 2}
    items = []
    for c in found:
        last = lasts.get(c["id"])
        other = rules.other_id(c, user["id"]) if c["kind"] == rules.DIRECT else None
        items.append({
            "id": c["id"], "kind": c["kind"], "school_id": c.get("school_id"), "other_id": other,
            "title": rules.title(c, user, users, schools),
            "photo": _photo(users.get(other)) if other else None,
            "members": len(rules.members(c, users.values())),
            "unread": c["unread"], "read_id": c["read_id"],
            "last": _message(last, user, now, users) if last else None,
            "updated_at": last["created_at"] if last else c["created_at"],
        })
    items.sort(key=lambda x: (-(x["last"]["created_at"] if x["last"] else 0), order[x["kind"]], x["title"]))
    direct = {i["other_id"]: i["id"] for i in items if i["kind"] == rules.DIRECT}
    colleagues = sorted(({"id": u["id"], "name": u.get("name", ""), "photo": _photo(u),
                          "admin": rules.is_admin(u), "chat_id": direct.get(u["id"])}
                         for u in users.values() if u["id"] != user["id"] and rules.can_chat(u)),
                        key=lambda x: x["name"].casefold())
    return {"chats": items, "colleagues": colleagues, "unread": sum(i["unread"] for i in items)}


@router.get("/unread")
def unread(user: Dict[str, Any] = Depends(me)):
    """Число непрочитанных во всех моих чатах — для значка в меню."""
    database = db.load_db()
    with store.read() as conn:
        return {"count": sum(c["unread"] for c in _my_chats(conn, user, database))}


@router.post("/direct")
def open_direct(item: schemas.ChatDirect, user: Dict[str, Any] = Depends(me)):
    """Личный чат с сотрудником — существующий или новый (один на пару)."""
    database = db.load_db()
    other = db.find_user(database, item.user_id)
    if not other or not rules.can_chat(other):
        raise bad_request("Этот сотрудник не участвует в чатах: сообщения — для учителей и руководства центра")
    if other["id"] == user["id"]:
        raise bad_request("Самому себе написать нельзя")
    with store.write() as conn:
        found = store.direct_chat(conn, rules.pair_of(user["id"], other["id"]))
    return {"ok": True, "chat": {"id": found["id"], "kind": rules.DIRECT, "other_id": other["id"],
                                 "title": other.get("name", ""), "photo": _photo(other)}}


# ── Сообщения ────────────────────────────────────────────────────────────────

@router.get("/{chat_id}/messages")
def list_messages(chat_id: int, before: Optional[int] = None, after: Optional[int] = None,
                  user: Dict[str, Any] = Depends(me)):
    """50 сообщений по возрастанию: последние; before — старше; after — только новые (опрос)."""
    database = db.load_db()
    users = {u["id"]: u for u in database.get("users", [])}
    now = store.now()
    with store.read() as conn:
        _chat_or_404(conn, chat_id, user, database.get("schools", []))
        found = store.messages(conn, chat_id, before=before, after=after)
        more = False
        if after is None and found:
            more = conn.execute("SELECT 1 FROM messages WHERE chat_id = ? AND id < ? LIMIT 1",
                                (chat_id, found[0]["id"])).fetchone() is not None
        read = conn.execute("SELECT last_read_id FROM chat_reads WHERE chat_id = ? AND user_id = ?",
                            (chat_id, user["id"])).fetchone()
    return {"messages": [_message(m, user, now, users) for m in found], "more": more,
            "read_id": read[0] if read else 0}


@router.post("/{chat_id}/messages")
async def send_message(chat_id: int, body: str = Form("", max_length=rules.BODY_MAX),
                       image: Optional[UploadFile] = File(None), user: Dict[str, Any] = Depends(me)):
    """Текст и/или одна картинка (сжимается, имя случайное). Личное — в Telegram, если адресата нет в панели."""
    text = body.replace("\r\n", "\n").replace("\r", "\n").strip()     # форма присылает переносы как \r\n
    has_image = image is not None
    if not text and not has_image:
        raise bad_request("Напишите сообщение или добавьте картинку")
    database = db.load_db()
    users = {u["id"]: u for u in database.get("users", [])}
    with store.read() as conn:
        found = _chat_or_404(conn, chat_id, user, database.get("schools", []))
    wait = ratelimit.take("chat-send", str(user["id"]))
    if wait:
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS,
                            f"Слишком много сообщений подряд — подождите {wait} с")
    url = None
    if has_image:
        data = await images.read_upload(image)
        name = images.new_chat_image_name()
        await images.process(images.save_fit, data, config.CHAT_UPLOAD_DIR / name)
        url = f"{images.UPLOADS_URL}chat/{name}"
    try:
        with store.write() as conn:
            message_id = store.add_message(conn, chat_id, user["id"], user.get("name", ""), text, url)
            if found["kind"] == rules.DIRECT:
                _notify_direct(conn, found, user, users, text, bool(url))
            row = store.message(conn, message_id)
    except Exception:
        images.drop_upload(url)
        raise
    return {"ok": True, "message": _message(row, user, store.now(), users)}


def _notify_direct(conn, found: Dict[str, Any], author: Dict[str, Any], users: Dict[int, Dict[str, Any]],
                   text: str, with_image: bool) -> None:
    """Личное сообщение — собеседнику в Telegram через очередь (раз в 10 минут на чат, если его нет в панели)."""
    other = users.get(rules.other_id(found, author["id"]))
    if not other:
        return
    now = store.now()
    recent = store.recently_notified(conn, other["id"], "chat_direct", found["id"], now - rules.NOTIFY_EVERY_SEC)
    if not rules.should_notify(other, last_seen(other["id"]), time.time(), recent):
        return
    lang = lang_of(other.get("lang"))
    shown = rules.preview(text) if text else t(lang, "chat_image")
    store.enqueue(conn, other["id"], "chat_direct", found["id"], lang, t(
        lang, "chat_direct", author=html.escape(author.get("name", ""), quote=False), text=html.escape(shown, quote=False)))


@router.post("/{chat_id}/read")
def read_until(chat_id: int, item: schemas.ChatRead, user: Dict[str, Any] = Depends(me)):
    database = db.load_db()
    with store.write() as conn:
        _chat_or_404(conn, chat_id, user, database.get("schools", []))
        last = store.mark_read(conn, chat_id, user["id"], item.last_id)
    return {"ok": True, "last_read_id": last}


@router.delete("/{chat_id}/messages/{message_id}")
def delete_message(chat_id: int, message_id: int, user: Dict[str, Any] = Depends(me)):
    """Своё — в течение суток; руководство центра — любое. Картинка стирается с диска."""
    database = db.load_db()
    with store.write() as conn:
        _chat_or_404(conn, chat_id, user, database.get("schools", []))
        row = store.message(conn, message_id)
        if not row or row["chat_id"] != chat_id:
            raise not_found("Сообщение не найдено")
        if row.get("deleted_at"):
            return {"ok": True, "unchanged": True}
        if not rules.can_delete(row, user, store.now()):
            raise HTTPException(status.HTTP_403_FORBIDDEN,
                                "Своё сообщение можно удалить в течение суток, чужое — только руководству центра")
        store.delete_message(conn, message_id)
    images.drop_upload(row.get("image"))
    return {"ok": True}

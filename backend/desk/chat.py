"""Чаты сотрудников — чистые правила (MDs/08-teacher-desk.md, этап 6): кто в каких чатах,
кто что может удалить, как чат называется. Без базы и без часов: сотрудники и «сейчас» — аргументами.

Общая группа (all) — все учителя и руководство центра; группа школы (school) — учителя этой школы
и руководство центра; личный чат (direct) — два сотрудника. Состав групп не хранится: его считают
из должностей при каждом запросе, поэтому снятый с должности сразу теряет группу школы.
Администрация школы без уроков в чатах не участвует.
"""
from typing import Any, Dict, Iterable, List, Optional

ALL, SCHOOL, DIRECT = "all", "school", "direct"
ALL_TITLE = "Все преподаватели"
BODY_MAX = 2000
DELETE_OWN_SEC = 24 * 3600            # своё сообщение удаляется в течение суток
AWAY_SEC = 10 * 60                    # в Telegram — если человек не открывал панель 10 минут
NOTIFY_EVERY_SEC = 10 * 60            # и не чаще раза в 10 минут на чат
PREVIEW_MAX = 300                     # столько знаков сообщения уходит в Telegram


def is_admin(user: Optional[Dict[str, Any]]) -> bool:
    return bool(user) and user.get("role") == "superadmin"


def teach_schools(user: Optional[Dict[str, Any]]) -> List[int]:
    """Школы, где у сотрудника есть должность «учитель»."""
    return sorted(int(k) for k, posts in ((user or {}).get("posts") or {}).items() if "teacher" in (posts or []))


def can_chat(user: Optional[Dict[str, Any]]) -> bool:
    """В чатах — руководство центра и тот, кто учит хотя бы в одной школе."""
    return is_admin(user) or bool(teach_schools(user))


def pair_of(a: int, b: int) -> str:
    """Ключ личного чата: «меньший id:больший id»."""
    low, high = sorted((int(a), int(b)))
    return f"{low}:{high}"


def pair_ids(pair: Optional[str]) -> List[int]:
    try:
        return [int(x) for x in str(pair).split(":")]
    except ValueError:
        return []


def group_schools(user: Dict[str, Any], schools: Iterable[Dict[str, Any]],
                  users: Iterable[Dict[str, Any]]) -> List[int]:
    """Школы, чьи группы видит человек: учителю — где он учит; руководству — каждая школа, где есть учителя."""
    known = {s["id"] for s in schools}
    if is_admin(user):
        with_teachers = {sid for u in users for sid in teach_schools(u)}
        return sorted(known & with_teachers)
    return [sid for sid in teach_schools(user) if sid in known]


def can_access(user: Dict[str, Any], chat: Dict[str, Any], schools: Iterable[Dict[str, Any]]) -> bool:
    """Доступ по текущему составу: убрали из школы — группа школы пропала."""
    if not can_chat(user):
        return False
    if chat["kind"] == ALL:
        return True
    if chat["kind"] == SCHOOL:
        if not any(s["id"] == chat.get("school_id") for s in schools):
            return False
        return is_admin(user) or chat.get("school_id") in teach_schools(user)
    return user["id"] in pair_ids(chat.get("pair"))


def members(chat: Dict[str, Any], users: Iterable[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Кто сейчас в чате (для группы — по должностям, для личного — двое, если они ещё сотрудники)."""
    users = list(users)
    if chat["kind"] == ALL:
        return [u for u in users if can_chat(u)]
    if chat["kind"] == SCHOOL:
        return [u for u in users if is_admin(u) or chat.get("school_id") in teach_schools(u)]
    ids = pair_ids(chat.get("pair"))
    return [u for u in users if u["id"] in ids]


def title(chat: Dict[str, Any], me: Dict[str, Any], users: Dict[int, Dict[str, Any]],
          schools: Dict[int, Dict[str, Any]]) -> str:
    if chat["kind"] == ALL:
        return ALL_TITLE
    if chat["kind"] == SCHOOL:
        return (schools.get(chat.get("school_id")) or {}).get("name", "Школа")
    other = other_id(chat, me["id"])
    return (users.get(other) or {}).get("name") or "Бывший сотрудник"


def other_id(chat: Dict[str, Any], my_id: int) -> Optional[int]:
    """Собеседник в личном чате."""
    ids = pair_ids(chat.get("pair"))
    rest = [i for i in ids if i != my_id]
    return rest[0] if rest else (ids[0] if ids else None)


def can_delete(message: Dict[str, Any], user: Dict[str, Any], now: int) -> bool:
    """Своё — в течение суток; руководство центра — любое. Удалённое второй раз не удаляется."""
    if message.get("deleted_at"):
        return False
    if is_admin(user):
        return True
    return message.get("author_id") == user["id"] and now - int(message.get("created_at") or 0) < DELETE_OWN_SEC


def should_notify(recipient: Optional[Dict[str, Any]], last_seen: Optional[float], now: float,
                  notified_recently: bool) -> bool:
    """Личное сообщение — в Telegram, если Telegram привязан и бот не заблокирован, человек не открывал
    панель больше 10 минут (или с перезапуска сервера не открывал вовсе) и по этому чату не писали за 10 минут."""
    if not recipient or not recipient.get("tg_id") or recipient.get("tg_blocked_at"):
        return False
    if last_seen is not None and now - last_seen < AWAY_SEC:
        return False
    return not notified_recently


def preview(body: str, limit: int = PREVIEW_MAX) -> str:
    text = " ".join((body or "").split())
    return text if len(text) <= limit else text[:limit - 1].rstrip() + "…"

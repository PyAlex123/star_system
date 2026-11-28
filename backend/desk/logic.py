"""Задачи и просьбы — чистые функции: без базы и без часов (момент — аргументом).

Задача (kind = task) — её ставит руководство центра одному сотруднику: open → done; вернуть — снова open.
Просьба (kind = request) — её пишет учитель руководству: new → in_work → done или declined (с ответом).
Корзины открытых: просрочены — срок прошёл; сегодня — срок сегодня и не прошёл, или срока нет;
позже — срок после сегодняшнего дня. Сутки — по часам школ (TZ_NAME).
"""
from datetime import date, datetime, timezone
from typing import Any, Dict, Iterable, Optional
from zoneinfo import ZoneInfo

TASK, REQUEST = "task", "request"
OPEN, DONE = "open", "done"                                   # задача
NEW, IN_WORK, DECLINED = "new", "in_work", "declined"         # просьба (и DONE)
TASK_STATUSES = (OPEN, DONE)
REQUEST_STATUSES = (NEW, IN_WORK, DONE, DECLINED)
OPEN_STATUSES = (OPEN, NEW, IN_WORK)
BOXES = ("overdue", "today", "later")

TITLE_MAX, BODY_MAX, COMMENT_MAX, REPLY_MAX = 140, 2000, 1000, 1000


def is_open(task: Dict[str, Any]) -> bool:
    return task.get("status") in OPEN_STATUSES


def local_day(ts: int, tz: ZoneInfo) -> date:
    return datetime.fromtimestamp(ts, tz=timezone.utc).astimezone(tz).date()


def box(task: Dict[str, Any], now: int, tz: ZoneInfo) -> Optional[str]:
    """Корзина открытой задачи: overdue · today · later; закрытая — None."""
    if not is_open(task):
        return None
    due = task.get("due_at")
    if due is None:
        return "today"
    if due <= now:
        return "overdue"
    return "today" if local_day(due, tz) == local_day(now, tz) else "later"


def box_counts(tasks: Iterable[Dict[str, Any]], now: int, tz: ZoneInfo) -> Dict[str, int]:
    """Числа на плитках-фильтрах: все открытые и по корзинам."""
    counts = {"all": 0, "overdue": 0, "today": 0, "later": 0}
    for task in tasks:
        where = box(task, now, tz)
        if where:
            counts["all"] += 1
            counts[where] += 1
    return counts


def can_see(task: Dict[str, Any], user_id: int, admin: bool) -> bool:
    """Руководство центра видит всё; учитель — задачи, где он исполнитель, и свои просьбы."""
    if admin:
        return True
    if task["kind"] == TASK:
        return task.get("assignee_id") == user_id
    return task.get("author_id") == user_id


def can_comment(task: Dict[str, Any], user_id: int, admin: bool) -> bool:
    return admin or user_id in (task.get("author_id"), task.get("assignee_id"))


def can_finish(task: Dict[str, Any], user_id: int) -> bool:
    """«Выполнено» — исполнитель открытой задачи."""
    return task["kind"] == TASK and task.get("status") == OPEN and task.get("assignee_id") == user_id


def can_delete(task: Dict[str, Any], user_id: int, admin: bool) -> bool:
    """Руководство — любую; учитель — свою просьбу, пока её не взяли в работу."""
    return admin or (task["kind"] == REQUEST and task.get("author_id") == user_id and task.get("status") == NEW)


def request_change(current: str, wanted: str, reply: str) -> Optional[str]:
    """Можно ли перевести просьбу из current в wanted. None — можно, иначе текст ошибки."""
    if wanted not in REQUEST_STATUSES:
        return "Такого состояния у просьбы нет"
    if wanted == DECLINED and not reply.strip():
        return "Напишите, почему просьба отклонена"
    if wanted == NEW and current != NEW:
        return "Просьбу, взятую в работу, нельзя вернуть в «новые» — только снова в работу"
    return None


def due_text(ts: Optional[int], tz: ZoneInfo) -> str:
    """«28.11 15:00» по часам школ; без срока — пусто."""
    if ts is None:
        return ""
    moment = datetime.fromtimestamp(ts, tz=timezone.utc).astimezone(tz)
    return moment.strftime("%d.%m %H:%M")


def due_local(ts: Optional[int], tz: ZoneInfo) -> Optional[str]:
    """Срок для формы: «ГГГГ-ММ-ДДTЧЧ:ММ» по часам школ."""
    if ts is None:
        return None
    return datetime.fromtimestamp(ts, tz=timezone.utc).astimezone(tz).strftime("%Y-%m-%dT%H:%M")


def parse_due(value: Optional[str], tz: ZoneInfo) -> Optional[int]:
    """Срок из формы («ГГГГ-ММ-ДДTЧЧ:ММ» или «ГГГГ-ММ-ДД» — до конца дня) по часам школ → секунды UTC.
    Пусто — без срока. Неверный формат — ValueError."""
    text = (value or "").strip()
    if not text:
        return None
    if len(text) == 10:
        text += "T23:59"
    moment = datetime.strptime(text[:16], "%Y-%m-%dT%H:%M").replace(tzinfo=tz)
    return int(moment.timestamp())

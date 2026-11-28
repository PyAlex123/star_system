"""Задачи и просьбы — /api/desk (MDs/08-teacher-desk.md, этап 4).

Задачу ставит руководство центра (суперадмин) учителю — каждому исполнителю своя; исполнитель
пишет комментарии и нажимает «Выполнено». Просьбу пишет учитель руководству центра; оно отвечает:
в работе → выполнена или отклонена. Администрация школы без уроков в разделе не участвует —
require_desk на уровне роутера (403 раньше проверки тела запроса).

Чужая задача учителю — 404, как несуществующая. JSON-база читается копией до транзакции SQLite.
Сообщения в Telegram — в очередь store.outbox; отправляет checkin/notify.drain() раз в минуту.
"""
import html
from typing import Any, Callable, Dict, Iterable, List, Optional, Tuple

from fastapi import APIRouter, Depends, HTTPException, Query, status

from .. import db, schemas
from ..checkin import clock
from ..checkin.locales import lang_of, t
from ..desk import logic, store
from ..security import require_desk
from .common import bad_request, clean_name, not_found

router = APIRouter(prefix="/api/desk", tags=["desk"], dependencies=[Depends(require_desk)])

FORBIDDEN_TEXT = "Это может сделать только руководство центра"


def _forbidden(message: str = FORBIDDEN_TEXT) -> HTTPException:
    return HTTPException(status.HTTP_403_FORBIDDEN, message)


def _admin(user: Dict[str, Any]) -> bool:
    return db.is_superadmin(user)


def _text(value: Optional[str]) -> str:
    return (value or "").strip()


def _due(value: Optional[str]) -> Optional[int]:
    try:
        return logic.parse_due(value, clock.TZ)
    except ValueError:
        raise bad_request("Срок — дата и время в формате ГГГГ-ММ-ДДTЧЧ:ММ")


def _links(database: Dict[str, Any], user: Dict[str, Any], school_id: Optional[int],
           class_id: Optional[int], student_id: Optional[int]) -> Tuple[Optional[int], Optional[int], Optional[int]]:
    """Школа · класс · ученик задачи: необязательны, согласованы друг с другом и из школ, видимых автору.
    Указан только ученик — класс и школа берутся его."""
    visible = db.allowed_school_ids(database, user)
    if student_id is not None:
        student = db.find_student(database, student_id)
        if not student:
            raise not_found("Ученик не найден")
        if class_id is not None and student.get("class_id") != class_id:
            raise bad_request("Этот ученик не из выбранного класса")
        class_id = student.get("class_id")
    if class_id is not None:
        cls = db.find_class(database, class_id)
        if not cls:
            raise not_found("Класс не найден")
        if school_id is not None and cls["school_id"] != school_id:
            raise bad_request("Этот класс не из выбранной школы")
        school_id = cls["school_id"]
    if school_id is not None and (not db.find_school(database, school_id) or school_id not in visible):
        raise not_found("Школа не найдена")
    return school_id, class_id, student_id


def _assignee(database: Dict[str, Any], user_id: int) -> Dict[str, Any]:
    """Исполнитель задачи — учитель (хотя бы в одной школе), не руководство центра."""
    person = db.find_user(database, user_id)
    if not person:
        raise bad_request("Сотрудник не найден")
    if db.is_superadmin(person) or not db.teach_school_ids(person):
        raise bad_request(f"{person.get('name', 'Сотрудник')} — не учитель: задачи ставятся учителям")
    return person


def _present(task: Dict[str, Any], database: Dict[str, Any], now: int) -> Dict[str, Any]:
    school = db.find_school(database, task["school_id"]) if task.get("school_id") else None
    cls = db.find_class(database, task["class_id"]) if task.get("class_id") else None
    student = db.find_student(database, task["student_id"]) if task.get("student_id") else None
    seen = task.get("seen_at")
    return {
        **{k: task.get(k) for k in ("id", "kind", "title", "body", "author_id", "author_name", "assignee_id",
                                    "assignee_name", "school_id", "class_id", "student_id", "due_at", "status",
                                    "created_at", "updated_at", "closed_at", "closed_by_name", "reply")},
        "school_name": school.get("name", "") if school else "",
        "class_name": cls.get("name", "") if cls else "",
        "student_name": student.get("name", "") if student else "",
        "due": logic.due_local(task.get("due_at"), clock.TZ),
        "box": logic.box(task, now, clock.TZ),
        "open": logic.is_open(task),
        "comments": task.get("comments", 0),
        "unseen": seen is None or task.get("updated_at", 0) > seen,
    }


def _visible(conn, task_id: int, user: Dict[str, Any]) -> Dict[str, Any]:
    task = store.get_task(conn, task_id)
    if not task or not logic.can_see(task, user["id"], _admin(user)):
        raise not_found("Задача не найдена")
    return task


def _notify(conn, users: Dict[int, Dict[str, Any]], recipients: Iterable[int], kind: str,
            task_id: Optional[int], build: Callable[[str], str]) -> None:
    """В очередь — тем, у кого привязан Telegram и бот не заблокирован; текст — на языке человека."""
    for user_id in dict.fromkeys(recipients):
        person = users.get(user_id)
        if not person or not person.get("tg_id") or person.get("tg_blocked_at"):
            continue
        lang = lang_of(person.get("lang"))
        store.enqueue(conn, user_id, kind, task_id, lang, build(lang))


def _e(value: Any) -> str:
    return html.escape(str(value or ""), quote=False)


# ── Чтение ────────────────────────────────────────────────────────────────────

@router.get("/tasks")
def list_tasks(kind: str = "task", box: str = "all", state: str = Query("open", alias="status"), q: str = "",
               school_id: Optional[int] = None, assignee_id: Optional[int] = None,
               user: Dict[str, Any] = Depends(require_desk)):
    """Учителю — задачи, где он исполнитель (kind=task), и его просьбы (kind=request);
    руководству — всё. Ответ: список и числа на плитках (открытые по корзинам)."""
    if kind not in (logic.TASK, logic.REQUEST) or box not in ("all", *logic.BOXES) or state not in ("open", "closed"):
        raise bad_request("Неизвестный фильтр")
    admin = _admin(user)
    database = db.load_db()
    with store.read() as conn:
        items = store.all_tasks(conn, None if admin else user["id"], viewer=user["id"])
    now = store.now()
    items = [_present(x, database, now) for x in items if x["kind"] == kind]
    if admin and school_id is not None:
        items = [x for x in items if x["school_id"] == school_id]
    if admin and assignee_id is not None:
        items = [x for x in items if x["assignee_id"] == assignee_id]
    needle = q.strip().casefold()
    if needle:
        items = [x for x in items if needle in " ".join(
            (x["title"], x["assignee_name"], x["author_name"], x["student_name"], x["class_name"])).casefold()]
    opened = [x for x in items if x["open"]]
    closed = [x for x in items if not x["open"]]
    counts = logic.box_counts(opened, now, clock.TZ)
    if state == "open":
        order = {b: i for i, b in enumerate(logic.BOXES)}
        listed = sorted(opened, key=lambda x: (order[x["box"]], x["due_at"] if x["due_at"] is not None else 2 ** 62,
                                              -x["id"]))
        if box != "all":
            listed = [x for x in listed if x["box"] == box]
    else:
        listed = sorted(closed, key=lambda x: -(x["closed_at"] or x["updated_at"]))[:200]
    return {"tasks": listed, "counts": counts, "closed": len(closed)}


@router.get("/count")
def badge(user: Dict[str, Any] = Depends(require_desk)):
    """Число для значка в меню: учителю — открытые задачи; руководству — новые просьбы."""
    admin = _admin(user)
    with store.read() as conn:
        if admin:
            count = conn.execute("SELECT COUNT(*) FROM tasks WHERE kind = 'request' AND status = 'new'").fetchone()[0]
        else:
            count = conn.execute("SELECT COUNT(*) FROM tasks WHERE kind = 'task' AND status = 'open' "
                                 "AND assignee_id = ?", (user["id"],)).fetchone()[0]
    return {"count": count}


@router.get("/tasks/{task_id}")
def task_detail(task_id: int, user: Dict[str, Any] = Depends(require_desk)):
    """Задача с комментариями; открыл — «просмотрено»."""
    admin = _admin(user)
    database = db.load_db()
    with store.write() as conn:
        task = _visible(conn, task_id, user)
        store.mark_seen(conn, task_id, user["id"])
        notes = store.comments(conn, task_id)
        task["comments"] = len(notes)
    return {
        "task": _present(task, database, store.now()),
        "comments": notes,
        "can": {
            "finish": logic.can_finish(task, user["id"]),
            "reopen": admin and not logic.is_open(task),
            "edit": admin and task["kind"] == logic.TASK,
            "answer": admin and task["kind"] == logic.REQUEST,
            "delete": logic.can_delete(task, user["id"], admin),
            "comment": logic.can_comment(task, user["id"], admin),
        },
    }


# ── Задачи и просьбы ─────────────────────────────────────────────────────────

@router.post("/tasks")
def create_tasks(item: schemas.DeskTaskCreate, user: Dict[str, Any] = Depends(require_desk)):
    """Руководство ставит задачу одному или нескольким учителям — каждому своя."""
    if not _admin(user):
        raise _forbidden("Задачи ставит руководство центра; учитель может написать просьбу")
    title = clean_name(item.title, "Напишите, что нужно сделать")
    due = _due(item.due)
    database = db.load_db()
    people = [_assignee(database, uid) for uid in dict.fromkeys(item.assignee_ids)]
    school_id, class_id, student_id = _links(database, user, item.school_id, item.class_id, item.student_id)
    users = {u["id"]: u for u in database.get("users", [])}
    created = []
    with store.write() as conn:
        for person in people:
            task_id = store.create_task(conn, kind=logic.TASK, title=title, body=_text(item.body),
                                        author_id=user["id"], author_name=user.get("name", ""),
                                        assignee_id=person["id"], assignee_name=person.get("name", ""),
                                        school_id=school_id, class_id=class_id, student_id=student_id,
                                        due_at=due, status=logic.OPEN)
            store.mark_seen(conn, task_id, user["id"])
            _notify(conn, users, [person["id"]], "desk_task_new", task_id, lambda lang: t(
                lang, "desk_task_new", author=_e(user.get("name")), title=_e(title),
                due=logic.due_text(due, clock.TZ) or t(lang, "desk_no_due")))
            created.append(store.get_task(conn, task_id))
    now = store.now()
    return {"ok": True, "tasks": [_present(x, database, now) for x in created]}


@router.post("/requests")
def create_request(item: schemas.DeskRequestCreate, user: Dict[str, Any] = Depends(require_desk)):
    """Учитель пишет просьбу руководству центра."""
    if _admin(user):
        raise _forbidden("Просьбы пишут учителя; руководство центра ставит задачи")
    title = clean_name(item.title, "Напишите, о чём просите")
    database = db.load_db()
    school_id, class_id, student_id = _links(database, user, item.school_id, item.class_id, item.student_id)
    users = {u["id"]: u for u in database.get("users", [])}
    admins = [u["id"] for u in database.get("users", []) if db.is_superadmin(u)]
    with store.write() as conn:
        task_id = store.create_task(conn, kind=logic.REQUEST, title=title, body=_text(item.body),
                                    author_id=user["id"], author_name=user.get("name", ""),
                                    school_id=school_id, class_id=class_id, student_id=student_id,
                                    status=logic.NEW)
        store.mark_seen(conn, task_id, user["id"])
        _notify(conn, users, admins, "desk_request_new", task_id, lambda lang: t(
            lang, "desk_request_new", author=_e(user.get("name")), title=_e(title)))
        task = store.get_task(conn, task_id)
    return {"ok": True, "task": _present(task, database, store.now())}


@router.patch("/tasks/{task_id}")
def update_task(task_id: int, item: schemas.DeskTaskUpdate, user: Dict[str, Any] = Depends(require_desk)):
    """Руководство: у задачи — текст, исполнитель, школа · класс · ученик, срок;
    у просьбы — состояние (в работе, выполнена, отклонена) и ответ."""
    if not _admin(user):
        raise _forbidden()
    sent = item.model_fields_set
    database = db.load_db()
    users = {u["id"]: u for u in database.get("users", [])}
    with store.write() as conn:
        task = _visible(conn, task_id, user)
        changes: Dict[str, Any] = {}
        if task["kind"] == logic.TASK:
            if "title" in sent:
                changes["title"] = clean_name(item.title, "Напишите, что нужно сделать")
            if "body" in sent:
                changes["body"] = _text(item.body)
            if "assignee_id" in sent and item.assignee_id != task["assignee_id"]:
                person = _assignee(database, item.assignee_id)
                changes.update(assignee_id=person["id"], assignee_name=person.get("name", ""))
            if sent & {"school_id", "class_id", "student_id"}:
                school_id, class_id, student_id = _links(database, user, item.school_id, item.class_id,
                                                         item.student_id)
                changes.update(school_id=school_id, class_id=class_id, student_id=student_id)
            if "due" in sent:
                changes["due_at"] = _due(item.due)
        else:
            wanted = item.status if "status" in sent and item.status else task["status"]
            reply = _text(item.reply) if "reply" in sent else task["reply"]
            problem = logic.request_change(task["status"], wanted, reply)
            if problem:
                raise bad_request(problem)
            changes.update(status=wanted, reply=reply)
            if wanted in (logic.DONE, logic.DECLINED):
                if task["status"] != wanted:
                    changes.update(closed_at=store.now(), closed_by=user["id"], closed_by_name=user.get("name", ""))
            else:
                changes.update(closed_at=None, closed_by=None, closed_by_name="")
            # Ответ автору — сменилось состояние или появился новый ответ
            if wanted != logic.NEW and (wanted != task["status"] or (reply and reply != task["reply"])):
                _notify(conn, users, [task["author_id"]], "desk_request_reply", task_id, lambda lang: t(
                    lang, "desk_request_reply", title=_e(task["title"]), status=t(lang, f"desk_status_{wanted}"),
                    reply=t(lang, "desk_reply", text=_e(reply)) if reply else ""))
        store.update_task(conn, task_id, **changes)
        store.mark_seen(conn, task_id, user["id"])
        fresh = store.get_task(conn, task_id)
    return {"ok": True, "task": _present(fresh, database, store.now())}


@router.post("/tasks/{task_id}/done")
def finish_task(task_id: int, item: schemas.DeskDone, user: Dict[str, Any] = Depends(require_desk)):
    """Исполнитель отмечает задачу выполненной (можно с комментарием) — автору сообщение."""
    database = db.load_db()
    users = {u["id"]: u for u in database.get("users", [])}
    comment = _text(item.comment)
    with store.write() as conn:
        task = _visible(conn, task_id, user)
        if not logic.can_finish(task, user["id"]):
            raise _forbidden("«Выполнено» отмечает исполнитель открытой задачи")
        if comment:
            store.add_comment(conn, task_id, user["id"], user.get("name", ""), comment)
        store.update_task(conn, task_id, status=logic.DONE, closed_at=store.now(), closed_by=user["id"],
                          closed_by_name=user.get("name", ""))
        _notify(conn, users, [task["author_id"]], "desk_task_done", task_id, lambda lang: t(
            lang, "desk_task_done", who=_e(user.get("name")), title=_e(task["title"]),
            comment=t(lang, "desk_comment", text=_e(comment)) if comment else ""))
        store.mark_seen(conn, task_id, user["id"])
        fresh = store.get_task(conn, task_id)
    return {"ok": True, "task": _present(fresh, database, store.now())}


@router.post("/tasks/{task_id}/reopen")
def reopen_task(task_id: int, user: Dict[str, Any] = Depends(require_desk)):
    """Руководство возвращает в работу: задачу — снова открытой, просьбу — «в работе»."""
    if not _admin(user):
        raise _forbidden()
    database = db.load_db()
    with store.write() as conn:
        task = _visible(conn, task_id, user)
        if logic.is_open(task):
            raise bad_request("Задача и так в работе")
        store.update_task(conn, task_id, status=logic.OPEN if task["kind"] == logic.TASK else logic.IN_WORK,
                          closed_at=None, closed_by=None, closed_by_name="")
        store.mark_seen(conn, task_id, user["id"])
        fresh = store.get_task(conn, task_id)
    return {"ok": True, "task": _present(fresh, database, store.now())}


@router.post("/tasks/{task_id}/comments")
def add_comment(task_id: int, item: schemas.DeskComment, user: Dict[str, Any] = Depends(require_desk)):
    """Комментарий: автор, исполнитель и руководство центра."""
    body = _text(item.body)
    if not body:
        raise bad_request("Напишите комментарий")
    with store.write() as conn:
        task = _visible(conn, task_id, user)
        if not logic.can_comment(task, user["id"], _admin(user)):
            raise _forbidden("Комментировать могут автор, исполнитель и руководство центра")
        store.add_comment(conn, task_id, user["id"], user.get("name", ""), body)
        store.mark_seen(conn, task_id, user["id"])
        notes = store.comments(conn, task_id)
    return {"ok": True, "comments": notes}


@router.delete("/tasks/{task_id}")
def delete_task(task_id: int, user: Dict[str, Any] = Depends(require_desk)):
    """Руководство — любую задачу; учитель — свою просьбу, пока её не взяли в работу."""
    with store.write() as conn:
        task = _visible(conn, task_id, user)
        if not logic.can_delete(task, user["id"], _admin(user)):
            raise _forbidden("Удалить можно только свою новую просьбу")
        store.delete_task(conn, task_id)
    return {"ok": True}

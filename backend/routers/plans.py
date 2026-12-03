"""План занятий — /api/plans (MDs/08-teacher-desk.md, этап 5).

На класс задано, сколько уроков должно пройти за период; счёт (сколько даёт расписание, сколько
проведено, успеваем ли) — чистая функция stats.plan_status. Праздники и отмены берутся из «Отметок»
(checkin.service.list_exceptions) и передаются в счёт готовым списком.

Читают планы все, у кого есть должность в школе; задаёт, меняет и удаляет — руководство центра.
Периоды одного класса не пересекаются. JSON-база читается до обращения к SQLite «Отметок».
"""
from datetime import date
from typing import Any, Dict, Iterable, List, Optional

from fastapi import APIRouter, Depends

from .. import db, schemas, stats
from ..checkin import clock, service
from ..security import require_panel, require_superadmin
from .common import bad_request, class_or_404, not_found, school_or_404

router = APIRouter(tags=["plans"])

PERIOD_MAX_DAYS = 400


def _ru(day: Any) -> str:
    return date.fromisoformat(str(day)).strftime("%d.%m.%Y")


def _period(date_from: str, date_to: str) -> None:
    start, end = date.fromisoformat(date_from), date.fromisoformat(date_to)
    if end < start:
        raise bad_request("Конец периода раньше начала")
    if (end - start).days + 1 > PERIOD_MAX_DAYS:
        raise bad_request(f"Период длиннее {PERIOD_MAX_DAYS} дней — разбейте его на части")


def _clash(database: Dict[str, Any], class_id: int, date_from: str, date_to: str,
           skip_id: Optional[int] = None) -> Optional[str]:
    """Почему период не подходит классу: он пересекается с другим планом этого класса."""
    wanted = {"date_from": date_from, "date_to": date_to}
    for plan in database.get("plans", []):
        if plan["class_id"] == class_id and plan["id"] != skip_id and stats.plans_overlap(plan, wanted):
            name = f"«{plan['note']}» " if plan.get("note") else ""
            return (f"У класса {db.class_name(database, class_id)} уже есть план {name}на "
                    f"{_ru(plan['date_from'])}–{_ru(plan['date_to'])}: периоды одного класса не пересекаются")
    return None


def _exceptions(plans: Iterable[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Праздники и отмены «Отметок» на все периоды сразу."""
    plans = list(plans)
    if not plans:
        return []
    start = min(date.fromisoformat(p["date_from"]) for p in plans)
    end = max(date.fromisoformat(p["date_to"]) for p in plans)
    return service.list_exceptions(start, end)


def _present(database: Dict[str, Any], plan: Dict[str, Any], today: date,
             exceptions: List[Dict[str, Any]]) -> Dict[str, Any]:
    cls = db.find_class(database, plan["class_id"]) or {}
    return {**plan, "class_name": cls.get("name", ""), "school_id": cls.get("school_id"),
            "teachers": stats.plan_teachers(database, plan),
            "status": stats.plan_status(database, plan, today, exceptions)}


@router.get("/api/plans")
def list_plans(school_id: Optional[int] = None, user: Dict[str, Any] = Depends(require_panel)):
    """Планы школы со счётом и учителями класса по расписанию.
    Без school_id — «Все школы»: планы всех видимых пользователю школ."""
    database = db.load_db()
    if school_id is not None:
        school_or_404(database, school_id, user)
        schools = {school_id}
    else:
        schools = db.allowed_school_ids(database, user)
    class_ids = {c["id"] for c in database["classes"] if c["school_id"] in schools}
    plans = sorted((p for p in database.get("plans", []) if p["class_id"] in class_ids),
                   key=lambda p: (p["class_id"], p["date_from"]))
    exceptions = _exceptions(plans)
    today = clock.today()
    return {"plans": [_present(database, p, today, exceptions) for p in plans], "today": today.isoformat()}


@router.get("/api/plans/preview")
def preview(class_id: int, date_from: str, date_to: str, user: Dict[str, Any] = Depends(require_superadmin)):
    """Подсказка в окне «Задать план»: сколько уроков даст расписание класса за период."""
    try:
        start, end = date.fromisoformat(date_from), date.fromisoformat(date_to)
    except ValueError:
        raise bad_request("Дата должна быть в формате ГГГГ-ММ-ДД")
    _period(date_from, date_to)
    database = db.load_db()
    class_or_404(database, class_id, user)
    exceptions = service.list_exceptions(start, end)
    return {"scheduled": sum(stats.scheduled_by_day(database, class_id, start, end, exceptions).values())}


@router.post("/api/plans")
def create_plans(item: schemas.PlanCreate, user: Dict[str, Any] = Depends(require_superadmin)):
    """Один план на каждый класс. Класс, у которого период пересекается с его планом, пропускается
    с причиной; не создалось ни одного — 400 с объяснением."""
    _period(item.date_from, item.date_to)
    note = item.note.strip()

    def _apply(database: Dict[str, Any]):
        created, skipped = [], []
        for class_id in dict.fromkeys(item.class_ids):
            cls = db.find_class(database, class_id)
            if not cls:
                skipped.append({"class_id": class_id, "class_name": "", "reason": "Класс не найден"})
                continue
            reason = _clash(database, class_id, item.date_from, item.date_to)
            if reason:
                skipped.append({"class_id": class_id, "class_name": cls["name"], "reason": reason})
                continue
            plan = {"id": db.next_counted_id(database, "plans"), "class_id": class_id,
                    "date_from": item.date_from, "date_to": item.date_to, "lessons": item.lessons,
                    "note": note, "created_by": user["id"], "created_at": clock.iso(clock.now_utc())}
            database.setdefault("plans", []).append(plan)
            created.append(plan)
        if not created:
            raise bad_request(skipped[0]["reason"] if len(skipped) == 1
                              else "Ни один план не создан: " + "; ".join(s["reason"] for s in skipped))
        return {"created": created, "skipped": skipped}

    result = db.transaction(_apply)
    database = db.load_db()
    exceptions = _exceptions(result["created"])
    today = clock.today()
    return {"ok": True, "created": [_present(database, p, today, exceptions) for p in result["created"]],
            "skipped": result["skipped"]}


@router.patch("/api/plans/{plan_id}")
def update_plan(plan_id: int, item: schemas.PlanUpdate, user: Dict[str, Any] = Depends(require_superadmin)):
    """Правка периода, числа уроков и названия; класс плана не меняется."""
    sent = item.model_fields_set

    def _apply(database: Dict[str, Any]):
        plan = next((p for p in database.get("plans", []) if p["id"] == plan_id), None)
        if not plan:
            raise not_found("План не найден")
        date_from = item.date_from if "date_from" in sent and item.date_from else plan["date_from"]
        date_to = item.date_to if "date_to" in sent and item.date_to else plan["date_to"]
        _period(date_from, date_to)
        reason = _clash(database, plan["class_id"], date_from, date_to, skip_id=plan_id)
        if reason:
            raise bad_request(reason)
        plan.update(date_from=date_from, date_to=date_to)
        if "lessons" in sent and item.lessons is not None:
            plan["lessons"] = item.lessons
        if "note" in sent and item.note is not None:
            plan["note"] = item.note.strip()
        return dict(plan)

    plan = db.transaction(_apply)
    database = db.load_db()
    return {"ok": True, "plan": _present(database, plan, clock.today(), _exceptions([plan]))}


@router.delete("/api/plans/{plan_id}")
def delete_plan(plan_id: int, user: Dict[str, Any] = Depends(require_superadmin)):
    def _apply(database: Dict[str, Any]):
        plans = database.get("plans", [])
        if not any(p["id"] == plan_id for p in plans):
            raise not_found("План не найден")
        database["plans"] = [p for p in plans if p["id"] != plan_id]

    db.transaction(_apply)
    return {"ok": True}

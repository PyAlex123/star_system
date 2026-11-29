"""Расписание занятий: класс, день недели, время, кабинет, учитель.

Читают все роли (расписание приходит в /api/state и в кабинет ученика).
Добавляют, меняют и удаляют — учитель своей школы и администратор.

Панель показывает расписание таблицей: столбцы — дни недели, строки — уроки школы
(school.bells). Занятие, время которого совпадает с уроком, стоит в его ячейке
(entry.lesson = номер урока). В ячейке один урок: один класс или несколько объединённых и один
учитель или несколько (ведут вместе) — это занятия по одному на каждую пару «класс × учитель»
с общим кабинетом. Так кабинет ученика и журнал работают с объединённым уроком как с обычным,
а отметки и часы у каждого учителя свои. Учителя нового урока по умолчанию — все учителя школы
(db.school_teachers). Остальные занятия — «в другое время» (lesson = None). Время занятия (start, end) хранится всегда: по нему живут кабинет
ученика, полоска «сегодня» в журнале и статистика.

У занятия есть срок действия (valid_from, valid_to; пусто — с того дня, как внесли, и без конца):
так меняют время «с даты», не трогая прошедшие уроки и отметки преподавателей. Таблица показывает
неделю; в ячейке — занятия, которые действуют в этот день. Два занятия одного класса в одно время
не пересекаются по сроку.
"""
from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, Iterable, List, Optional, Tuple

from fastapi import APIRouter, Depends

from .. import db, schemas
from ..checkin import domain
from ..security import require_panel, require_superadmin
from .common import bad_request, class_or_404, not_found, school_or_404

# Расписание меняют учитель, администратор и администрация школы (свои школы).
# Каждая правка подписана (updated_by у занятия) и попадает в журнал изменений школы.
router = APIRouter(prefix="/api/schedule", tags=["schedule"], dependencies=[Depends(require_panel)])

WEEKDAY_IN = ("в понедельник", "во вторник", "в среду", "в четверг", "в пятницу", "в субботу", "в воскресенье")
WEEKDAY_SHORT = ("Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс")
LOG_KEEP = 2000             # записей журнала изменений на все школы — старые отбрасываются


def _author(user: Dict[str, Any]) -> Dict[str, Any]:
    # Время — с часовым поясом (UTC): сервер в контейнере живёт по Гринвичу, а панель
    # покажет время по часам учителя
    return {"updated_by": user["id"], "updated_by_name": user.get("name") or user.get("login", ""),
            "updated_by_role": user.get("role"),
            "updated_at": datetime.now(timezone.utc).isoformat(timespec="seconds")}


def _stamp(entries: Iterable[Dict[str, Any]], user: Dict[str, Any]) -> None:
    """Подпись «кто и когда менял» у занятия — видна в окошке клетки и в окне занятия."""
    who = _author(user)
    for entry in entries:
        entry.update(who)


def _log(database: Dict[str, Any], school_id: int, user: Dict[str, Any], text: str) -> None:
    """Журнал изменений расписания: кто, когда, что было и что стало."""
    log = database.setdefault("schedule_log", [])
    who = _author(user)
    log.insert(0, {"school_id": school_id, "at": who["updated_at"], "user_id": user["id"],
                   "user_name": who["updated_by_name"], "role": who["updated_by_role"], "text": text})
    del log[LOG_KEEP:]


def _teacher_name(database: Dict[str, Any], user_id: Optional[int]) -> str:
    teacher = db.find_user(database, user_id) if user_id else None
    return (teacher or {}).get("name") or "без учителя"


def _names(database: Dict[str, Any], class_ids: Iterable[int]) -> str:
    return " + ".join(_class_name(database, c) for c in class_ids)


def _teachers_text(database: Dict[str, Any], user_ids: Iterable[Optional[int]]) -> str:
    """«учитель — Иванова», «учителя — Иванова, Петров», «учитель — без учителя»."""
    ids = [u for u in dict.fromkeys(user_ids) if u is not None]
    if len(ids) > 1:
        return "учителя — " + ", ".join(_teacher_name(database, u) for u in ids)
    return f"учитель — {_teacher_name(database, ids[0] if ids else None)}"


def _who(database: Dict[str, Any], user_ids: Iterable[Optional[int]]) -> str:
    ids = [u for u in dict.fromkeys(user_ids) if u is not None]
    return ", ".join(_teacher_name(database, u) for u in ids) or "без учителя"


def _class_default_tag(database: Dict[str, Any], class_id: int) -> Optional[str]:
    """Метка нового урока класса — самая частая среди его действующих занятий (при равенстве —
    раньше внесённая); у класса без меток — без метки."""
    counts: Dict[str, int] = {}
    for entry in database.get("schedule", []):
        if entry.get("class_id") == class_id and entry.get("tag") and not _ended(entry):
            counts[entry["tag"]] = counts.get(entry["tag"], 0) + 1
    return max(counts, key=lambda t: counts[t]) if counts else None


def _default_teachers(database: Dict[str, Any], school_id: int) -> List[int]:
    """Учителя нового урока по умолчанию — все учителя школы: обычно учитель один, а если их
    двое, они ведут урок вместе (лишнего снимают в клетке). Администратор — только вручную."""
    return [u["id"] for u in db.school_teachers(database, school_id)]


def _teachers_of(database: Dict[str, Any], item: Any, school_id: int, fallback: List[Optional[int]]) -> List[int]:
    """Учителя из запроса: user_ids, иначе user_id, иначе fallback. Каждый — учитель этой школы."""
    fields = item.model_fields_set
    if "user_ids" in fields and item.user_ids is not None:
        ids: List[Optional[int]] = list(item.user_ids)
    elif "user_id" in fields and (item.user_id is not None or not isinstance(item, schemas.ScheduleCreate)):
        ids = [item.user_id]
    else:
        # Прежние учителя ячейки: записанный по старому умолчанию администратор просто уходит
        ids = [u for u in fallback if not db.is_superadmin(db.find_user(database, u) if u else None)]
    return [_check_teacher(database, u, school_id) for u in dict.fromkeys(ids) if u is not None]

def _set_lesson_teachers(database: Dict[str, Any], entry: Dict[str, Any], siblings: List[Dict[str, Any]],
                         user_ids: List[int], school_id: int) -> Tuple[Dict[str, Any], List[Dict[str, Any]]]:
    """Учителя урока одного класса целиком: совпавшие занятия остаются, остальные переходят
    к недостающим учителям на месте, лишние уходят, недостающим — новые занятия с тем же временем.
    Возвращает (занятие, остальные занятия урока)."""
    wanted = [_check_teacher(database, u, school_id) for u in dict.fromkeys(user_ids) if u is not None]
    missing: List[Optional[int]] = list(wanted) or [None]
    group, kept, spare = [entry, *siblings], [], []
    for item in group:
        if item.get("user_id") in missing:
            missing.remove(item.get("user_id"))
            kept.append(item)
        else:
            spare.append(item)
    gone = set()
    for item in spare:
        if missing:
            item["user_id"] = missing.pop(0)
            kept.append(item)
        else:
            gone.add(item["id"])
    if gone:
        database["schedule"] = [e for e in database["schedule"] if e.get("id") not in gone]
    base = kept[0] if kept else entry
    for teacher in missing:
        fresh = {k: base.get(k) for k in ("class_id", "weekday", "start", "end", "room", "lesson",
                                          "valid_from", "valid_to", "tag")}
        fresh.update({"id": db.next_counted_id(database, "schedule"), "user_id": teacher, "created_at": db.today()})
        database["schedule"].append(fresh)
        kept.append(fresh)
    kept.sort(key=lambda e: e["id"])
    return kept[0], kept[1:]

Bounds = Tuple[Optional[date], Optional[date]]


def _entry_or_404(database: Dict[str, Any], entry_id: int, user: Dict[str, Any]) -> Dict[str, Any]:
    entry = next((e for e in database.get("schedule", []) if e.get("id") == entry_id), None)
    if not entry:
        raise not_found("Занятие не найдено")
    class_or_404(database, entry["class_id"], user)      # чужая школа — как несуществующее
    return entry


def _check_teacher(database: Dict[str, Any], user_id: Optional[int], school_id: int) -> Optional[int]:
    """Учитель занятия — учитель этой школы. Администратор уроков не ведёт."""
    if user_id is None:
        return None
    teacher = db.find_user(database, user_id)
    if teacher and db.is_superadmin(teacher):
        raise bad_request("Администратор уроков не ведёт — выберите учителя")
    if not teacher or not db.teaches_in(teacher, school_id):
        raise bad_request("Этот сотрудник не учитель в этой школе")
    return user_id


def release_teacher(database: Dict[str, Any], actor: Dict[str, Any], user_id: int, school_id: int) -> int:
    """Сотрудник больше не учитель в школе — его занятия там остаются без учителя
    (их видно в «Что мешает отметкам»), в журнале изменений — одна запись."""
    class_ids = {c["id"] for c in database.get("classes", []) if c["school_id"] == school_id}
    entries = [e for e in database.get("schedule", [])
               if e.get("user_id") == user_id and e.get("class_id") in class_ids]
    db.unassign_teacher(database, entries)      # урок вдвоём — остаётся у второго учителя
    if entries:
        _stamp(entries, actor)
        name = _teacher_name(database, user_id)
        _log(database, school_id, actor, f"{name} больше не учитель в школе — снят(а) с занятий: {len(entries)}")
    return len(entries)


def _check_time(start: str, end: str) -> None:
    if end <= start:
        raise bad_request("Занятие должно заканчиваться позже, чем начинается")


def _check_dates(bounds: Bounds) -> None:
    start, end = bounds
    if start and end and end < start:
        raise bad_request("Занятие должно действовать хотя бы один день: «по» не раньше «с»")


def _today() -> date:
    return date.fromisoformat(db.today())


def _period(bounds: Bounds) -> str:
    start, end = bounds
    if end:
        return f" (действует по {end.strftime('%d.%m.%Y')})"
    if start and start > _today():
        return f" (с {start.strftime('%d.%m.%Y')})"
    return ""


def _shown_on(entry: Dict[str, Any], day: date) -> bool:
    """Стоит ли занятие в таблице в этот день. Считается только явный срок: занятие,
    которое поставили в среду на понедельник, видно и в понедельник этой недели."""
    return domain.entry_active_on({**entry, "created_at": None}, day)


def _ended(entry: Dict[str, Any]) -> bool:
    """Занятие закончилось до сегодняшнего дня — это уже история."""
    end = domain.entry_bounds(entry)[1]
    return end is not None and end < _today()


def _class_name(database: Dict[str, Any], class_id: int) -> str:
    return (db.find_class(database, class_id) or {}).get("name", "")


def _school_entries(database: Dict[str, Any], school_id: int) -> List[Dict[str, Any]]:
    class_ids = {c["id"] for c in db.school_classes(database, school_id)}
    return [e for e in database.get("schedule", []) if e.get("class_id") in class_ids]


def _cell_entries(database: Dict[str, Any], school_id: int, weekday: int, lesson: int,
                  skip_id: Optional[int] = None) -> List[Dict[str, Any]]:
    """Занятия в ячейке таблицы школы (день + номер урока): один класс или объединённые."""
    return [e for e in _school_entries(database, school_id)
            if e["weekday"] == weekday and e.get("lesson") == lesson and e.get("id") != skip_id]


def _co_teaching(entry: Dict[str, Any], start: str, end: str, user_id: Optional[int]) -> bool:
    """Тот же урок класса у другого учителя — ведут вдвоём, это не наложение."""
    return (entry["start"] == start and entry["end"] == end and user_id is not None
            and entry.get("user_id") is not None and entry.get("user_id") != user_id)


def _class_clash(schedule: Iterable[Dict[str, Any]], class_id: int, weekday: int, start: str, end: str,
                 bounds: Bounds, skip_ids: Iterable[Optional[int]] = (),
                 user_id: Optional[int] = None) -> Optional[Dict[str, Any]]:
    """Другое занятие этого класса в тот же день, пересекающееся по времени и по сроку действия.
    Закрытое занятие (valid_to в прошлом) не мешает новому в том же месте. То же время у другого
    учителя (user_id) — урок вдвоём, не наложение."""
    skip = set(skip_ids)
    return next((e for e in schedule if e.get("id") not in skip and e["class_id"] == class_id
                 and e["weekday"] == weekday and e["start"] < end and start < e["end"]
                 and not _co_teaching(e, start, end, user_id)
                 and domain.ranges_overlap(domain.entry_bounds(e), bounds)), None)


def _clash_error(database: Dict[str, Any], class_id: int, clash: Dict[str, Any]):
    return bad_request(f"У класса {_class_name(database, class_id)} в этот день уже есть занятие "
                       f"{clash['start']}–{clash['end']}{_period(domain.entry_bounds(clash))}")


def _place(database: Dict[str, Any], entry: Dict[str, Any], school_id: int) -> None:
    """Ставит занятие в ячейку таблицы, если его время совпало с уроком школы.
    Если в ячейке уже есть другой класс, классы объединяются в один урок."""
    entry["lesson"] = db.school_bell_number(db.find_school(database, school_id), entry["start"], entry["end"])


def _lesson_label(school: Optional[Dict[str, Any]], lesson: int) -> str:
    """«2-й урок» или «2-й урок (Детский сад)» — у второго времени уроков."""
    if lesson > db.BELLS2_FROM:
        name = ((school or {}).get("bells2") or {}).get("name") or "второе время"
        return f"{lesson - db.BELLS2_FROM}-й урок ({name})"
    return f"{lesson}-й урок"


def _check_bells(bells: List[Dict[str, str]], label: str = "") -> None:
    """Звонки одного набора — по порядку и без наложений."""
    for number, bell in enumerate(bells, 1):
        if bell["end"] <= bell["start"]:
            raise bad_request(f"{number}-й урок{label} должен заканчиваться позже, чем начинается")
        if number > 1 and bell["start"] < bells[number - 2]["end"]:
            raise bad_request(f"{number}-й урок{label} начинается раньше, чем закончится {number - 1}-й")


def _lessons_word(count: int) -> str:
    return "урок" if count % 10 == 1 and count % 100 != 11 else \
        "урока" if count % 10 in (2, 3, 4) and count % 100 not in (12, 13, 14) else "уроков"


@router.post("")
def add_lessons(item: schemas.ScheduleCreate, user: Dict[str, Any] = Depends(require_panel)):
    """Занятие сразу на несколько дней недели — по занятию на каждого учителя.
    Учителя по умолчанию — все учителя школы."""
    _check_time(item.start, item.end)

    def _apply(database: Dict[str, Any]):
        cls = class_or_404(database, item.class_id, user)
        teachers = _teachers_of(database, item, cls["school_id"], _default_teachers(database, cls["school_id"]))
        tag = item.tag if "tag" in item.model_fields_set else _class_default_tag(database, cls["id"])
        schedule = database.setdefault("schedule", [])
        created = []
        draft = {"created_at": db.today(), "valid_from": item.valid_from, "valid_to": item.valid_to}
        bounds = domain.entry_bounds(draft)
        _check_dates(bounds)
        for weekday in sorted(set(item.weekdays)):
            for teacher in teachers or [None]:
                clash = _class_clash(schedule, cls["id"], weekday, item.start, item.end, bounds, user_id=teacher)
                if clash:
                    raise _clash_error(database, cls["id"], clash)
                entry = {"id": db.next_counted_id(database, "schedule"), "class_id": cls["id"], "weekday": weekday,
                         "start": item.start, "end": item.end, "room": item.room.strip(),
                         "user_id": teacher, "created_at": db.today(), "lesson": None,
                         "valid_from": item.valid_from, "valid_to": item.valid_to, "tag": tag}
                _place(database, entry, cls["school_id"])
                schedule.append(entry)
                created.append(entry)
        _stamp(created, user)
        days = ", ".join(WEEKDAY_SHORT[w - 1] for w in sorted(set(item.weekdays)))
        _log(database, cls["school_id"], user,
             f"Добавлено занятие {cls['name']}: {days} {item.start}–{item.end}"
             + (f", каб. {item.room.strip()}" if item.room.strip() else "")
             + f", {_teachers_text(database, teachers)}"
             + (f", метка — {db.tag_name(database, tag)}" if tag else ""))
        return created

    return {"ok": True, "created": db.transaction(_apply)}


@router.put("/tags")
def set_lesson_tags(item: schemas.LessonTags, user: Dict[str, Any] = Depends(require_superadmin)):
    """Названия трёх меток уроков («Инф гос», «Инф кружок», «Робототехника») — у всей системы."""
    names = {t.id: (t.name.strip(), t.short.strip()) for t in item.tags}
    if set(names) != set(db.LESSON_TAG_IDS):
        raise bad_request("Нужны все три метки")
    if any(not name or not short for name, short in names.values()):
        raise bad_request("У метки должны быть название и короткая подпись")

    def _apply(database: Dict[str, Any]):
        tags = [{"id": tag_id, "name": names[tag_id][0], "short": names[tag_id][1]} for tag_id in db.LESSON_TAG_IDS]
        if tags == db.lesson_tags(database):
            return db.NO_SAVE
        database["lesson_tags"] = tags
        return tags

    result = db.transaction(_apply)
    return {"ok": True, "lesson_tags": db.lesson_tags(db.load_db()) if result is db.NO_SAVE else result}


@router.put("/bells/{school_id}")
def set_bells(school_id: int, item: schemas.SchoolBells, user: Dict[str, Any] = Depends(require_panel)):
    """Время уроков школы, учебные дни и второе время уроков (bells2, номера 101+). Занятия
    в таблице переезжают на новое время своего урока; занятия «в другое время», совпавшие
    с уроком, встают в таблицу. Закончившиеся занятия — история: урок, которого больше нет,
    им не мешает. Наборы между собой могут накладываться, но одинаковых уроков в них нет."""
    bells = [{"start": b.start, "end": b.end} for b in item.bells]
    _check_bells(bells)
    keep_second = "bells2" not in item.model_fields_set
    second = None
    if item.bells2 is not None:
        name = item.bells2.name.strip()
        if not name:
            raise bad_request("Назовите второе время уроков, например «Детский сад»")
        second = {"name": name, "bells": [{"start": b.start, "end": b.end} for b in item.bells2.bells]}
        _check_bells(second["bells"], f" ({name})")

    def _apply(database: Dict[str, Any]):
        school = school_or_404(database, school_id, user)
        new_second = school.get("bells2") if keep_second else second
        bells2 = (new_second or {}).get("bells") or []
        # Одинаковый урок в обоих наборах — занятие не поймёт, в какую строку таблицы встать
        twin = next((b for b in bells2 if b in bells), None)
        if twin:
            raise bad_request(f"Урок {twin['start']}–{twin['end']} есть и в основном времени, и в «{new_second['name']}» — "
                              "сдвиньте его хотя бы на минуту")
        entries = _school_entries(database, school_id)

        def _bell(lesson: int) -> Optional[Dict[str, str]]:
            bell_list, index = (bells2, lesson - db.BELLS2_FROM - 1) if lesson > db.BELLS2_FROM else (bells, lesson - 1)
            return bell_list[index] if 0 <= index < len(bell_list) else None

        beyond = [e for e in entries if e.get("lesson") and _bell(e["lesson"]) is None]
        live = [e for e in beyond if not _ended(e)]
        if live:
            names = ", ".join(sorted({_class_name(database, e["class_id"]) for e in live}))
            if all(e["lesson"] > db.BELLS2_FROM for e in live):
                old_name = (school.get("bells2") or {}).get("name") or "второе время"
                where = f"после {len(bells2)}-го " if bells2 else ""
                raise bad_request(f"На уроках «{old_name}» {where}стоят занятия ({names}) — сначала уберите их")
            raise bad_request(f"На уроках после {len(bells)}-го стоят занятия ({names}) — сначала уберите их")
        for entry in beyond:
            entry["lesson"] = None

        moved = {e["id"]: _bell(e["lesson"]) for e in entries if e.get("lesson")}
        timed = [dict(e, **moved.get(e["id"], {})) for e in entries]
        for entry in timed:
            if entry["id"] in moved:
                clash = _class_clash(timed, entry["class_id"], entry["weekday"], entry["start"], entry["end"],
                                     domain.entry_bounds(entry), skip_ids=[entry["id"]], user_id=entry.get("user_id"))
                if clash:
                    raise bad_request(f"{_class_name(database, entry['class_id'])}: {_lesson_label(school, entry['lesson'])} "
                                      f"{WEEKDAY_IN[entry['weekday'] - 1]} пересечётся с занятием "
                                      f"{clash['start']}–{clash['end']}")

        before = (school.get("bells"), school.get("days"))
        before_second = school.get("bells2")
        school["bells"] = bells
        school["days"] = item.days
        school["bells2"] = new_second
        for entry in entries:
            if entry["id"] in moved:
                entry.update(moved[entry["id"]])
        if before != (bells, item.days):
            _log(database, school_id, user,
                 f"Время уроков: {len(bells)} {_lessons_word(len(bells))}, "
                 f"первый {bells[0]['start']}–{bells[0]['end']}"
                 + ("; суббота — учебный день" if item.days >= 6 else "; без субботы"))
        if before_second != new_second:
            if new_second:
                first = new_second["bells"][0]
                _log(database, school_id, user,
                     f"Второе время уроков «{new_second['name']}»: {len(bells2)} {_lessons_word(len(bells2))}, "
                     f"первый {first['start']}–{first['end']}")
            else:
                _log(database, school_id, user, f"Второе время уроков «{before_second.get('name', '')}» убрано")
        db.link_schedule_to_bells(database, school_id)
        return {"bells": school["bells"], "days": school["days"], "bells2": school["bells2"]}

    return {"ok": True, **db.transaction(_apply)}


@router.put("/cell")
def set_cell(item: schemas.ScheduleCell, user: Dict[str, Any] = Depends(require_panel)):
    """Ячейка таблицы: поставить класс, заменить его другим, объединить несколько классов
    в один урок или убрать урок. Учителя — переданные, иначе прежние учителя ячейки,
    у пустой ячейки — все учителя школы; у всех классов урока они общие. В ячейке — занятие
    на каждую пару «класс × учитель».
    Пары, которые остаются, сохраняют свои записи (id — к нему привязаны отметки, кабинет, дату
    добавления); сменился учитель — занятие класса переходит к новому учителю на месте. Новые
    пары получают кабинет урока. Один новый класс вместо прежнего — кабинет пустой.

    date — день недели, которую смотрят в таблице (пусто — сегодня). В ячейке — занятия,
    действующие в этот день. Если это будущая неделя, правка действует с этой даты:
    новый класс встаёт с неё, а убранный остаётся до неё (прошлые недели не меняются)."""
    def _apply(database: Dict[str, Any]):
        school = school_or_404(database, item.school_id, user)
        bell = db.bell_at(school, item.lesson)
        if not bell:
            raise bad_request("Такого урока нет во времени уроков школы")
        today = _today()
        day = date.fromisoformat(item.date) if item.date else today
        if item.date and day.isoweekday() != item.weekday:
            raise bad_request("Дата не совпадает с днём недели ячейки")
        since = max(day, today)
        current = [e for e in _cell_entries(database, item.school_id, item.weekday, item.lesson)
                   if _shown_on(e, day)]
        schedule = database.setdefault("schedule", [])
        if item.class_ids is not None:
            wanted_ids = list(dict.fromkeys(item.class_ids))
        else:
            wanted_ids = [] if item.class_id is None else [item.class_id]

        where = f"{WEEKDAY_SHORT[item.weekday - 1]}, {_lesson_label(school, item.lesson)}"

        def _drop(entry: Dict[str, Any]) -> None:
            first = domain.entry_bounds(entry)[0]
            if since > today and (first is None or first < since):
                entry["valid_to"] = (since - timedelta(days=1)).isoformat()
            else:
                schedule.remove(entry)

        if not wanted_ids:
            if not current:
                return db.NO_SAVE
            for entry in current:
                _drop(entry)
            text = f"{where}: убран {_names(database, [e['class_id'] for e in current])}"
            if since > today:
                text += f" с {since.strftime('%d.%m')}"
            _log(database, item.school_id, user, text)
            return {"entries": []}

        for class_id in wanted_ids:
            if class_or_404(database, class_id, user)["school_id"] != item.school_id:
                raise not_found("Класс не найден")
        before_teachers = list(dict.fromkeys(e.get("user_id") for e in current))
        teachers = _teachers_of(database, item, item.school_id,
                                before_teachers if current else _default_teachers(database, item.school_id))
        slots: List[Optional[int]] = list(teachers) or [None]

        # По каждому классу: совпавшие пары остаются, остальные занятия класса переходят
        # к недостающим учителям на месте, лишние уходят, недостающие — новые
        keep: List[Dict[str, Any]] = []
        drop = [e for e in current if e["class_id"] not in wanted_ids]
        create: List[Tuple[int, Optional[int]]] = []
        moved: List[Tuple[Dict[str, Any], Optional[int]]] = []
        for class_id in wanted_ids:
            missing = list(slots)
            spare = []
            for entry in (e for e in current if e["class_id"] == class_id):
                if entry.get("user_id") in missing:
                    missing.remove(entry.get("user_id"))
                    keep.append(entry)
                else:
                    spare.append(entry)
            for entry in spare:
                if missing:
                    moved.append((entry, missing.pop(0)))
                    keep.append(entry)
                else:
                    drop.append(entry)
            create.extend((class_id, teacher) for teacher in missing)
        # Метка урока — общая у всех его занятий
        before_tag = current[0].get("tag") if current else None
        tag = (item.tag if "tag" in item.model_fields_set
               else before_tag if current else _class_default_tag(database, wanted_ids[0]))
        tag_changed = any(e.get("tag") != tag for e in keep)
        if not drop and not create and not moved and not tag_changed:
            return db.NO_SAVE

        valid_from = since.isoformat() if since > today else None
        bounds = (since, None)
        for class_id, teacher in create:
            clash = _class_clash(schedule, class_id, item.weekday, bell["start"], bell["end"], bounds,
                                 skip_ids=[e["id"] for e in current], user_id=teacher)
            if clash:
                raise _clash_error(database, class_id, clash)
        kept_classes = {e["class_id"] for e in keep}
        room = next((e.get("room") for e in current if e["class_id"] in kept_classes and e.get("room")), "")
        before_names = _names(database, dict.fromkeys(e["class_id"] for e in current))
        for entry in drop:
            _drop(entry)
        for entry, teacher in moved:
            entry["user_id"] = teacher
        for class_id, teacher in create:
            entry = {"id": db.next_counted_id(database, "schedule"), "class_id": class_id, "weekday": item.weekday,
                     "start": bell["start"], "end": bell["end"], "room": room, "user_id": teacher,
                     "created_at": db.today(), "lesson": item.lesson, "valid_from": valid_from, "valid_to": None,
                     "tag": tag}
            schedule.append(entry)
            keep.append(entry)
        for entry in keep:
            entry["tag"] = tag
        order = {c: i for i, c in enumerate(wanted_ids)}
        rank = {t: i for i, t in enumerate(slots)}
        keep.sort(key=lambda e: (order[e["class_id"]], rank.get(e.get("user_id"), 0)))
        _stamp(keep, user)
        after_names = _names(database, wanted_ids)
        teachers_changed = {t for t in before_teachers if t is not None} != set(teachers)
        if not current:
            text = f"{where}: поставлен {after_names}, {_teachers_text(database, teachers)}"
            if tag:
                text += f", метка — {db.tag_name(database, tag)}"
        else:
            classes_changed = set(e["class_id"] for e in current) != set(wanted_ids)
            changes = [f"{before_names} → {after_names}"] if classes_changed else []
            if teachers_changed or not (classes_changed or tag != before_tag):
                changes.append(f"учитель {_who(database, before_teachers)} → {_who(database, teachers)}")
            if tag != before_tag:
                changes.append(f"метка {db.tag_name(database, before_tag) or '—'} → {db.tag_name(database, tag) or '—'}")
            head = f"{where}: " if classes_changed else f"{where}, {after_names}: "
            text = head + "; ".join(changes)
        _log(database, item.school_id, user, text)
        return {"entries": keep}

    result = db.transaction(_apply)
    if result is db.NO_SAVE:
        return {"ok": True, "entry": None, "entries": [], "unchanged": True}
    entries = result["entries"]
    return {"ok": True, "entries": entries, "entry": entries[0] if entries else None}


@router.patch("/{entry_id}")
def update_lesson(entry_id: int, item: schemas.ScheduleUpdate, user: Dict[str, Any] = Depends(require_panel)):
    def _apply(database: Dict[str, Any]):
        entry = _entry_or_404(database, entry_id, user)
        cls = db.find_class(database, entry["class_id"])
        before = dict(entry)
        cell = (entry["weekday"], entry.get("lesson"))
        # Партнёры по объединённому уроку — классы той же ячейки в тот же срок
        partners = ([p for p in _cell_entries(database, cls["school_id"], entry["weekday"], entry["lesson"],
                                              skip_id=entry_id)
                     if domain.ranges_overlap(domain.entry_bounds(p), domain.entry_bounds(entry))]
                    if entry.get("lesson") else [])
        # Тот же урок класса у второго учителя (ведут вдвоём): день, время, срок и кабинет — общие
        siblings = [o for o in database["schedule"] if o is not entry and entry.get("user_id") is not None
                    and o.get("user_id") not in (None, entry.get("user_id"))
                    and all(o.get(k) == entry.get(k) for k in db.CO_TEACH_KEYS)]
        if item.weekday is not None:
            entry["weekday"] = item.weekday
        if item.start is not None:
            entry["start"] = item.start
        if item.end is not None:
            entry["end"] = item.end
        _check_time(entry["start"], entry["end"])
        for field in ("valid_from", "valid_to"):
            if field in item.model_fields_set:
                entry[field] = getattr(item, field)
        bounds = domain.entry_bounds(entry)
        _check_dates(bounds)
        if "user_id" in item.model_fields_set:
            entry["user_id"] = _check_teacher(database, item.user_id, cls["school_id"])
            if entry["user_id"] is None and siblings or any(s.get("user_id") == entry["user_id"] for s in siblings):
                raise bad_request("Этот урок уже ведёт другой учитель — уберите это занятие или выберите другого")
        clash = _class_clash(database["schedule"], entry["class_id"], entry["weekday"], entry["start"], entry["end"],
                             bounds, skip_ids=[entry["id"], *(s["id"] for s in siblings)], user_id=entry.get("user_id"))
        if clash:
            raise _clash_error(database, entry["class_id"], clash)
        _place(database, entry, cls["school_id"])
        if item.room is not None:
            entry["room"] = item.room.strip()
        if "tag" in item.model_fields_set:
            entry["tag"] = item.tag
        for sibling in siblings:
            sibling.update({k: entry.get(k) for k in ("weekday", "start", "end", "valid_from", "valid_to",
                                                         "lesson", "room", "tag")})
        partners = [p for p in partners if p not in siblings]
        before_teachers = [before.get("user_id"), *(s.get("user_id") for s in siblings)]
        if "user_ids" in item.model_fields_set and item.user_ids is not None:
            entry, siblings = _set_lesson_teachers(database, entry, siblings, item.user_ids, cls["school_id"])
        # Урок остался в своей ячейке — кабинет у всех занятий урока общий; новый учитель — у занятий
        # других классов с тем же прежним учителем (второй учитель урока остаётся при своих)
        if (entry["weekday"], entry.get("lesson")) == cell:
            for partner in partners:
                if item.room is not None:
                    partner["room"] = entry["room"]
                if "tag" in item.model_fields_set:
                    partner["tag"] = entry.get("tag")
                if "user_id" in item.model_fields_set and partner.get("user_id") == before.get("user_id") \
                        and partner["class_id"] != entry["class_id"] \
                        and not any(p["class_id"] == partner["class_id"] and p.get("user_id") == entry["user_id"]
                                    for p in partners):
                    partner["user_id"] = entry["user_id"]
            shared = item.room is not None or "user_id" in item.model_fields_set or "tag" in item.model_fields_set
            touched = [entry, *partners] if shared else [entry]
        else:
            touched = [entry]
        touched += siblings
        changes = []
        if (before["weekday"], before["start"], before["end"]) != (entry["weekday"], entry["start"], entry["end"]):
            changes.append(f"{WEEKDAY_SHORT[before['weekday'] - 1]} {before['start']}–{before['end']} → "
                           f"{WEEKDAY_SHORT[entry['weekday'] - 1]} {entry['start']}–{entry['end']}")
        if (before.get("room") or "") != (entry.get("room") or ""):
            changes.append(f"кабинет {before.get('room') or '—'} → {entry.get('room') or '—'}")
        if before.get("tag") != entry.get("tag"):
            changes.append(f"метка {db.tag_name(database, before.get('tag')) or '—'} → "
                           f"{db.tag_name(database, entry.get('tag')) or '—'}")
        after_teachers = [e.get("user_id") for e in [entry, *siblings]]
        if set(before_teachers) != set(after_teachers):
            changes.append(f"учитель {_who(database, before_teachers)} → {_who(database, after_teachers)}")
        if changes:
            _stamp(touched, user)
            _log(database, cls["school_id"], user, f"Занятие {cls['name']}: " + "; ".join(changes))
        return entry

    return {"ok": True, "entry": db.transaction(_apply)}


@router.delete("/{entry_id}")
def delete_lesson(entry_id: int, user: Dict[str, Any] = Depends(require_panel)):
    def _apply(database: Dict[str, Any]):
        entry = _entry_or_404(database, entry_id, user)
        cls = db.find_class(database, entry["class_id"])
        database["schedule"] = [e for e in database["schedule"] if e.get("id") != entry_id]
        _log(database, cls["school_id"], user,
             f"Удалено занятие {cls['name']}: {WEEKDAY_SHORT[entry['weekday'] - 1]} {entry['start']}–{entry['end']}")
        return None

    db.transaction(_apply)
    return {"ok": True}

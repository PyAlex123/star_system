"""Хранилище: один JSON-файл.

Писать в него теперь могут одновременно веб-панель и Telegram-бот, поэтому
все операции идут под блокировкой, а запись — атомарная (во временный файл и
переименование), чтобы при обрыве не осталось битого JSON.
"""
import json
import os
import secrets
import string
import tempfile
import logging
import threading
from datetime import datetime
from typing import Any, Callable, Dict, Iterable, List, Optional

from . import config, passwords
from .config import DB_FILE

log = logging.getLogger("stars")

_lock = threading.RLock()

# 2 -> 3: появились школы. Классы стали объектами {id, school_id, name},
#         у ученика вместо названия класса хранится class_id.
# 3 -> 4: вход через сайт. У ученика появились login, password_hash
#         и password_shown (открытый пароль до первой самостоятельной смены).
# 4 -> 5: отзываемые сессии. У ученика появился session_key — он зашит в токен,
#         и смена ключа завершает все выданные ранее сессии. Номера учеников
#         больше не выдаются повторно (settings.last_student_id).
# 5 -> 6: пользователи панели. Вместо одного общего пароля — список users:
#         суперадмин и учителя со своими логинами, паролями и школами.
# 6 -> 7: темы оформления. У школы появилась theme; у урока — id и undone
#         (отменённые начисления); категории призов small/medium/large;
#         у ученика rating_hidden («скрыт из рейтинга»).
# 7 -> 8: расписание (schedule), роль «администрация школы» (school_admin), открытый
#         пароль сотрудника до первой смены (password_shown), автор урока (lesson.user_id),
#         последний заход ученика в кабинет (last_seen).
# 8 -> 9: расписание таблицей. У школы время уроков (bells: [{start, end}], номер урока —
#         место в списке) и учебные дни (days: 5 — Пн–Пт, 6 — с субботой); у занятия —
#         номер урока в таблице (lesson) или None, если оно идёт в другое время.
# 9 -> 10: отметки преподавателей. У школы координаты и радиус (lat, lon, radius_m, address),
#         у сотрудника привязка Telegram, приглашение, язык, согласие, ставка и флажок
#         «ведёт отметки» (checkin_manager), у занятия расписания срок действия
#         (valid_from, valid_to). Сами отметки живут в data/checkin.sqlite.
# 10 -> 11: должности в школах. У сотрудника posts: {"<id школы>": ["director", "head_primary",
#         "head_secondary", "teacher"]}; school_ids и role теперь выводятся из них. Флажок
#         checkin_manager убран: раздел «Отметки» — только у суперадмина.
# 11 -> 12: у сотрудника постоянный код для бота (bot_code) — как у ученика на карточке:
#         QR, ссылка t.me/<бот>?start=inv_<код> или код текстом. Одноразовые приглашения
#         (invite_code, invite_created_at) убраны; привязанный Telegram остаётся.
# 12 -> 13: у школы rewards (участвует ли в системе наград) и self_buy (ученики покупают
#         призы сами); список orders — покупки учеников: звёзды списаны сразу, приз ждёт
#         выдачи (waiting) → выдан (issued) или покупка отменена (cancelled, звёзды вернулись).
# 13 -> 14: у класса кабинет (room) и классный руководитель — учитель школы-партнёра, которого
#         нет в системе (head_name, head_phone); у сотрудника телефон (phone). Пустые строки.
#         У записи урока — посещаемость attendance {"<id ученика>": "absent" | "late" | "excused"}
#         (кто был, не хранится; у старых уроков — {}).
# 14 -> 15: план занятий plans: [{id, class_id, date_from, date_to, lessons, note, created_by,
#         created_at}] — сколько уроков должно пройти у класса за период (периоды одного класса
#         не пересекаются). Номера не повторяются (settings.last_plan_id).
# 15 -> 16: второе время уроков школы bells2: {"name": "Детский сад", "bells": [{start, end}]} или None —
#         например, садовские занятия по 30 минут без перемен рядом со школьными уроками. Номер урока
#         второго времени в занятии — 101, 102, … (BELLS2_FROM + место в списке), ячейка таблицы та же:
#         (школа, день, номер). Наложения со звонками основного времени разрешены.
# 16 -> 17: метки уроков lesson_tags — три вида урока на всю систему ({id: t1–t3, name, short}),
#         названия меняет администратор; у занятия tag: id метки или None. Урок в клетке — общая метка.
# 17 -> 18: детские сады. У школы kind: "school" | "kindergarten" (в «Школах» — отдельным разделом),
#         у класса kindergarten: группа сада внутри школы (нулевка). Садовский урок (domain.is_kindergarten):
#         школа-сад, класс-группа или урок во втором времени уроков — школьные каникулы его не снимают.
# 18 -> 19: администраторы. Учётка с полными правами (role «superadmin») бывает двух видов: суперадмин
#         (owner: true — учётка из .env) и администраторы, которых он заводит (owner: false). Права у них
#         одинаковые; администраторов создаёт, меняет и удаляет только суперадмин.
DB_VERSION = 19

# Метки уроков: ровно три, меняются только названия. short — подпись в узкой клетке таблицы.
LESSON_TAG_IDS = ("t1", "t2", "t3")
DEFAULT_LESSON_TAGS = [
    {"id": "t1", "name": "Инф гос", "short": "Гос"},
    {"id": "t2", "name": "Инф кружок", "short": "Кружок"},
    {"id": "t3", "name": "Робототехника", "short": "Робо"},
]

# Категории призов как в макетах: небольшой, средний, большой
PRIZE_CATEGORIES = ("small", "medium", "large")


def category_by_cost(cost: int) -> str:
    """Категория для старых призов («electronics», «gadgets») — по цене."""
    if cost >= 60:
        return "large"
    if cost >= 40:
        return "medium"
    return "small"

# Поля ученика, которые не покидают сервер даже в панели учителя
SECRET_STUDENT_FIELDS = ("password_hash", "session_key")
# То же для пользователей панели
SECRET_USER_FIELDS = ("password_hash", "session_key")
# Видно только администратору в списке сотрудников: по коду для бота можно
# привязать свой Telegram к чужой карточке сотрудника
# note — заметка администратора о сотруднике (страница сотрудника): самому сотруднику не уходит
ADMIN_ONLY_USER_FIELDS = ("password_shown", "bot_code", "hourly_rate", "note")

# Поля сотрудника для отметок (схема 9). Значения по умолчанию — для миграции и новых записей.
STAFF_CHECKIN_DEFAULTS: Dict[str, Any] = {
    "tg_id": None, "tg_username": None, "tg_bound_at": None, "tg_blocked_at": None,
    "bot_code": None, "lang": "ru", "consent_at": None, "hourly_rate": None,
    # Отмечается ли сотрудник в боте. Уроки и проверки — только у таких. Учителя нового
    # занятия по умолчанию — все учителя школы (school_teachers), администратор — только вручную.
    "checkin_tracked": False,
}
SCHOOL_CHECKIN_DEFAULTS: Dict[str, Any] = {"address": "", "lat": None, "lon": None, "radius_m": 150}
# Класс (схема 14): кабинет и классный руководитель — учитель школы, в систему он не входит.
# Телефон руководителя видят все, у кого класс есть в панели; ученику он не отдаётся.
CLASS_PROFILE_DEFAULTS: Dict[str, Any] = {"room": "", "head_name": "", "head_phone": "", "kindergarten": False}
# Вид школы (схема 18): обычная школа или детский сад
SCHOOL_KINDS = ("school", "kindergarten")
# Сотрудник (схема 14): телефон видят сам сотрудник и администратор; коллегам (staff) — нет.
STAFF_PROFILE_DEFAULTS: Dict[str, Any] = {"phone": ""}
# Система наград в школе (схема 13). rewards=False — школа работает только с расписанием,
# опросами и отметками: звёзд, призов, рейтинга и кабинета ученика у неё нет.
# self_buy — ученик покупает приз в кабинете сам; выдают учителя (orders).
SCHOOL_REWARDS_DEFAULTS: Dict[str, Any] = {"rewards": True, "self_buy": False}
ORDER_WAITING, ORDER_ISSUED, ORDER_CANCELLED = "waiting", "issued", "cancelled"

ROLE_SUPERADMIN = "superadmin"
ROLE_TEACHER = "teacher"
ROLE_SCHOOL_ADMIN = "school_admin"      # директор, завуч: статистика своих школ, оформление, свои призы,
                                         # печать карточек учеников; журнала и звёзд нет
STAFF_ROLES = (ROLE_TEACHER, ROLE_SCHOOL_ADMIN)

# Должности в школе (схема 11). У сотрудника в каждой школе — одна или несколько.
# Руководство (директор, завучи) — права «администрации школы»: оформление, призы школы,
# карточки учеников, расписание. Учитель — журнал, звёзды, опросы этой школы.
# role сотрудника выводится из должностей: «teacher», если хоть где-то учитель.
POST_DIRECTOR = "director"
POST_HEAD_PRIMARY = "head_primary"
POST_HEAD_SECONDARY = "head_secondary"
POST_TEACHER = "teacher"
POSTS = {
    POST_DIRECTOR: "Директор",
    POST_HEAD_PRIMARY: "Завуч начальной школы",
    POST_HEAD_SECONDARY: "Завуч средней школы",
    POST_TEACHER: "Учитель",
}
ADMIN_POSTS = (POST_DIRECTOR, POST_HEAD_PRIMARY, POST_HEAD_SECONDARY)

# Чего администрация школы не видит у учеников: всё, чем можно войти в кабинет ребёнка
LOGIN_FIELDS = ("token", "login", "password_shown", "tg_id", "tg_username", "bound_at", "last_login")

# Алфавит кодов без символов, которые дети путают при ручном вводе (O/0, I/1)
_TOKEN_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"

# Порядок = порядок в сетке выбора у ребёнка: сначала звери, потом сказочные,
# потом техника и космос. Файлы лежат в static/img/avatars/<ключ>.svg
# и рисуются скриптом scripts/make_avatars.py.
AVATAR_PRESETS = [
    "fox", "cat", "panda", "bear", "tiger", "wolf", "koala", "owl",
    "penguin", "frog", "shark", "dino", "dragon", "unicorn", "ghost", "slime",
    "strawberry", "bolt", "robot", "cyborg", "astronaut", "alien", "rocket", "planet",
]

DEFAULT_PRIZES = [
    {"id": 1, "name": "Большой набор «Знаток»", "cost": 70, "category": "large",
     "desc": "999 схем для сборки без пайки",
     "image": "/static/img/prizes/znatok-999.webp", "active": True},
    {"id": 2, "name": "Игровая клавиатура с RGB", "cost": 70, "category": "large",
     "desc": "Механический отклик и подсветка",
     "image": "/static/img/prizes/keyboard-rgb.webp", "active": True},
    {"id": 3, "name": "Стандартный набор «Знаток»", "cost": 50, "category": "medium",
     "desc": "320 увлекательных электронных схем",
     "image": "/static/img/prizes/znatok-320.webp", "active": True},
    {"id": 4, "name": "Набор паяльника", "cost": 50, "category": "medium",
     "desc": "Паяльник с регулировкой, припой и подставка",
     "image": "/static/img/prizes/soldering-kit.webp", "active": True},
    {"id": 5, "name": "Игровая мышь (Logitech / Bloody)", "cost": 50, "category": "medium",
     "desc": "Точный сенсор и программируемые кнопки",
     "image": "/static/img/prizes/gaming-mouse.webp", "active": True},
    {"id": 6, "name": "Набор датчиков для Arduino", "cost": 30, "category": "small",
     "desc": "Модули света, звука, расстояния и температуры",
     "image": "/static/img/prizes/arduino-sensors.webp", "active": True},
    {"id": 7, "name": "Игровые наушники / Коврик XXL", "cost": 30, "category": "small",
     "desc": "Полноразмерная гарнитура или большой коврик",
     "image": "/static/img/prizes/headset-mousepad.webp", "active": True},
    {"id": 8, "name": "Набор светодиодов / Брелок", "cost": 12, "category": "small",
     "desc": "Быстрый приз за активность на уроках",
     "image": "/static/img/prizes/led-kit.webp", "active": True},
]

DEFAULT_DB: Dict[str, Any] = {
    "version": DB_VERSION,
    "schools": [{"id": 1, "name": "Наша школа", "theme": "notebook", "kind": "school"}],
    "classes": [
        {"id": 1, "school_id": 1, "name": "5-А", **CLASS_PROFILE_DEFAULTS},
        {"id": 2, "school_id": 1, "name": "5-Б", **CLASS_PROFILE_DEFAULTS},
        {"id": 3, "school_id": 1, "name": "6-А", **CLASS_PROFILE_DEFAULTS},
    ],
    "prizes": DEFAULT_PRIZES,
    "students": [
        {"id": 101, "class_id": 1, "name": "Иванов Артём", "total_stars": 34,
         "history": [{"date": "2026-11-10", "delta": 4, "reason": "Активность на уроке"}]},
        {"id": 102, "class_id": 1, "name": "Петрова София", "total_stars": 52,
         "history": [{"date": "2026-11-10", "delta": 5, "reason": "Сборка схемы без ошибок"}]},
        {"id": 103, "class_id": 2, "name": "Каримов Тимур", "total_stars": 72,
         "history": [{"date": "2026-11-12", "delta": 5, "reason": "Победа в мини-олимпиаде"}]},
        {"id": 104, "class_id": 3, "name": "Ахмедова Малика", "total_stars": 18,
         "history": [{"date": "2026-11-14", "delta": 3, "reason": "Домашнее задание и ответы"}]},
    ],
    "lessons": [],
    "schedule": [],
    "orders": [],
    "plans": [],
    "lesson_tags": [dict(t) for t in DEFAULT_LESSON_TAGS],
    "settings": {},
}


def lesson_tags(db: Dict[str, Any]) -> List[Dict[str, str]]:
    """Метки уроков: три, в порядке t1–t3 (у старой базы — по умолчанию)."""
    own = {t.get("id"): t for t in db.get("lesson_tags") or []}
    return [{**default, **own.get(default["id"], {})} for default in DEFAULT_LESSON_TAGS]


def tag_name(db: Dict[str, Any], tag: Optional[str]) -> str:
    return next((t["name"] for t in lesson_tags(db) if t["id"] == tag), "")


class _NoSave:
    """Маркер «ничего не менялось, записывать файл не нужно»."""
    __slots__ = ()


NO_SAVE = _NoSave()


def new_token(existing: Optional[set] = None) -> str:
    """Короткий код для QR-карточки: 8 символов, уникальный в пределах базы."""
    existing = existing or set()
    while True:
        token = "".join(secrets.choice(_TOKEN_ALPHABET) for _ in range(8))
        if token not in existing:
            return token


def all_codes(db: Dict[str, Any]) -> set:
    """Коды для бота, уже занятые учениками и сотрудниками: код, присланный боту текстом,
    должен указывать на одного человека."""
    return ({s.get("token") for s in db.get("students", [])}
            | {u.get("bot_code") for u in db.get("users", [])}) - {None, ""}


def new_staff_code(db: Dict[str, Any]) -> str:
    """Код сотрудника для бота — как у ученика: 8 символов без O/0 и I/1."""
    return new_token(all_codes(db))


def normalize_code(code: Optional[str]) -> str:
    """Код с карточки так, как его могли набрать: «abcd 2345», «ABCD-2345»."""
    return "".join(ch for ch in (code or "") if ch.isalnum()).upper()


def find_by_staff_code(db: Dict[str, Any], code: Optional[str]) -> Optional[Dict[str, Any]]:
    wanted = normalize_code(code)
    if not wanted:
        return None
    return next((u for u in db.get("users", []) if (u.get("bot_code") or "").upper() == wanted), None)


def new_session_key() -> str:
    return secrets.token_urlsafe(12)


def rotate_session(student: Dict[str, Any]) -> None:
    """Завершает все сессии ученика: старые токены перестают совпадать с ключом.

    Вызывается при сбросе пароля, новом коде карточки, отвязке Telegram и выходе.
    """
    student["session_key"] = new_session_key()


def clear_telegram(student: Dict[str, Any]) -> None:
    """Открепляет Telegram-аккаунт от ученика."""
    student["tg_id"] = None
    student["tg_username"] = None
    student["bound_at"] = None


def public_student(student: Dict[str, Any]) -> Dict[str, Any]:
    """Запись ученика для ответа API — без хеша пароля и ключа сессии."""
    return {k: v for k, v in student.items() if k not in SECRET_STUDENT_FIELDS}


def public_user(user: Dict[str, Any], with_password: bool = False) -> Dict[str, Any]:
    """Пользователь панели для ответа API — без хеша пароля и ключа сессии.
    Открытый пароль (до первой смены) — только в списке сотрудников у администратора."""
    hidden = SECRET_USER_FIELDS + (() if with_password else ADMIN_ONLY_USER_FIELDS)
    return {k: v for k, v in user.items() if k not in hidden}


def telegram_login(database: Dict[str, Any]) -> bool:
    """Вход учеников через Telegram-бота включён (по умолчанию да). Пока бот недоступен,
    администратор выключает его: карточки печатаются с QR на страницу входа сайта."""
    return database.get("settings", {}).get("telegram_login", True) is not False


def rewards_on(school: Optional[Dict[str, Any]]) -> bool:
    """Школа участвует в системе наград (по умолчанию да)."""
    return bool(school) and school.get("rewards", True) is not False


def self_buy_on(school: Optional[Dict[str, Any]]) -> bool:
    """Ученики этой школы покупают призы сами. Без системы наград — нет."""
    return rewards_on(school) and school.get("self_buy") is True


def school_of_student(database: Dict[str, Any], student: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    cls = find_class(database, (student or {}).get("class_id"))
    return find_school(database, cls["school_id"]) if cls else None


def drop_orders_of(database: Dict[str, Any], student_ids) -> None:
    """Ученики удалены — их покупки тоже: выдавать некому."""
    gone = set(student_ids)
    if gone and database.get("orders"):
        database["orders"] = [o for o in database["orders"] if o.get("student_id") not in gone]


def drop_plans_of(database: Dict[str, Any], class_ids) -> None:
    """Классы удалены — их план занятий тоже."""
    gone = set(class_ids)
    if gone and database.get("plans"):
        database["plans"] = [p for p in database["plans"] if p.get("class_id") not in gone]


def is_superadmin(user: Optional[Dict[str, Any]]) -> bool:
    """Полные права: суперадмин и администраторы (схема 19) — роль у них одна."""
    return bool(user) and user.get("role") == ROLE_SUPERADMIN


def is_owner(user: Optional[Dict[str, Any]]) -> bool:
    """Суперадмин — главная учётка: только он заводит и меняет администраторов.
    Нет флага — обычный администратор (безопасно по умолчанию)."""
    return is_superadmin(user) and (user or {}).get("owner") is True


def can_manage_user(actor: Optional[Dict[str, Any]], target: Optional[Dict[str, Any]]) -> bool:
    """Менять учётку (пароль, имя, код для бота, Telegram, фото, удаление): администратора —
    только суперадмин, сотрудника — суперадмин и администраторы."""
    if is_superadmin(target):
        return is_owner(actor)
    return is_superadmin(actor)


# ── Должности ────────────────────────────────────────────────────────────────

def clean_posts(posts: Optional[Dict[Any, Any]]) -> Dict[str, List[str]]:
    """{школа: должности} — ключи строкой (так их хранит JSON), должности без повторов,
    в порядке POSTS, неизвестные отброшены; школа без должностей — не школа сотрудника."""
    result: Dict[str, List[str]] = {}
    for key, values in (posts or {}).items():
        try:
            school_id = int(key)
        except (TypeError, ValueError):
            continue
        chosen = [p for p in POSTS if p in set(values or [])]
        if chosen:
            result[str(school_id)] = chosen
    return dict(sorted(result.items(), key=lambda kv: int(kv[0])))


def posts_from_role(role: Optional[str], school_ids) -> Dict[str, List[str]]:
    """Должности для старой записи (до схемы 11): учитель — «учитель» во всех своих школах,
    администрация школы — «директор» (поправить можно в разделе «Школы»)."""
    post = POST_DIRECTOR if role == ROLE_SCHOOL_ADMIN else POST_TEACHER
    return {str(sid): [post] for sid in sorted(set(school_ids or []))}


def set_posts(user: Dict[str, Any], posts: Optional[Dict[Any, Any]]) -> None:
    """Записать должности. school_ids и role — вычисляются из них: их читает остальной код."""
    if is_superadmin(user):
        user["posts"] = {}
        return
    clean = clean_posts(posts)
    user["posts"] = clean
    user["school_ids"] = sorted(int(k) for k in clean)
    if clean:
        teaches = any(POST_TEACHER in values for values in clean.values())
        user["role"] = ROLE_TEACHER if teaches else ROLE_SCHOOL_ADMIN


def posts_in(user: Optional[Dict[str, Any]], school_id: Optional[int]) -> List[str]:
    if not user or school_id is None:
        return []
    return list((user.get("posts") or {}).get(str(school_id)) or [])


def teaches_in(user: Optional[Dict[str, Any]], school_id: Optional[int]) -> bool:
    """Учитель в этой школе: журнал, звёзды, опросы. Суперадмину можно всё."""
    return is_superadmin(user) or POST_TEACHER in posts_in(user, school_id)


def school_teachers(db: Dict[str, Any], school_id: Optional[int]) -> List[Dict[str, Any]]:
    """Учителя школы по должности (без суперадмина), по имени. Они — учителя нового урока
    в расписании по умолчанию: обычно учитель один, двое ведут урок вместе."""
    return sorted((u for u in db.get("users", []) if not is_superadmin(u) and POST_TEACHER in posts_in(u, school_id)),
                  key=lambda u: ((u.get("name") or "").lower(), u.get("id", 0)))


CO_TEACH_KEYS = ("class_id", "weekday", "start", "end", "valid_from", "valid_to")


def class_lessons(entries: Iterable[Dict[str, Any]]) -> List[List[Dict[str, Any]]]:
    """Занятия, сгруппированные по урокам класса: урок вдвоём — два занятия (по учителю, тот же
    класс, день, время и срок), а для класса и ученика это один урок. Порядок — по первому занятию."""
    groups: List[List[Dict[str, Any]]] = []
    by_key: Dict[Any, List[List[Dict[str, Any]]]] = {}
    for entry in entries:
        key = tuple(entry.get(k) for k in CO_TEACH_KEYS)
        user = entry.get("user_id")
        group = next((g for g in by_key.get(key, []) if user is not None
                      and all(e.get("user_id") not in (None, user) for e in g)), None)
        if group is None:
            group = []
            groups.append(group)
            by_key.setdefault(key, []).append(group)
        group.append(entry)
    return groups


def unassign_teacher(db: Dict[str, Any], entries: List[Dict[str, Any]]) -> None:
    """Снять учителя с занятий. Урок класса в то же время ведёт ещё кто-то (вдвоём) — занятие
    этого учителя уходит целиком; иначе занятие остаётся без учителя."""
    schedule = db.get("schedule", [])
    gone = set()
    for entry in entries:
        shared = any(other is not entry and other.get("id") not in gone
                     and other.get("user_id") not in (None, entry.get("user_id"))
                     and all(other.get(k) == entry.get(k) for k in CO_TEACH_KEYS)
                     for other in schedule)
        if shared:
            gone.add(entry.get("id"))
        else:
            entry["user_id"] = None
    if gone:
        db["schedule"] = [e for e in schedule if e.get("id") not in gone]


def manages(user: Optional[Dict[str, Any]], school_id: Optional[int]) -> bool:
    """Руководство этой школы (директор, завуч): оформление, призы школы, карточки."""
    return is_superadmin(user) or any(p in ADMIN_POSTS for p in posts_in(user, school_id))


def teach_school_ids(user: Optional[Dict[str, Any]]) -> set:
    return {int(k) for k, v in ((user or {}).get("posts") or {}).items() if POST_TEACHER in v}


def manage_school_ids(user: Optional[Dict[str, Any]]) -> set:
    return {int(k) for k, v in ((user or {}).get("posts") or {}).items() if any(p in ADMIN_POSTS for p in v)}


def drop_school_posts(database: Dict[str, Any], school_id: int) -> None:
    """Школа удалена — её должности у сотрудников тоже."""
    for user in database.get("users", []):
        if str(school_id) in (user.get("posts") or {}):
            set_posts(user, {k: v for k, v in user["posts"].items() if k != str(school_id)})
        elif school_id in (user.get("school_ids") or []):
            user["school_ids"] = [i for i in user["school_ids"] if i != school_id]


def is_school_admin(user: Optional[Dict[str, Any]]) -> bool:
    """Только руководство — ни в одной школе не ведёт уроки."""
    return bool(user) and user.get("role") == ROLE_SCHOOL_ADMIN


def can_edit(user: Optional[Dict[str, Any]]) -> bool:
    """Журнал: администратор и тот, кто хоть в одной школе учитель (какой школы — проверяют
    помощники в routers/common.py по должности в ней)."""
    return bool(user) and user.get("role") in (ROLE_SUPERADMIN, ROLE_TEACHER)


def prize_for_school(prize: Dict[str, Any], school_ids) -> bool:
    """Приз виден школе: общий (school_id нет — добавил администратор системы)
    или добавлен администрацией этой школы."""
    owner = prize.get("school_id")
    return owner is None or owner in school_ids


def can_manage_checkins(user: Optional[Dict[str, Any]]) -> bool:
    """Раздел «Отметки» (приход, опоздания, часы и деньги всех школ) — только суперадмин."""
    return is_superadmin(user)


def allowed_school_ids(db: Dict[str, Any], user: Optional[Dict[str, Any]]) -> set:
    """Школы, которые видит пользователь. Суперадмину — все."""
    if user is None or is_superadmin(user):
        return {s["id"] for s in db.get("schools", [])}
    return set(user.get("school_ids") or [])


def public_state(db: Dict[str, Any], user: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """База для панели — без хешей паролей и ключей сессий и без чужих школ.

    Учитель получает только свои школы, их классы, учеников, уроки и расписание.
    Администрация школы — то же, но без данных для входа учеников.
    Суперадмину вдобавок приходит список пользователей панели с паролями до первой смены.
    """
    copy = json.loads(json.dumps(db))
    schools = allowed_school_ids(copy, user)
    copy["schools"] = [s for s in copy.get("schools", []) if s["id"] in schools]
    copy["classes"] = [c for c in copy.get("classes", []) if c["school_id"] in schools]
    class_ids = {c["id"] for c in copy["classes"]}
    copy["students"] = [public_student(s) for s in copy.get("students", [])
                        if s.get("class_id") in class_ids]
    if user is not None and not is_superadmin(user):
        # Данные для входа учеников — только там, где человек учитель; руководству — нет
        teach = {c["id"] for c in copy["classes"] if c["school_id"] in teach_school_ids(user)}
        copy["students"] = [s if s.get("class_id") in teach else {k: v for k, v in s.items() if k not in LOGIN_FIELDS}
                            for s in copy["students"]]
    copy["lessons"] = [lesson for lesson in copy.get("lessons", [])
                       if lesson.get("class_id") in class_ids]
    copy["schedule"] = [e for e in copy.get("schedule", []) if e.get("class_id") in class_ids]
    copy["plans"] = [p for p in copy.get("plans", []) if p.get("class_id") in class_ids]
    copy["prizes"] = [p for p in copy.get("prizes", []) if prize_for_school(p, schools)]
    # Журнал изменений расписания — своих школ, последние 200
    copy["schedule_log"] = [r for r in copy.get("schedule_log", []) if r.get("school_id") in schools][:200]
    # Покупки учеников — тем, кто выдаёт призы: учителям этих школ и администратору.
    # Все ожидающие выдачи и 100 последних закрытых.
    give = {s["id"] for s in copy["schools"]} if user is None or is_superadmin(user) else teach_school_ids(user)
    give_classes = {c["id"] for c in copy["classes"] if c["school_id"] in give}
    give_students = {s["id"] for s in copy["students"] if s.get("class_id") in give_classes}
    orders = [o for o in copy.get("orders", []) if o.get("student_id") in give_students]
    copy["orders"] = ([o for o in orders if o.get("status") == ORDER_WAITING] +
                      [o for o in orders if o.get("status") != ORDER_WAITING][:100])
    users = copy.pop("users", [])
    copy["telegram_login"] = telegram_login(db)
    # Имя бота — для ссылки сотрудника в бот (t.me/<бот>?start=inv_<код>) в окне сотрудника
    copy["bot_username"] = config.BOT_USERNAME or None
    copy.pop("settings", None)
    if user is not None:
        copy["me"] = public_user(user)
        if is_superadmin(user):
            # Пароли и коды для бота администраторов — только суперадмину: по коду можно
            # привязать свой Telegram к чужой учётке и войти в неё. Себя — полностью.
            copy["users"] = [public_user(u, with_password=can_manage_user(user, u) or u["id"] == user["id"])
                             for u in users]
        else:
            # Коллеги по школам — только имена: для расписания и статистики по учителям
            mine = allowed_school_ids(db, user)
            copy["staff"] = [{"id": u["id"], "name": u.get("name", ""), "role": u.get("role"),
                              "avatar": u.get("avatar"),
                              "posts": {k: v for k, v in (u.get("posts") or {}).items() if int(k) in mine}}
                             for u in users if is_superadmin(u) or mine & set(u.get("school_ids") or [])]
    return copy


# ── Пользователи панели ──────────────────────────────────────────────────────

def find_user(db: Dict[str, Any], user_id: int) -> Optional[Dict[str, Any]]:
    return next((u for u in db.get("users", []) if u["id"] == user_id), None)


def find_user_by_login(db: Dict[str, Any], login: str) -> Optional[Dict[str, Any]]:
    wanted = passwords.normalize_login(login)
    if not wanted:
        return None
    return next((u for u in db.get("users", []) if u.get("login") == wanted), None)


def find_user_by_tg(db: Dict[str, Any], tg_id: Optional[int]) -> Optional[Dict[str, Any]]:
    """Сотрудник, чей Telegram привязан кодом с карточки сотрудника."""
    if not tg_id:
        return None
    return next((u for u in db.get("users", []) if u.get("tg_id") == tg_id), None)


def make_user(db: Dict[str, Any], login: str, name: str, role: str,
              password: str, school_ids: Optional[list] = None, show_password: bool = True,
              posts: Optional[Dict[Any, Any]] = None, owner: bool = False) -> Dict[str, Any]:
    """Новый пользователь панели. Пароль сотрудника и администратора, созданного в панели,
    виден суперадмину до первой смены; пароли из .env в базу открытым текстом не пишем.
    Должности: posts, а если их нет — из role и school_ids (как раньше).
    owner — суперадмин (только учётка из .env)."""
    user = {
        "id": next_counted_id(db, "users"),
        "login": passwords.normalize_login(login),
        "name": name,
        "role": role,
        "school_ids": sorted(set(school_ids or [])),
        "password_hash": passwords.hash_password(password),
        "password_shown": password if show_password and not owner else None,
        "avatar": None,                  # {"type": "photo", "value": адрес} или None — инициалы
        "session_key": new_session_key(),
        "created_at": now_iso(),
        **json.loads(json.dumps(STAFF_CHECKIN_DEFAULTS)),
        **STAFF_PROFILE_DEFAULTS,
    }
    if role == ROLE_SUPERADMIN:
        user["owner"] = owner
    user["bot_code"] = new_staff_code(db)
    set_posts(user, posts if posts is not None else posts_from_role(role, school_ids))
    db["users"].append(user)
    return user


def _bootstrap_users(db: Dict[str, Any]) -> bool:
    """Первый запуск после обновления: суперадмин и учитель из .env.

    Учитель сразу получает все существующие школы — он работал с ними и раньше.
    """
    if db.get("users"):
        return False
    db["users"] = []
    make_user(db, config.ADMIN_LOGIN, "Администратор", ROLE_SUPERADMIN, config.ADMIN_PASSWORD,
              show_password=False, owner=True)
    if config.TEACHER_LOGIN != config.ADMIN_LOGIN:
        make_user(db, config.TEACHER_LOGIN, "Учитель", ROLE_TEACHER, config.TEACHER_PASSWORD,
                  [s["id"] for s in db.get("schools", [])], show_password=False)
    log.warning("Созданы пользователи панели: %s (суперадмин), %s (учитель)",
                config.ADMIN_LOGIN, config.TEACHER_LOGIN)
    if config.ADMIN_PASSWORD_IS_FALLBACK:
        log.warning("ADMIN_PASSWORD не задан: у суперадмина пока пароль учителя. "
                    "Смените его в панели.")
    return True


# ── Время уроков школы ───────────────────────────────────────────────────────

SCHOOL_DAYS = (5, 6)      # Пн–Пт или Пн–Сб
MAX_BELLS = 12


def _hhmm(minutes: int) -> str:
    return f"{minutes // 60:02d}:{minutes % 60:02d}"


def kindergarten_bells() -> List[Dict[str, str]]:
    """Время занятий нового детского сада: 5 занятий с 09:30 по 30 минут, без перемен."""
    first, length = 9 * 60 + 30, 30
    return [{"start": _hhmm(first + i * length), "end": _hhmm(first + (i + 1) * length)} for i in range(5)]


def default_bells() -> List[Dict[str, str]]:
    """Время уроков новой школы: 7 уроков с 08:00, по 45 минут, перемены по 10."""
    first, length, pause = 8 * 60, 45, 10
    return [{"start": _hhmm(first + i * (length + pause)), "end": _hhmm(first + i * (length + pause) + length)}
            for i in range(7)]


BELLS2_FROM = 100          # номера уроков второго времени: 101, 102, …


def school_bells(school: Optional[Dict[str, Any]]) -> List[Dict[str, str]]:
    return (school or {}).get("bells") or default_bells()


def school_bells2(school: Optional[Dict[str, Any]]) -> List[Dict[str, str]]:
    """Звонки второго времени уроков школы; нет его — пустой список."""
    return list(((school or {}).get("bells2") or {}).get("bells") or [])


def bell_at(school: Optional[Dict[str, Any]], lesson: Optional[int]) -> Optional[Dict[str, str]]:
    """Звонок по номеру урока из любого набора: 1–12 — основное время, 101–112 — второе."""
    if not lesson:
        return None
    bells, index = (school_bells2(school), lesson - BELLS2_FROM - 1) if lesson > BELLS2_FROM \
        else (school_bells(school), lesson - 1)
    return bells[index] if 0 <= index < len(bells) else None


def bell_number(bells: List[Dict[str, str]], start: str, end: str) -> Optional[int]:
    """Номер урока (с 1), время которого точно совпадает с занятием; иначе None."""
    return next((n for n, bell in enumerate(bells, 1) if bell["start"] == start and bell["end"] == end), None)


def school_bell_number(school: Optional[Dict[str, Any]], start: str, end: str) -> Optional[int]:
    """Номер урока школы с этим временем: сначала основное время, потом второе (101+)."""
    number = bell_number(school_bells(school), start, end)
    if number is None:
        second = bell_number(school_bells2(school), start, end)
        number = BELLS2_FROM + second if second else None
    return number


def class_school_ids(db: Dict[str, Any]) -> Dict[int, int]:
    return {c["id"]: c["school_id"] for c in db.get("classes", [])}


def link_schedule_to_bells(db: Dict[str, Any], school_id: Optional[int] = None) -> bool:
    """Занятиям «в другое время», чьё время совпало с уроком школы, — место в таблице,
    если эта ячейка (день + номер урока) в школе ещё свободна. Занятия того же класса
    у других учителей (урок ведут вдвоём) встают в ту же ячейку. Возвращает True, если что-то
    привязалось."""
    schools = {s["id"]: s for s in db.get("schools", [])}
    owner = class_school_ids(db)
    taken = {(owner.get(e["class_id"]), e["weekday"], e["lesson"]) for e in db.get("schedule", [])
             if e.get("lesson")}
    linked: Dict[Any, int] = {}             # ячейка, занятая в этом проходе → её класс
    changed = False
    for entry in db.get("schedule", []):
        sid = owner.get(entry.get("class_id"))
        if entry.get("lesson") or sid is None or (school_id is not None and sid != school_id):
            continue
        number = school_bell_number(schools.get(sid), entry["start"], entry["end"])
        key = (sid, entry["weekday"], number)
        if number and (key not in taken or linked.get(key) == entry["class_id"]):
            entry["lesson"] = number
            taken.add(key)
            linked.setdefault(key, entry["class_id"])
            changed = True
    return changed


def default_avatar(student_id: int) -> Dict[str, str]:
    """Пока ребёнок не выбрал аватар — выдаём стабильный пресет по его id."""
    return {"type": "preset", "value": AVATAR_PRESETS[student_id % len(AVATAR_PRESETS)]}


def next_id(items: Any) -> int:
    return max((int(i.get("id", 0)) for i in items), default=0) + 1


# Номера, которые нельзя выдавать повторно: к ним привязаны отметки и уроки
# в data/checkin.sqlite. Иначе новый сотрудник унаследовал бы чужие опоздания.
COUNTED_IDS = {"users": "last_user_id", "schools": "last_school_id", "schedule": "last_schedule_id",
               "orders": "last_order_id", "plans": "last_plan_id"}


def next_counted_id(db: Dict[str, Any], collection: str) -> int:
    settings = db.setdefault("settings", {})
    key = COUNTED_IDS[collection]
    new_id = max(next_id(db.get(collection, [])) - 1, int(settings.get(key, 0))) + 1
    settings[key] = new_id
    return new_id


def _migrate_to_schools(db: Dict[str, Any]) -> bool:
    """Переход со схемы 2 на 3: плоский список классов -> школы и классы с id.

    Все существующие классы попадают в одну школу, название берётся из .env.
    Запускается один раз; на уже новой базе ничего не делает.
    """
    changed = False

    if "schools" not in db:
        db["schools"] = []
        changed = True

    classes = db.get("classes") or []
    old_style = any(isinstance(c, str) for c in classes)

    if not old_style and db["schools"]:
        return changed

    # Школа по умолчанию — в неё переедет всё, что было
    if not db["schools"]:
        from .config import SCHOOL_NAME
        db["schools"] = [{"id": 1, "name": SCHOOL_NAME or "Наша школа"}]
        changed = True

    school_id = db["schools"][0]["id"]

    if old_style:
        converted = []
        by_name: Dict[str, int] = {}
        for index, name in enumerate(classes, start=1):
            if not isinstance(name, str):
                converted.append(name)
                by_name[name.get("name", "")] = name.get("id", index)
                continue
            converted.append({"id": index, "school_id": school_id, "name": name})
            by_name[name] = index
        db["classes"] = converted
        changed = True

        # Переносим учеников: class_name -> class_id
        for student in db.get("students", []):
            if "class_id" in student:
                continue
            name = student.pop("class_name", "")
            if name not in by_name:
                by_name[name] = next_id(db["classes"])
                db["classes"].append({"id": by_name[name], "school_id": school_id, "name": name})
            student["class_id"] = by_name[name]
            changed = True

        # В истории уроков тоже было название класса
        for lesson in db.get("lessons", []):
            if "class_id" not in lesson and "class_name" in lesson:
                lesson["class_id"] = by_name.get(lesson["class_name"])
                changed = True

    # Классы без школы прибиваем к первой
    for cls in db["classes"]:
        if isinstance(cls, dict) and not cls.get("school_id"):
            cls["school_id"] = school_id
            changed = True

    return changed


def migrate(db: Dict[str, Any]) -> bool:
    """Дописывает недостающие поля. Идемпотентна.

    Возвращает True, если что-то изменилось и базу нужно сохранить.
    """
    changed = False

    if db.get("version") != DB_VERSION:
        db["version"] = DB_VERSION
        changed = True

    if _migrate_to_schools(db):
        changed = True

    if _bootstrap_users(db):
        changed = True

    for key, default in (("classes", []), ("students", []), ("lessons", []), ("schedule", []),
                         ("orders", []), ("plans", []), ("settings", {})):
        if key not in db:
            db[key] = default
            changed = True

    if not db.get("prizes"):
        db["prizes"] = json.loads(json.dumps(DEFAULT_PRIZES))
        changed = True

    for prize in db["prizes"]:
        if "image" not in prize:
            match = next((p for p in DEFAULT_PRIZES if p["id"] == prize.get("id")), None)
            prize["image"] = match["image"] if match else ""
            changed = True
        if "active" not in prize:
            prize["active"] = True
            changed = True
        if prize.get("category") not in PRIZE_CATEGORIES:
            prize["category"] = category_by_cost(int(prize.get("cost") or 0))
            changed = True

    from .themes import clean_theme, DEFAULT_THEME
    for school in db["schools"]:
        if not clean_theme(school.get("theme")):
            school["theme"] = DEFAULT_THEME
            changed = True
        if not school.get("bells"):
            school["bells"] = default_bells()
            changed = True
        if school.get("days") not in SCHOOL_DAYS:
            school["days"] = SCHOOL_DAYS[0]
            changed = True
        if "bells2" not in school:                     # схема 16: второго времени уроков нет
            school["bells2"] = None
            changed = True
        if school.get("kind") not in SCHOOL_KINDS:     # схема 18: детские сады
            school["kind"] = "school"
            changed = True
        for field, default in {**SCHOOL_CHECKIN_DEFAULTS, **SCHOOL_REWARDS_DEFAULTS}.items():
            if field not in school:
                school[field] = default
                changed = True

    # Схема 14: у класса кабинет и классный руководитель
    for cls in db["classes"]:
        for field, default in CLASS_PROFILE_DEFAULTS.items():
            if field not in cls:
                cls[field] = default
                changed = True

    # Расписание таблицей: занятие, совпавшее по времени с уроком школы, встаёт в его ячейку
    fresh = [e for e in db["schedule"] if "lesson" not in e]
    for entry in fresh:
        entry["lesson"] = None
    if fresh:
        link_schedule_to_bells(db)
        changed = True

    for user in db.get("users", []):
        for field, default in {**STAFF_CHECKIN_DEFAULTS, **STAFF_PROFILE_DEFAULTS}.items():
            if field not in user:
                user[field] = default
                changed = True
        # Схема 11: должности в школах вместо одной роли на все школы
        if "posts" not in user:
            set_posts(user, posts_from_role(user.get("role"), user.get("school_ids")))
            changed = True
        if "checkin_manager" in user:
            user.pop("checkin_manager")
            changed = True
        # Схема 12: постоянный код для бота вместо одноразового приглашения
        for field in ("invite_code", "invite_created_at"):
            if field in user:
                user.pop(field)
                changed = True
        if not user.get("bot_code"):
            user["bot_code"] = new_staff_code(db)
            changed = True
        # Схема 19: до неё учётка с полными правами была одна — из .env; она и есть суперадмин
        if is_superadmin(user) and "owner" not in user:
            user["owner"] = True
            changed = True

    # Срок действия занятия. valid_from = None — «с того дня, как внесли» (created_at).
    # Схема 17: метка урока (tag) — пока без метки
    for entry in db["schedule"]:
        for field in ("valid_from", "valid_to", "tag"):
            if field not in entry:
                entry[field] = None
                changed = True
    if "lesson_tags" not in db:
        db["lesson_tags"] = [dict(t) for t in DEFAULT_LESSON_TAGS]
        changed = True

    for collection, key in COUNTED_IDS.items():
        highest = max((int(i.get("id", 0)) for i in db.get(collection, [])), default=0)
        if int(db["settings"].get(key, 0)) < highest:
            db["settings"][key] = highest
            changed = True

    # Урокам — постоянный номер: по нему учитель отменяет ошибочное начисление
    settings = db["settings"]
    last_lesson = max([settings.get("last_lesson_id", 0)] +
                      [int(lesson.get("id") or 0) for lesson in db["lessons"]])
    for lesson in reversed(db["lessons"]):      # новые сверху — номера по порядку проведения
        if not lesson.get("id"):
            last_lesson += 1
            lesson["id"] = last_lesson
            changed = True
        if "undone" not in lesson:
            lesson["undone"] = {}
            changed = True
        if "attendance" not in lesson:
            lesson["attendance"] = {}
            changed = True
    if settings.get("last_lesson_id", 0) != last_lesson:
        settings["last_lesson_id"] = last_lesson
        changed = True

    tokens = {s["token"] for s in db["students"] if s.get("token")}
    logins = {s["login"] for s in db["students"] if s.get("login")}
    for student in db["students"]:
        if not student.get("token"):
            token = new_token(tokens)
            tokens.add(token)
            student["token"] = token
            changed = True

        # Вход через сайт: логин и пароль выдаются каждому, даже если класс
        # пользуется Telegram. Так ребёнок без аккаунта не остаётся за бортом.
        if not student.get("login"):
            login = passwords.suggest_login(student.get("name", ""), logins)
            logins.add(login)
            student["login"] = login
            changed = True
        if not student.get("password_hash"):
            passwords.set_credentials(student)
            changed = True
        if "password_shown" not in student:
            student["password_shown"] = None
            changed = True
        if not student.get("session_key"):
            student["session_key"] = new_session_key()
            changed = True
        for field, default in (("tg_id", None), ("tg_username", None), ("bound_at", None)):
            if field not in student:
                student[field] = default
                changed = True
        if not student.get("avatar"):
            student["avatar"] = default_avatar(student["id"])
            changed = True
        if "history" not in student:
            student["history"] = []
            changed = True

    # Счётчик номеров: удалённый ученик не освобождает свой номер
    highest = max((s["id"] for s in db["students"]), default=100)
    if db["settings"].get("last_student_id", 0) < highest:
        db["settings"]["last_student_id"] = highest
        changed = True

    return changed


def _write(data: Dict[str, Any]) -> None:
    """Атомарная запись: во временный файл рядом, затем os.replace."""
    DB_FILE.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_path = tempfile.mkstemp(dir=str(DB_FILE.parent), prefix=".stars_db_", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(data, fh, ensure_ascii=False, indent=2)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp_path, DB_FILE)
    except Exception:
        if os.path.exists(tmp_path):
            os.unlink(tmp_path)
        raise


def load_db() -> Dict[str, Any]:
    with _lock:
        if not DB_FILE.exists():
            data = json.loads(json.dumps(DEFAULT_DB))
            migrate(data)
            _write(data)
            return data

        with open(DB_FILE, "r", encoding="utf-8") as fh:
            data = json.load(fh)

        if migrate(data):
            _write(data)
        return data


def save_db(data: Dict[str, Any]) -> None:
    with _lock:
        _write(data)


def transaction(func: Callable[[Dict[str, Any]], Any]) -> Any:
    """Прочитать → изменить → записать под одной блокировкой.

    Нужно, чтобы бот и веб-панель не затирали изменения друг друга.
    Если func вернула NO_SAVE, файл не перезаписывается.
    """
    with _lock:
        db = load_db()
        result = func(db)
        if result is NO_SAVE:
            return result
        _write(db)
        return result


def find_student(db: Dict[str, Any], student_id: int) -> Optional[Dict[str, Any]]:
    return next((s for s in db["students"] if s["id"] == student_id), None)


# ── Школы и классы ───────────────────────────────────────────────────────────

def find_school(db: Dict[str, Any], school_id: int) -> Optional[Dict[str, Any]]:
    return next((s for s in db["schools"] if s["id"] == school_id), None)


def find_class(db: Dict[str, Any], class_id: int) -> Optional[Dict[str, Any]]:
    return next((c for c in db["classes"] if c["id"] == class_id), None)


def school_classes(db: Dict[str, Any], school_id: int) -> list:
    return [c for c in db["classes"] if c["school_id"] == school_id]


def class_students(db: Dict[str, Any], class_id: int) -> list:
    return [s for s in db["students"] if s.get("class_id") == class_id]


def class_name(db: Dict[str, Any], class_id: Optional[int]) -> str:
    cls = find_class(db, class_id) if class_id else None
    return cls["name"] if cls else "—"


def school_name_of_class(db: Dict[str, Any], class_id: Optional[int]) -> str:
    cls = find_class(db, class_id) if class_id else None
    if not cls:
        return ""
    school = find_school(db, cls["school_id"])
    return school["name"] if school else ""


def find_class_by_name(db: Dict[str, Any], school_id: int, name: str) -> Optional[Dict[str, Any]]:
    """Класс по названию внутри школы. Названия уникальны только в пределах школы:
    «5-А» может быть и в первой школе, и во второй."""
    wanted = (name or "").strip().lower()
    return next((c for c in db["classes"]
                 if c["school_id"] == school_id and c["name"].strip().lower() == wanted), None)


def ensure_class(db: Dict[str, Any], school_id: int, name: str) -> Dict[str, Any]:
    """Находит класс по названию или создаёт новый — нужно при импорте из Excel."""
    existing = find_class_by_name(db, school_id, name)
    if existing:
        return existing
    cls = {"id": next_id(db["classes"]), "school_id": school_id, "name": name.strip(), **CLASS_PROFILE_DEFAULTS}
    db["classes"].append(cls)
    return cls


def find_by_token(db: Dict[str, Any], token: str) -> Optional[Dict[str, Any]]:
    token = (token or "").strip().upper()
    if not token:
        return None
    return next((s for s in db["students"] if (s.get("token") or "").upper() == token), None)


def find_by_login(db: Dict[str, Any], login: str) -> Optional[Dict[str, Any]]:
    """Ученик по логину. Регистр не важен: дети набирают как придётся."""
    wanted = passwords.normalize_login(login)
    if not wanted:
        return None
    return next((s for s in db["students"]
                 if passwords.normalize_login(s.get("login")) == wanted), None)


def logins_taken(db: Dict[str, Any], except_id: Optional[int] = None) -> set:
    return {passwords.normalize_login(s.get("login")) for s in db["students"]
            if s.get("login") and s["id"] != except_id}


def find_by_tg_id(db: Dict[str, Any], tg_id: int) -> Optional[Dict[str, Any]]:
    return next((s for s in db["students"] if s.get("tg_id") == tg_id), None)


def next_student_id(db: Dict[str, Any]) -> int:
    """Номер для нового ученика. Никогда не повторяется, даже после удаления.

    Раньше брали «максимум + 1»: удалили последнего — новый получал его номер,
    и всё, что было привязано к номеру, доставалось чужому ребёнку.
    """
    settings = db.setdefault("settings", {})
    highest = max((s["id"] for s in db["students"]), default=100)
    new_id = max(highest, settings.get("last_student_id", 0)) + 1
    settings["last_student_id"] = new_id
    return new_id


def today() -> str:
    return datetime.now().strftime("%Y-%m-%d")


def now_iso() -> str:
    return datetime.now().isoformat(timespec="seconds")

"""Панель учителя: ученики, импорт, коды карточек, логины и пароли."""
from typing import Annotated, Any, Dict, List, Tuple

from fastapi import APIRouter, Body, Depends

from .. import db, images, passwords, schemas
from ..desk import store as desk_store
from ..security import require_teacher
from .common import (TEACH, bad_request, class_or_404, clean_name, drop_photos, school_or_404,
                     student_or_404)

router = APIRouter(prefix="/api", tags=["students"], dependencies=[Depends(require_teacher)])


def _credentials() -> Dict[str, str]:
    """Первый пароль и его хеш — до записи в базу: хеширование нарочно медленное, а запись
    держит базу закрытой для всех (импорт 500 учеников занимал бы её на десятки секунд)."""
    shown = passwords.new_password()
    return {"password_hash": passwords.hash_password(shown), "password_shown": shown}


def _make_student(database: Dict[str, Any], class_id: int, name: str,
                  credentials: Dict[str, str]) -> Dict[str, Any]:
    """Новый ученик сразу со всем нужным: кодом карточки, логином, паролем, сессией.

    Звёзд у нового ученика нет: он зарабатывает их с первого урока. Стартового баланса нет ни
    в форме, ни в Excel (решение владельца 09.12.2026) — им можно было выдать сколько угодно
    звёзд в обход лимитов урока."""
    tokens = {s.get("token") for s in database["students"]}
    student_id = db.next_student_id(database)
    student = {
        "id": student_id,
        "class_id": class_id,
        "name": name,
        "total_stars": 0,
        "history": [],
        "token": db.new_token(tokens),
        "tg_id": None,
        "tg_username": None,
        "bound_at": None,
        "avatar": db.default_avatar(student_id),
        "login": passwords.suggest_login(name, db.logins_taken(database)),
        "session_key": db.new_session_key(),
    }
    student.update(credentials)          # password_hash и password_shown (_credentials)
    return student


@router.post("/students")
def add_student(item: schemas.StudentCreate, user: Dict[str, Any] = Depends(require_teacher)):
    name = clean_name(item.name, "Укажите фамилию и имя ученика")
    credentials = _credentials()

    def _apply(database: Dict[str, Any]):
        class_or_404(database, item.class_id, user, need=TEACH)
        student = _make_student(database, item.class_id, name, credentials)
        database["students"].append(student)
        return student

    return {"ok": True, "student": db.public_student(db.transaction(_apply))}


@router.post("/students/bulk")
def bulk_import(items: Annotated[List[schemas.BulkImportItem],
                                 Body(max_length=schemas.MAX_IMPORT_ROWS)],
                user: Dict[str, Any] = Depends(require_teacher)):
    """Импорт из Excel/CSV. Классы, которых ещё нет, создаются в указанной школе.
    Звёзды из таблицы не переносятся (см. _make_student) — сколько строк их несли, сообщаем."""
    rows = [(item.school_id, item.class_name, item.name) for item in items]
    return {"ok": True, "added": import_rows(rows, user),
            "stars_ignored": sum(1 for item in items if item.total_stars > 0)}


def import_rows(rows: List[Tuple[int, str, str]], user: Dict[str, Any]) -> int:
    """Добавляет учеников списком (школа, класс, ФИО) одной записью в базу.
    Общая для вставки из Excel и загрузки файла .xlsx. Классы создаются сами."""
    rows = [(school_id, class_name, (raw_name or "").strip()) for school_id, class_name, raw_name in rows]
    rows = [row for row in rows if row[2]]
    credentials = [_credentials() for _ in rows]

    def _apply(database: Dict[str, Any]):
        added = 0
        for (school_id, class_name, name), secret in zip(rows, credentials):
            school_or_404(database, school_id, user, need=TEACH)
            cls = db.ensure_class(database, school_id, (class_name or "").strip() or "Общий")
            database["students"].append(_make_student(database, cls["id"], name, secret))
            added += 1
        return added

    return db.transaction(_apply)


@router.patch("/students/{student_id}")
def update_student(student_id: int, item: schemas.StudentUpdate, user: Dict[str, Any] = Depends(require_teacher)):
    """Правка имени, логина и «скрыт из рейтинга». Звёзды и история не затрагиваются."""
    def _apply(database: Dict[str, Any]):
        student = student_or_404(database, student_id, user, need=TEACH)
        changed = False

        if item.name is not None:
            student["name"] = clean_name(item.name, "Имя не может быть пустым")
            changed = True

        if item.login is not None:
            login = passwords.normalize_login(item.login)
            if not passwords.LOGIN_RE.match(login):
                raise bad_request("Логин: латинские буквы, цифры, точка, дефис; от 3 до 31 символа")
            if login in db.logins_taken(database, except_id=student_id):
                raise bad_request("Такой логин уже занят другим учеником")
            student["login"] = login
            changed = True

        if item.rating_hidden is not None and bool(student.get("rating_hidden")) != item.rating_hidden:
            student["rating_hidden"] = item.rating_hidden
            changed = True

        return student if changed else db.NO_SAVE

    result = db.transaction(_apply)
    return {"ok": True, "student": None if result is db.NO_SAVE else db.public_student(result)}


@router.delete("/students/{student_id}")
def delete_student(student_id: int, user: Dict[str, Any] = Depends(require_teacher)):
    removed: Dict[str, list] = {}

    def _apply(database: Dict[str, Any]):
        student = db.find_student(database, student_id)
        if not student:
            return db.NO_SAVE
        student_or_404(database, student_id, user, need=TEACH)
        removed["photos"] = [images.avatar_upload_url(student)]
        database["students"] = [s for s in database["students"] if s["id"] != student_id]
        db.drop_orders_of(database, [student_id])
        return None

    if db.transaction(_apply) is not db.NO_SAVE:
        desk_store.unlink(student_ids=[student_id])
    drop_photos(removed.get("photos"))
    return {"ok": True}


@router.post("/students/{student_id}/move")
def move_student(student_id: int, class_id: int, user: Dict[str, Any] = Depends(require_teacher)):
    """Перевести ученика в другой класс — звёзды и история остаются при нём."""
    def _apply(database: Dict[str, Any]):
        student = student_or_404(database, student_id, user, need=TEACH)
        class_or_404(database, class_id, user, need=TEACH)
        student["class_id"] = class_id
        return student

    return {"ok": True, "student": db.public_student(db.transaction(_apply))}


# ── Вход ученика: код карточки, Telegram, пароль ────────────────────────────

@router.post("/students/{student_id}/password")
def reset_password(student_id: int, item: schemas.PasswordReset, user: Dict[str, Any] = Depends(require_teacher)):
    """Выдать ученику новый пароль. Пустое поле — система придумает сама.

    Пароль возвращается в открытом виде: учитель должен продиктовать его
    ребёнку и перепечатать карточку. Все сессии ученика завершаются — если
    пароль меняют из-за того, что его кто-то узнал, посторонний вылетит.
    """
    custom = None
    if (item.password or "").strip():
        try:
            custom = passwords.validate_new(item.password)
        except ValueError as exc:
            raise bad_request(str(exc))

    def _apply(database: Dict[str, Any]):
        student = student_or_404(database, student_id, user, need=TEACH)
        db.rotate_session(student)
        return passwords.set_credentials(student, custom)

    return {"ok": True, "password": db.transaction(_apply)}


@router.post("/students/{student_id}/reset-token")
def reset_token(student_id: int, user: Dict[str, Any] = Depends(require_teacher)):
    """Новый QR-код: старая карточка перестаёт работать, Telegram отвязывается."""
    def _apply(database: Dict[str, Any]):
        student = student_or_404(database, student_id, user, need=TEACH)
        tokens = {s.get("token") for s in database["students"] if s["id"] != student_id}
        student["token"] = db.new_token(tokens)
        db.clear_telegram(student)
        db.rotate_session(student)
        return student["token"]

    return {"ok": True, "token": db.transaction(_apply)}


@router.post("/students/{student_id}/unbind")
def unbind_telegram(student_id: int, user: Dict[str, Any] = Depends(require_teacher)):
    """Отвязать Telegram-аккаунт, код карточки остаётся прежним."""
    def _apply(database: Dict[str, Any]):
        student = student_or_404(database, student_id, user, need=TEACH)
        if student.get("tg_id") is None:
            return db.NO_SAVE
        db.clear_telegram(student)
        db.rotate_session(student)
        return None

    db.transaction(_apply)
    return {"ok": True}


@router.post("/students/{student_id}/reset-avatar")
def reset_avatar(student_id: int, user: Dict[str, Any] = Depends(require_teacher)):
    """Сбросить аватар на стандартный — если ребёнок поставил неуместное фото."""
    removed: Dict[str, list] = {}

    def _apply(database: Dict[str, Any]):
        student = student_or_404(database, student_id, user, need=TEACH)
        removed["photos"] = [images.avatar_upload_url(student)]
        student["avatar"] = db.default_avatar(student_id)
        return student["avatar"]

    avatar = db.transaction(_apply)
    # Убираем и сам файл: иначе неуместное фото осталось бы доступно по прежнему адресу
    drop_photos(removed.get("photos"))
    return {"ok": True, "avatar": avatar}

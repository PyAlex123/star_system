"""Кабинет ученика. Отдаёт только его собственные данные, топ-5 класса, параллели
и школы, расписание класса и его активность."""
from datetime import datetime, timedelta
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, File, HTTPException, Request, UploadFile, status

from .. import config, db, images, passwords, ratelimit, schemas, security, stats, themes
from ..security import require_student

router = APIRouter(prefix="/api/me", tags=["student"])

TOP_SIZE = 5
ORDERS_DAYS = 14          # закрытые покупки ученик видит в «Мои покупки» две недели
REPEAT_SECONDS = 10       # тот же приз ещё раз за 10 секунд — это двойное нажатие, а не вторая покупка


def avatar_url(student: Dict[str, Any]) -> str:
    avatar = student.get("avatar") or {}
    kind, value = avatar.get("type"), avatar.get("value") or ""
    if kind == "preset":
        return f"/static/img/avatars/{value}.svg"
    if kind in {"photo", "telegram"} and value:
        return value
    return f"/static/img/avatars/{db.default_avatar(student['id'])['value']}.svg"


def public_card(student: Dict[str, Any], place: int, me_id: int, class_names: Dict[int, str]) -> Dict[str, Any]:
    """Строка рейтинга. Намеренно без истории, кода карточки и Telegram-данных.
    score — заработано за всё время: по нему считается место."""
    return {
        "place": place,
        "id": student["id"],
        "name": student["name"],
        "class_name": class_names.get(student.get("class_id"), ""),
        "score": stats.earned(student),
        "total_stars": stats.earned(student),
        "avatar_url": avatar_url(student),
        "is_me": student["id"] == me_id,
    }


def build_leaderboards(database: Dict[str, Any], student: Dict[str, Any]) -> Dict[str, Any]:
    """Рейтинг класса, параллели («5-А», «5-Б»…) и школы — по заработанным звёздам.
    Уровня нет (None), если в нём нечего сравнивать: кружок без параллели, одна школа-класс."""
    class_names = {c["id"]: c["name"] for c in database["classes"]}

    def card(s: Dict[str, Any], place: int) -> Dict[str, Any]:
        return public_card(s, place, student["id"], class_names)

    boards = {}
    for scope in ("class", "parallel", "school"):
        group = stats.scope_students(database, student, scope)
        boards[scope] = None if group is None else stats.leaderboard(database, student, group, card)
    return boards


def build_prizes(database: Dict[str, Any], stars: int, school_id: Optional[int] = None) -> List[Dict[str, Any]]:
    """Витрина ученика: общие призы и призы от администрации его школы."""
    result = []
    for prize in database["prizes"]:
        if not prize.get("active", True) or not db.prize_for_school(prize, {school_id}):
            continue
        cost = max(1, int(prize["cost"]))
        result.append({
            "id": prize["id"],
            "name": prize["name"],
            "desc": prize.get("desc", ""),
            "cost": cost,
            "category": prize.get("category", "small"),
            "image": prize.get("image") or "",
            "affordable": stars >= cost,
            "left": max(0, cost - stars),
            "progress": min(100, round(stars / cost * 100)),
            "from_school": prize.get("school_id") is not None,   # пометка «от администрации школы»
        })
    return sorted(result, key=lambda p: (not p["affordable"], p["left"], p["cost"]))


@router.get("/poll")
def my_poll(student: Dict[str, Any] = Depends(require_student)):
    """Идёт ли сейчас опрос у моего класса. Кабинет спрашивает раз в 20 секунд."""
    from . import m_public
    return {"poll": m_public.student_poll(db.load_db(), student)}


@router.post("/poll/join")
def join_poll(payload: schemas.PollJoin, request: Request, student: Dict[str, Any] = Depends(require_student)):
    """Пройти опрос класса из кабинета: участие сразу записано на ученика,
    звёзды за опрос (если учитель их назначил) — после ответа на все вопросы."""
    _forbid_preview(request, "Это предпросмотр кабинета — пройти опрос за ученика нельзя.")
    from . import m_public
    joined = m_public.join_from_cabinet(db.load_db(), student, payload.code or "", ratelimit.client_key(request))
    return {"ok": True, "url": f"{config.URL_PREFIX}/m/{joined['link']}?p={joined['token']}"}


@router.get("")
def get_me(request: Request, student: Dict[str, Any] = Depends(require_student)):
    """Всё для кабинета одним запросом."""
    _mark_seen(request, student["id"])
    database = db.load_db()
    fresh = db.find_student(database, student["id"]) or student
    if not db.rewards_on(db.school_of_student(database, fresh)):
        # Школа не участвует в системе наград: кабинета нет — только кто ты и где
        return {"closed": True, "student": {
            "id": fresh["id"], "name": fresh["name"], "login": fresh.get("login") or "",
            "class_name": db.class_name(database, fresh.get("class_id")),
            "school_name": db.school_name_of_class(database, fresh.get("class_id")),
            "theme": themes.theme_of_class(database, fresh.get("class_id")),
        }}
    leaderboards = build_leaderboards(database, fresh)
    prizes = build_prizes(database, fresh["total_stars"], stats.school_of_class(database, fresh.get("class_id")))
    next_prize = next((p for p in prizes if not p["affordable"]), None)

    # Выданные призы: запись истории знает номер приза — ребёнку показываем его фото и название
    all_prizes = {p["id"]: p for p in database["prizes"]}
    orders = my_orders(database, fresh["id"])
    status_of = {o["id"]: o["status"] for o in database.get("orders", []) if o.get("student_id") == fresh["id"]}
    history = []
    for entry in fresh.get("history", []):
        item = dict(entry)
        prize = all_prizes.get(entry.get("prize_id"))
        if prize:
            item["prize"] = {"id": prize["id"], "name": prize["name"], "image": prize.get("image") or ""}
        if entry.get("order_id") in status_of:
            item["order"] = {"id": entry["order_id"], "status": status_of[entry["order_id"]]}
        history.append(item)

    return {
        "student": {
            "id": fresh["id"],
            "name": fresh["name"],
            "login": fresh.get("login") or "",
            "class_name": db.class_name(database, fresh.get("class_id")),
            "school_name": db.school_name_of_class(database, fresh.get("class_id")),
            "total_stars": fresh["total_stars"],
            "avatar": fresh.get("avatar"),
            "avatar_url": avatar_url(fresh),
            "theme": themes.theme_of_class(database, fresh.get("class_id")),
            "rating_hidden": bool(fresh.get("rating_hidden")),
        },
        "leaderboard": leaderboards["class"],
        "leaderboards": leaderboards,
        "schedule": stats.class_schedule(database, fresh.get("class_id")),
        "activity": stats.student_activity(database, fresh),
        "prizes": prizes,
        "next_prize": next_prize,
        "history": history,
        "avatar_presets": db.AVATAR_PRESETS,
        "self_buy": db.self_buy_on(db.school_of_student(database, fresh)),
        "orders": orders,
    }


def my_orders(database: Dict[str, Any], student_id: int) -> List[Dict[str, Any]]:
    """Мои покупки: что ждёт выдачи — всё, выданное и отменённое — за последние две недели."""
    since = (datetime.now() - timedelta(days=ORDERS_DAYS)).isoformat(timespec="seconds")
    result = []
    for order in database.get("orders", []):
        if order.get("student_id") != student_id:
            continue
        if order.get("status") != db.ORDER_WAITING and (order.get("closed_at") or "") < since:
            continue
        result.append({k: order.get(k) for k in ("id", "prize_id", "prize_name", "prize_image", "cost", "status",
                                                  "created_at", "closed_at", "cancel_reason")})
    return result


@router.post("/orders")
def buy_prize(payload: schemas.OrderCreate, request: Request,
              student: Dict[str, Any] = Depends(require_student)):
    """Ученик покупает приз сам: звёзды списываются сразу, приз ждёт выдачи у учителя."""
    _forbid_preview(request, "Это предпросмотр кабинета — купить приз за ученика нельзя.")

    def _apply(database: Dict[str, Any]):
        fresh = db.find_student(database, student["id"])
        if not fresh:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Ученик не найден")
        school = db.school_of_student(database, fresh)
        if not db.self_buy_on(school):
            raise HTTPException(status.HTTP_403_FORBIDDEN, "В твоей школе призы выдаёт учитель — подойди к нему")
        prize = next((p for p in database["prizes"] if p["id"] == payload.prize_id), None)
        if not prize or prize.get("active") is False or not db.prize_for_school(prize, {school["id"]}):
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Такого приза нет на витрине")
        cost = max(1, int(prize["cost"]))

        # Двойное нажатие: та же покупка только что — отдаём её, второй раз не списываем
        recent = (datetime.now() - timedelta(seconds=REPEAT_SECONDS)).isoformat(timespec="seconds")
        for order in database.get("orders", []):
            if (order.get("student_id") == fresh["id"] and order.get("prize_id") == prize["id"]
                    and order.get("status") == db.ORDER_WAITING and (order.get("created_at") or "") >= recent):
                return {"order": dict(order), "total_stars": fresh["total_stars"], "repeat": True}

        if fresh["total_stars"] < cost:
            need = cost - fresh["total_stars"]
            raise HTTPException(status.HTTP_400_BAD_REQUEST,
                                f"Не хватает {need} ★ — накопи ещё немного")
        order = {
            "id": db.next_counted_id(database, "orders"),
            "student_id": fresh["id"], "prize_id": prize["id"],
            "prize_name": prize["name"], "prize_image": prize.get("image") or "", "cost": cost,
            "status": db.ORDER_WAITING, "created_at": db.now_iso(),
            "closed_at": None, "closed_by": None, "closed_by_name": None, "cancel_reason": "",
        }
        database.setdefault("orders", []).insert(0, order)
        fresh["total_stars"] -= cost
        fresh.setdefault("history", []).insert(0, {
            "date": db.today(), "delta": -cost, "reason": f"Приз: {prize['name']}",
            "prize_id": prize["id"], "order_id": order["id"],
        })
        return {"order": dict(order), "total_stars": fresh["total_stars"], "repeat": False}

    result = db.transaction(_apply)
    return {"ok": True, **result}


def _mark_seen(request: Request, student_id: int) -> None:
    """Дата последнего захода в кабинет — для статистики школы. Пишем не чаще раза
    в день и не в предпросмотре учителя: иначе каждый опрос переписывал бы базу."""
    if getattr(request.state, "student_preview", False):
        return
    today = db.today()

    def _apply(database: Dict[str, Any]):
        fresh = db.find_student(database, student_id)
        if not fresh or fresh.get("last_seen") == today:
            return db.NO_SAVE
        fresh["last_seen"] = today
        return None

    db.transaction(_apply)


def _forbid_preview(request: Request, message: str) -> None:
    """Учитель в режиме предпросмотра смотрит, но не меняет кабинет ребёнка."""
    if getattr(request.state, "student_preview", False):
        raise HTTPException(status.HTTP_403_FORBIDDEN, message)


def _set_avatar(student_id: int, avatar: Dict[str, str]) -> Dict[str, Any]:
    """Сохраняет аватар и удаляет прежнее загруженное фото, если оно было."""
    previous: Dict[str, Any] = {}

    def _apply(database: Dict[str, Any]):
        fresh = db.find_student(database, student_id)
        if not fresh:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Ученик не найден")
        previous["url"] = images.avatar_upload_url(fresh)
        fresh["avatar"] = avatar
        return fresh

    saved = db.transaction(_apply)
    if previous.get("url") and previous["url"] != avatar.get("value"):
        images.drop_upload(previous["url"])
    return saved


@router.post("/avatar")
def choose_avatar(payload: schemas.AvatarChoice, request: Request,
                  student: Dict[str, Any] = Depends(require_student)):
    """Выбрать готовый аватар или поставить фото профиля Telegram."""
    _forbid_preview(request, "Это предпросмотр кабинета, аватар здесь не меняется.")

    if payload.use_telegram_photo:
        # Адрес берём только из данных, подписанных Telegram при входе.
        # То, что прислал клиент, игнорируем: иначе аватаром стала бы любая
        # картинка из интернета, и её увидел бы весь класс в рейтинге.
        photo = (student.get("tg_photo_url") or "").strip()
        if not photo.startswith("https://"):
            raise HTTPException(status.HTTP_400_BAD_REQUEST,
                                "В твоём профиле Telegram нет открытого фото")
        avatar = {"type": "telegram", "value": photo}
    else:
        preset = (payload.preset or "").strip()
        if preset not in db.AVATAR_PRESETS:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Такого аватара нет в наборе")
        avatar = {"type": "preset", "value": preset}

    saved = _set_avatar(student["id"], avatar)
    return {"ok": True, "avatar": avatar, "avatar_url": avatar_url(saved)}


@router.post("/photo")
async def upload_photo(request: Request, file: UploadFile = File(...),
                       student: Dict[str, Any] = Depends(require_student)):
    """Поставить своё фото: обрезаем в квадрат и ужимаем до 320 px."""
    _forbid_preview(request, "Это предпросмотр кабинета, фото здесь не меняется.")

    ratelimit.photo_guard(f"student:{student['id']}")
    data = await images.read_upload(file)
    filename = images.new_avatar_name()
    await images.process(images.save_square, data, config.AVATARS_UPLOAD_DIR / filename)
    url = f"{images.UPLOADS_URL}avatars/{filename}"

    try:
        _set_avatar(student["id"], {"type": "photo", "value": url})
    except Exception:
        images.drop_upload(url)
        raise
    return {"ok": True, "avatar_url": url}


@router.post("/unbind")
def unbind_self(request: Request, student: Dict[str, Any] = Depends(require_student)):
    """Выход из аккаунта: открепляем Telegram от карточки и завершаем сессии.

    Звёзды, историю и аватар не трогаем — ребёнок вернётся по тому же коду
    или логину, и всё окажется на месте. Нужно, когда карточки перепутали,
    ребёнок хочет зайти с другого аккаунта или вошёл с чужого телефона.
    """
    _forbid_preview(request,
                    "Это предпросмотр кабинета. Отвязать аккаунт ученика можно в панели учителя.")

    def _apply(database: Dict[str, Any]):
        fresh = db.find_student(database, student["id"])
        if not fresh:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Ученик не найден")
        db.clear_telegram(fresh)
        db.rotate_session(fresh)
        return None

    db.transaction(_apply)
    return {"ok": True}


@router.post("/password")
def change_password(payload: schemas.PasswordChange, request: Request,
                    student: Dict[str, Any] = Depends(require_student)):
    """Ребёнок меняет себе пароль для входа через сайт.

    Все прочие сессии завершаются — если кто-то подсмотрел старый пароль и вошёл,
    его выкинет. Текущему устройству возвращаем свежую сессию, чтобы ребёнку
    не пришлось входить заново.
    """
    _forbid_preview(request, "Это предпросмотр кабинета, пароль здесь не меняется.")

    try:
        new = passwords.validate_new(payload.new)
    except ValueError as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, str(exc))

    key = f"student:{student['id']}"
    wait = ratelimit.retry_after("password-change", key)
    if wait:
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS,
                            f"Слишком много попыток. Попробуй через {max(1, round(wait / 60))} мин.",
                            headers={"Retry-After": str(wait)})
    if not passwords.verify_password(payload.current, student.get("password_hash", "")):
        ratelimit.register_failure("password-change", key)
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Текущий пароль указан неверно")

    def _apply(database: Dict[str, Any]):
        fresh = db.find_student(database, student["id"])
        if not fresh:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Ученик не найден")
        fresh["password_hash"] = passwords.hash_password(new)
        # Пароль придуман ребёнком — учителю его больше не показываем,
        # у него остаётся только возможность выдать новый.
        fresh["password_shown"] = None
        db.rotate_session(fresh)
        return fresh

    saved = db.transaction(_apply)
    return {"ok": True, "token": security.issue_student_token(saved)}

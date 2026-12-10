"""Карточки класса с QR-кодами: то, что учитель печатает и раздаёт детям.
Карточки сотрудников — так же: код для бота, QR и вход в панель (только администратор).

Вид — по макету docs/design/«Звёзды - Печать.dc.html»: лист А4, 8 карточек
(2×4, 95×69,25 мм), метки реза на полях, двойная рамка, QR 32 мм. Оформление —
тема школы; сам лист всегда светлый (data-light): печать в любой теме белая.

Вход через Telegram-бота можно выключить (settings.telegram_login): тогда QR ведёт
на страницу входа сайта с подставленным логином, а код для бота не печатается.
"""
import html
import io
from typing import Any, Dict, List, Optional
from urllib.parse import quote

import qrcode
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import HTMLResponse
from qrcode.image.pil import PilImage

from .. import assets, cards_pdf, config, db, stats, themes
from ..security import panel_user, require_panel, require_superadmin, require_superadmin_page, require_teacher_page
from .common import class_or_404, rewards_or_400, school_or_404, student_or_404

router = APIRouter(tags=["cards"])

ICONS_FILE = config.STATIC_DIR / "img" / "icons.svg"
# Значок вкладки — тот же, что в static/*.html. Без него браузер просит /favicon.ico
# из корня домена, а на подпути чужого сайта это чужой файл.
FAVICON = ('<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 '
           'viewBox=%270 0 24 24%27%3E%3Cpolygon fill=%27%23E3A21A%27 points=%2712 2 15.09 8.26 22 9.27 '
           '17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2%27/%3E%3C/svg%3E">')
CARDS_PER_SHEET = 8


def _qr_png(data: str, box_size: int = 10) -> bytes:
    qr = qrcode.QRCode(
        version=None,
        error_correction=qrcode.constants.ERROR_CORRECT_M,
        box_size=box_size,
        border=4,          # «тихая зона» в 4 модуля — так QR уверенно читают даже старые камеры
    )
    qr.add_data(data)
    qr.make(fit=True)
    image = qr.make_image(image_factory=PilImage, fill_color="#000000", back_color="white")
    buffer = io.BytesIO()
    image.save(buffer, format="PNG")
    return buffer.getvalue()


def qr_target(database: Dict[str, Any], student: Dict[str, Any]) -> str:
    """Куда ведёт QR ученика: в бота или — пока бот выключен — на вход через сайт."""
    if db.telegram_login(database):
        return config.deep_link(student["token"])
    return config.site_url(f"/enter?login={quote(student.get('login') or '')}")


@router.get("/api/students/{student_id}/qr.png")
def student_qr(student_id: int, size: int = 10, user: Dict[str, Any] = Depends(require_panel)):
    database = db.load_db()
    student = student_or_404(database, student_id, user)
    rewards_or_400(database, (db.school_of_student(database, student) or {}).get("id"))
    png = _qr_png(qr_target(database, student), box_size=max(4, min(20, size)))
    return Response(png, media_type="image/png", headers={"Cache-Control": "no-store"})


# Метки реза на полях листа: вертикали по краям колонок, горизонтали по краям рядов
_MARKS = "".join(
    f'<span class="mark" style="left:{x - 0.1:g}mm;top:{t}mm;width:0.2mm;height:5mm"></span>'
    for x in (10, 105, 200) for t in (3, 289)) + "".join(
    f'<span class="mark" style="left:{left}mm;top:{y - 0.1:g}mm;width:5mm;height:0.2mm"></span>'
    for y in (10, 79.25, 148.5, 217.75, 287) for left in (3, 202))

_SKY_POINTS = ((6, 52), (10, 22), (24, 38), (34, 12), (46, 34), (56, 6), (66, 34), (78, 12), (90, 24), (94, 52))
_SKY_MARK = ('<svg class="deco-sky" aria-hidden="true" viewBox="0 0 100 60"><polygon points="'
             + " ".join(f"{x},{y}" for x, y in _SKY_POINTS) + '"/>'
             + "".join(f'<circle cx="{x}" cy="{y}" r="4.2"/>' for x, y in _SKY_POINTS) + "</svg>")


def _plural(n: int, one: str, few: str, many: str) -> str:
    if n % 10 == 1 and n % 100 != 11:
        return one
    if 2 <= n % 10 <= 4 and not 12 <= n % 100 <= 14:
        return few
    return many


def _card_html(student: Dict[str, Any], school: str, class_label: str, site: str, bot: bool = True) -> str:
    """Одна карточка: школа и класс, имя, QR, код 4+4, вход через сайт.
    Без бота (bot=False) — QR на страницу входа, вместо кода — логин и пароль крупно.
    Украшение темы — печать (тетрадь), лента (квест), созвездие, скотч (стикербук)."""
    name = html.escape(student["name"])
    token = html.escape(student["token"])
    base = config.URL_PREFIX
    login = html.escape(student.get("login") or "—")
    # Пароль печатаем, только пока ребёнок не сменил его сам: после этого он известен лишь ему
    shown = student.get("password_shown")
    password = f"<b>{html.escape(shown)}</b>" if shown else "<i>свой пароль</i>"
    cls = html.escape(class_label)
    long_login = " long" if len(student.get("login") or "") > 20 else ""
    size = " xlong" if len(student["name"]) > 28 else " long" if len(student["name"]) > 22 else ""
    return f"""
    <div class="cell" data-id="{student['id']}">
      <button class="pick no-print" type="button" aria-pressed="true" aria-label="Убрать из печати: {name}"
              onclick="togglePick(this)"><span class="box"><svg class="ic"><use href="#i-check"></use></svg></span></button>
      <div class="frame"><div class="card">
        <div class="deco-nb" aria-hidden="true"><span><svg class="ic"><use href="#i-star"></use></svg></span></div>
        {_SKY_MARK}
        <div class="deco-stk" aria-hidden="true"><span>{cls}</span></div>
        <div class="deco-q" aria-hidden="true">ПРОПУСК В ИГРУ «ЗВЁЗДЫ»</div>
        <div class="c-top"><span class="c-school">{html.escape(school)}</span><span class="c-class">{cls}</span></div>
        <div class="c-name{size}" title="{name}">{name}</div>
        <div class="c-row">
          <img class="qr" src="{base}/api/students/{student['id']}/qr.png?size=10" alt="QR-код входа: {name}">
          {_card_side(token, site, login, password, long_login) if bot else _card_side_web(site, login, password, long_login)}
        </div>
      </div></div>
    </div>"""


def _card_side(token: str, site: str, login: str, password: str, long_login: str) -> str:
    return f"""<div class="c-side">
            <span class="c-caps">Код для бота</span>
            <span class="c-code" aria-label="{token}">{token[:4]}<span class="gap"></span>{token[4:]}</span>
            <span class="c-hint">Наведи камеру на QR — откроется бот. Если камера не читает, отправь боту код.</span>
            <span class="c-web">
              <span class="c-caps">Без Telegram — через сайт</span>
              <span class="c-site">{site}</span>
              <span class="c-cred{long_login}">логин <b>{login}</b></span>
              <span class="c-cred">пароль {password}</span>
            </span>
          </div>"""


def _card_side_web(site: str, login: str, password: str, long_login: str) -> str:
    """Карточка без бота: QR открывает страницу входа с логином — остаётся ввести пароль."""
    return f"""<div class="c-side web-only">
            <span class="c-caps">Вход на сайте</span>
            <span class="c-hint">Наведи камеру на QR — откроется страница входа. Введи пароль с карточки.</span>
            <span class="c-web">
              <span class="c-site">{site}</span>
              <span class="c-cred big{long_login}">логин <b>{login}</b></span>
              <span class="c-cred big">пароль {password}</span>
            </span>
          </div>"""


_SCRIPT = """
<script>
function setBw(on) {
  document.getElementById("sheets")?.classList.toggle("bw", on);
  document.getElementById("modeColor").setAttribute("aria-checked", String(!on));
  document.getElementById("modeBw").setAttribute("aria-checked", String(on));
}
function pickedCount() { return document.querySelectorAll('.cell[data-id]:not([data-unsel="1"])').length; }
function updatePickLabel() {
  const on = document.body.classList.contains("picking");
  document.getElementById("pickLabel").textContent =
    on ? "Выбрано: " + pickedCount() + " · печатать всех" : "Печатать выбранных";
}
function togglePickMode() {
  const on = !document.body.classList.contains("picking");
  document.body.classList.toggle("picking", on);
  if (!on) document.querySelectorAll(".cell[data-unsel]").forEach((c) => c.removeAttribute("data-unsel"));
  document.querySelectorAll(".pick").forEach((b) => b.setAttribute("aria-pressed", "true"));
  updatePickLabel();
}
async function setBot(input) {
  input.disabled = true;
  try {
    const r = await fetch(document.body.dataset.base + "/api/settings/telegram-login", {
      method: "PUT", headers: {"Content-Type": "application/json"}, body: JSON.stringify({enabled: input.checked}),
    });
    if (!r.ok) throw new Error();
    location.reload();
  } catch (e) {
    input.checked = !input.checked;
    input.disabled = false;
    alert("Не удалось сохранить. Обновите страницу и попробуйте ещё раз.");
  }
}
function togglePick(button) {
  const cell = button.closest(".cell");
  const off = cell.getAttribute("data-unsel") !== "1";
  if (off) cell.setAttribute("data-unsel", "1"); else cell.removeAttribute("data-unsel");
  button.setAttribute("aria-pressed", String(!off));
  updatePickLabel();
}
</script>"""


@router.get("/cards/{class_id}", response_class=HTMLResponse,
            dependencies=[Depends(require_teacher_page)])
def class_cards(class_id: int, request: Request):
    """Печатная страница: листы А4 по 8 карточек (2×4) с метками реза.
    Открывают учитель, администратор и администрация школы (печатает карточки,
    хотя журнала у неё нет) — только классы своих школ."""
    database = db.load_db()
    user = panel_user(request)
    cls = class_or_404(database, class_id, user)
    rewards_or_400(database, cls["school_id"])
    bot = db.telegram_login(database)

    school = db.school_name_of_class(database, class_id) or config.SCHOOL_NAME
    theme = themes.theme_of_class(database, class_id)
    students: List[Dict[str, Any]] = db.class_students(database, class_id)
    students.sort(key=lambda s: s["name"].lower())
    site = html.escape(config.site_url("/enter").replace("https://", "").replace("http://", ""))

    count = len(students)
    pages = (count + CARDS_PER_SHEET - 1) // CARDS_PER_SHEET
    if students:
        body = _sheets([_card_html(s, school, cls["name"], site, bot) for s in students])
        sheets_text = f" · {pages} {_plural(pages, 'лист', 'листа', 'листов')} А4, по {CARDS_PER_SHEET} карточек"
    else:
        body = '<p class="empty">В этом классе пока нет учеников.</p>'
        sheets_text = ""

    # Не учителю этой школы (директору, завучу) журнала нет — возвращаем в раздел «Карточки»
    back_hash, back_label = ("", "В журнал") if db.teaches_in(user, cls["school_id"]) else ("#cards", "К классам")
    # Галочку меняет только администратор: бот один на все школы
    admin = db.is_superadmin(user)
    # Не администратору галочка недоступна — причину пишем рядом, а не только в подсказке
    who = html.escape((user or {}).get("name") or (user or {}).get("login") or "")
    locked = "" if admin else f"""<small class="pswitch-note">Менять может только администратор.
        Вы вошли как {who} — войдите под администратором.</small>"""
    bot_switch = f"""<div class="pswitch-box"><label class="pswitch" title="{'Бот один на все школы — настройка общая' if admin else 'Менять может только администратор'}">
      <input type="checkbox" {'checked' if bot else ''} {'' if admin else 'disabled'} onchange="setBot(this)">
      <span>QR и вход через Telegram-бота</span></label>{locked}</div>"""
    return _print_page(request, theme, f"{cls['name']} — {school}", f"Карточки класса {cls['name']}",
                       f"{school} · учеников: {count}{sheets_text}", body, back_hash, back_label, bot_switch)


def _print_page(request: Request, theme: str, title: str, heading: str, sub: str, body: str,
                back_hash: str, back_label: str, extra: str = "") -> HTMLResponse:
    """Лист карточек для печати: панель с кнопками сверху (не печатается) и листы А4."""
    base = config.URL_PREFIX
    return HTMLResponse(f"""<!DOCTYPE html>
<html lang="ru" {themes.html_attrs(theme, themes.page_mode(request))}>
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Карточки: {html.escape(title)}</title>
{FAVICON}
<link rel="stylesheet" href="{base}{assets.versioned('css/tokens.css')}">
<link rel="stylesheet" href="{base}{assets.versioned('css/theme.css')}">
<link rel="stylesheet" href="{base}{assets.versioned('css/cards.css')}">
</head>
<body class="print-page" data-base="{base}">
{ICONS_FILE.read_text(encoding="utf-8")}
<div class="ptoolbar no-print">
  <div class="ptoolbar-in">
    <div class="ptitle">
      <span class="ptitle-main">{html.escape(heading)}</span>
      <span class="ptitle-sub">{html.escape(sub)}</span>
    </div>
    {extra}
    <div class="seg" role="radiogroup" aria-label="Превью печати">
      <button type="button" role="radio" aria-checked="true" id="modeColor" onclick="setBw(false)">Цвет</button>
      <button type="button" role="radio" aria-checked="false" id="modeBw" onclick="setBw(true)">Ч/б-превью</button>
    </div>
    <a class="btn btn-ghost btn-md" href="{base}/teacher{back_hash}"><svg class="ic ic-sm"><use href="#i-arrow-left"></use></svg>{html.escape(back_label)}</a>
    <button type="button" class="btn btn-ghost btn-md" id="pickBtn" onclick="togglePickMode()">
      <svg class="ic ic-sm"><use href="#i-square-check"></use></svg><span id="pickLabel">Печатать выбранных</span></button>
    <button type="button" class="btn btn-md" onclick="window.print()"><svg class="ic ic-sm"><use href="#i-printer"></use></svg>Печать</button>
  </div>
</div>
{body}
{_SCRIPT}
</body>
</html>""")


@router.get("/api/schools/{school_id}/cards.zip")
def school_cards_zip(school_id: int, user: Dict[str, Any] = Depends(require_panel)):
    """Все карточки учеников школы одним архивом: по PDF на класс, листы А4 по 8 карточек.
    Скачивают администратор и руководство этой школы (директор, завучи) — те, кто печатает
    карточки для всех классов. В архиве пароли — кешировать его нельзя."""
    database = db.load_db()
    school = school_or_404(database, school_id, user)
    if not db.manages(user, school_id):
        raise HTTPException(403, "Карточки всей школы скачивают руководство школы и администратор")
    rewards_or_400(database, school_id)
    bot = db.telegram_login(database)
    site = config.site_url("/enter").replace("https://", "").replace("http://", "")

    def card(student: Dict[str, Any], cls: Dict[str, Any]) -> Dict[str, Any]:
        return {"school": school["name"], "class": cls["name"], "name": student["name"],
                "token": student.get("token") or "", "login": student.get("login") or "",
                "password_shown": student.get("password_shown"), "site": site, "bot": bot,
                "qr": qr_target(database, student)}

    def order(cls: Dict[str, Any]):
        parallel = stats.parallel_of(cls["name"])           # «0-А» — подготовительный, раньше «1-А»
        return (99 if parallel is None else parallel, cls["name"].lower())

    classes = sorted(db.school_classes(database, school_id), key=order)
    bundle = []
    for cls in classes:
        kids = sorted(db.class_students(database, cls["id"]), key=lambda s: s["name"].lower())
        bundle.append((cls["name"], [card(s, cls) for s in kids]))
    if not any(cards for _, cards in bundle):
        raise HTTPException(400, "В школе пока нет учеников — карточек нет")
    data = cards_pdf.school_zip(bundle)
    filename = f"Карточки — {school['name']} — {db.today()}.zip"
    return Response(data, media_type="application/zip", headers={
        "Content-Disposition": f"attachment; filename=\"cards.zip\"; filename*=UTF-8''{quote(filename)}",
        "Cache-Control": "no-store",
    })


def _sheets(cells: List[str]) -> str:
    """Карточки по листам А4: по 8 на лист, пустые места — пустые ячейки, метки реза на полях."""
    sheets = []
    for start in range(0, len(cells), CARDS_PER_SHEET):
        chunk = cells[start:start + CARDS_PER_SHEET]
        filler = '<div class="cell blank"></div>' * (CARDS_PER_SHEET - len(chunk))
        sheets.append(f'<section class="a4"><div class="a4-grid">{"".join(chunk)}{filler}</div>{_MARKS}</section>')
    return '<div class="sheets" id="sheets" data-light>' + "".join(sheets) + "</div>"


# ── Карточки сотрудников: код для бота, QR и вход в панель ───────────────────

POST_SHORT = {db.POST_DIRECTOR: "директор", db.POST_HEAD_PRIMARY: "завуч нач.",
              db.POST_HEAD_SECONDARY: "завуч сред.", db.POST_TEACHER: "учитель"}


def staff_qr_target(user: Dict[str, Any]) -> str:
    """QR сотрудника — в бот по его коду; пока имя бота неизвестно — на вход в панель."""
    return config.staff_link(user.get("bot_code") or "") or config.site_url("/login")


def _staff_or_404(user_id: int, me: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    """Сотрудник для карточки и QR. В них код для бота — по нему входят в панель, поэтому
    карточку администратора видят только суперадмин и сам администратор."""
    user = db.find_user(db.load_db(), user_id)
    if not user:
        raise HTTPException(404, "Пользователь не найден")
    if not (db.can_manage_user(me, user) or (me and me["id"] == user["id"])):
        raise HTTPException(403, "Карточку администратора печатает только суперадмин")
    return user


@router.get("/api/users/{user_id}/qr.png")
def staff_qr(user_id: int, size: int = 10, me: Dict[str, Any] = Depends(require_superadmin)):
    user = _staff_or_404(user_id, me)
    png = _qr_png(staff_qr_target(user), box_size=max(4, min(20, size)))
    return Response(png, media_type="image/png", headers={"Cache-Control": "no-store"})


@router.get("/api/checkin/my/qr.png")
def my_qr(size: int = 10, me: Dict[str, Any] = Depends(require_panel)):
    """Свой QR в бот — для «Моего кабинета»: навести телефон на экран компьютера."""
    png = _qr_png(staff_qr_target(me), box_size=max(4, min(20, size)))
    return Response(png, media_type="image/png", headers={"Cache-Control": "no-store"})


def _posts_label(user: Dict[str, Any], school_id: Optional[int]) -> str:
    """«учитель», «директор, учитель» — в этой школе; без школы — по всем школам без повторов."""
    if school_id is not None:
        posts = db.posts_in(user, school_id)
    else:
        posts = [p for p in db.POSTS if any(p in v for v in (user.get("posts") or {}).values())]
    return ", ".join(POST_SHORT[p] for p in db.POSTS if p in posts) or ("администратор" if db.is_superadmin(user) else "сотрудник")


def _staff_card_html(user: Dict[str, Any], school: str, post: str, site: str, bot: bool) -> str:
    """Карточка сотрудника — как у ученика: школа и должность, имя, QR в бот и код 4+4,
    ниже вход в панель (адрес, логин, пароль — пока сотрудник не сменил его сам)."""
    name = html.escape(user.get("name") or user.get("login") or "")
    code = html.escape(user.get("bot_code") or "")
    login = html.escape(user.get("login") or "—")
    shown = user.get("password_shown")
    password = f"<b>{html.escape(shown)}</b>" if shown else "<i>свой пароль</i>"
    long_login = " long" if len(user.get("login") or "") > 20 else ""
    size = " xlong" if len(user.get("name") or "") > 28 else " long" if len(user.get("name") or "") > 22 else ""
    label = html.escape(post)
    if bot and code:
        side = f"""<div class="c-side">
            <span class="c-caps">Код для бота</span>
            <span class="c-code" aria-label="{code}">{code[:4]}<span class="gap"></span>{code[4:]}</span>
            <span class="c-hint">Наведите камеру телефона на QR — откроется бот для отметок. Или отправьте боту код.</span>
            <span class="c-web">
              <span class="c-caps">Панель учителя</span>
              <span class="c-site">{site}</span>
              <span class="c-cred{long_login}">логин <b>{login}</b></span>
              <span class="c-cred">пароль {password}</span>
            </span>
          </div>"""
    else:
        side = f"""<div class="c-side web-only">
            <span class="c-caps">Вход в панель</span>
            <span class="c-hint">Наведите камеру на QR — откроется страница входа. Telegram-бот пока не подключён.</span>
            <span class="c-web">
              <span class="c-site">{site}</span>
              <span class="c-cred big{long_login}">логин <b>{login}</b></span>
              <span class="c-cred big">пароль {password}</span>
            </span>
          </div>"""
    return f"""
    <div class="cell" data-id="{user['id']}">
      <button class="pick no-print" type="button" aria-pressed="true" aria-label="Убрать из печати: {name}"
              onclick="togglePick(this)"><span class="box"><svg class="ic"><use href="#i-check"></use></svg></span></button>
      <div class="frame"><div class="card">
        <div class="deco-nb" aria-hidden="true"><span><svg class="ic"><use href="#i-star"></use></svg></span></div>
        {_SKY_MARK}
        <div class="deco-stk" aria-hidden="true"><span>{label}</span></div>
        <div class="deco-q" aria-hidden="true">КАРТОЧКА СОТРУДНИКА</div>
        <div class="c-top"><span class="c-school">{html.escape(school)}</span><span class="c-class">{label}</span></div>
        <div class="c-name{size}" title="{name}">{name}</div>
        <div class="c-row">
          <img class="qr" src="{config.URL_PREFIX}/api/users/{user['id']}/qr.png?size=10" alt="QR-код для бота: {name}">
          {side}
        </div>
      </div></div>
    </div>"""


def _staff_page(request: Request, users: List[Dict[str, Any]], school: Optional[Dict[str, Any]],
                heading: str, back_hash: str, back_label: str) -> HTMLResponse:
    bot = bool(config.BOT_USERNAME)
    site = html.escape(config.site_url("/login").replace("https://", "").replace("http://", ""))
    school_id = school["id"] if school else None
    all_schools = db.load_db().get("schools", [])
    cells = []
    for user in users:
        school_ids = {int(k) for k in (user.get("posts") or {})}
        name = school["name"] if school else ", ".join(
            s["name"] for s in all_schools if s["id"] in school_ids) or config.SCHOOL_NAME
        cells.append(_staff_card_html(user, name, _posts_label(user, school_id), site, bot))
    count = len(users)
    if users:
        body = _sheets(cells)
        pages = (count + CARDS_PER_SHEET - 1) // CARDS_PER_SHEET
        sub = f" · {pages} {_plural(pages, 'лист', 'листа', 'листов')} А4, по {CARDS_PER_SHEET} карточек"
    else:
        body = '<p class="empty">В этой школе пока нет сотрудников.</p>'
        sub = ""
    theme = themes.school_theme(school) if school else themes.first_school_theme(db.load_db())
    where = school["name"] if school else (users[0].get("name", "") if users else "")
    return _print_page(request, theme, heading, heading, f"{where} · сотрудников: {count}{sub}",
                       body, back_hash, back_label)


def _leaders_first(school_id: int):
    def key(user: Dict[str, Any]):
        lead = any(p in db.ADMIN_POSTS for p in db.posts_in(user, school_id))
        return (0 if lead else 1, (user.get("name") or "").lower())
    return key


@router.get("/cards/staff/{user_id}", response_class=HTMLResponse,
            dependencies=[Depends(require_superadmin_page)])
def staff_card(user_id: int, request: Request):
    """Карточка одного сотрудника: из окна сотрудника — «Карточка»."""
    user = _staff_or_404(user_id, panel_user(request))
    return _staff_page(request, [user], None, f"Карточка сотрудника: {user.get('name', '')}", f"#users/{user_id}",
                       "К сотруднику")


@router.get("/cards/school/{school_id}/staff", response_class=HTMLResponse,
            dependencies=[Depends(require_superadmin_page)])
def school_staff_cards(school_id: int, request: Request):
    """Карточки всех сотрудников школы: сначала руководство, потом учителя."""
    database = db.load_db()
    school = next((s for s in database.get("schools", []) if s["id"] == school_id), None)
    if not school:
        raise HTTPException(404, "Школа не найдена")
    users = [u for u in database.get("users", []) if str(school_id) in (u.get("posts") or {})]
    users.sort(key=_leaders_first(school_id))
    return _staff_page(request, users, school, f"Карточки сотрудников — {school['name']}",
                       f"#schools/{school_id}", "К школе")

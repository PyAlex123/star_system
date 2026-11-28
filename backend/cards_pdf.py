"""Карточки учеников в PDF — для архива «Скачать все карточки школы».

То же содержание, что у страницы печати (routers/cards.py, `_card_html`): школа и класс, имя,
QR 32 мм, код для бота 4+4 и вход через сайт; без бота — вход на сайте крупно. Лист А4, поля 10 мм,
8 карточек 2×4 по 95×69,25 мм, метки реза на полях.

Рисует Pillow — новых библиотек нет. Лист — картинка 300 dpi в оттенках серого, оформление
печатное ч/б (палитра из static/css/cards.css): читается на любом принтере, в любой теме школы.
Шрифты — наши woff2 из static/fonts: кириллица и латиница лежат в разных файлах, поэтому строка
рисуется кусками — каждый символ шрифтом своего подмножества.
"""
import io
import zipfile
from functools import lru_cache
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple

import qrcode
from PIL import Image, ImageDraw, ImageFont, features

from . import config

DPI = 300
PAGE_W, PAGE_H = 2480, 3508                    # А4 при 300 dpi
PER_SHEET = 8

INK, INK_2, INK_3, CUT, PAPER = 0, 58, 107, 185, 255     # #000, #3A3A3A, #6B6B6B, #B9B4AA (серым), бумага
BW_THRESHOLD = 160                                        # темнее — чёрное при переводе листа в 1 бит

FONTS = config.STATIC_DIR / "fonts"
UI = ("golos-latin.woff2", "golos-cyrillic.woff2")
MONO = ("jetbrains-mono-latin.woff2", "jetbrains-mono-cyrillic.woff2")


def mm(value: float) -> int:
    return round(value * DPI / 25.4)


def pt(value: float) -> int:
    return round(value * DPI / 72)


# ── Шрифты ───────────────────────────────────────────────────────────────────

@lru_cache(maxsize=128)
def _font(name: str, size: int, weight: int) -> ImageFont.FreeTypeFont:
    font = ImageFont.truetype(str(FONTS / name), size)
    try:
        font.set_variation_by_axes([weight])          # Golos и JetBrains Mono — переменные: ось толщины
    except (OSError, ValueError):
        pass
    return font


def _is_cyrillic(ch: str) -> bool:
    return "Ѐ" <= ch <= "ԯ" or ch in "№"


def _runs(text: str, family: Tuple[str, str], size: int, weight: int):
    """Куски строки одного шрифта: латиница и знаки — из latin-файла, кириллица — из cyrillic."""
    runs: List[Tuple[str, ImageFont.FreeTypeFont]] = []
    for ch in text:
        font = _font(family[1] if _is_cyrillic(ch) else family[0], size, weight)
        if runs and runs[-1][1] is font:
            runs[-1] = (runs[-1][0] + ch, font)
        else:
            runs.append((ch, font))
    return runs


def text_width(text: str, size: int, weight: int = 400, family=UI, tracking: float = 0) -> float:
    width = sum(font.getlength(part) for part, font in _runs(text, family, size, weight))
    return width + tracking * size * max(0, len(text) - 1)


def draw_text(draw: ImageDraw.ImageDraw, xy: Tuple[float, float], text: str, size: int, weight: int = 400,
              fill: int = INK, family=UI, tracking: float = 0) -> float:
    """Строка с верхнего края xy. tracking — разрядка в долях кегля (для подписей капсом)."""
    x, y = xy
    for part, font in _runs(text, family, size, weight):
        if tracking:
            for ch in part:
                draw.text((x, y), ch, font=font, fill=fill)
                x += font.getlength(ch) + tracking * size
        else:
            draw.text((x, y), part, font=font, fill=fill)
            x += font.getlength(part)
    return x


def fit(text: str, width: float, sizes: Sequence[int], weight: int = 400, family=UI) -> Optional[int]:
    """Самый крупный кегль из sizes, при котором строка влезает в ширину; None — не влезает ни в один."""
    return next((s for s in sizes if text_width(text, s, weight, family) <= width), None)


def wrap(text: str, width: float, size: int, weight: int = 400, family=UI) -> List[str]:
    """Перенос по словам; слово длиннее строки — по символам (логины, адреса)."""
    lines: List[str] = []
    line = ""
    for word in text.split():
        trial = f"{line} {word}".strip()
        if text_width(trial, size, weight, family) <= width:
            line = trial
            continue
        if line:
            lines.append(line)
        line = ""
        for ch in word:
            if text_width(line + ch, size, weight, family) > width and line:
                lines.append(line)
                line = ""
            line += ch
    if line:
        lines.append(line)
    return lines


def ellipsis(text: str, width: float, size: int, weight: int = 400, family=UI) -> str:
    if text_width(text, size, weight, family) <= width:
        return text
    while text and text_width(text + "…", size, weight, family) > width:
        text = text[:-1]
    return text.rstrip() + "…"


# ── QR ───────────────────────────────────────────────────────────────────────

def qr_image(data: str, side: int) -> Image.Image:
    """QR не больше side пикселей, модули — целым числом пикселей (без размытия при печати)."""
    qr = qrcode.QRCode(error_correction=qrcode.constants.ERROR_CORRECT_M, box_size=1, border=4)
    qr.add_data(data)
    qr.make(fit=True)
    modules = qr.modules_count + 2 * qr.border
    box = max(1, side // modules)
    image = qr.make_image(fill_color="black", back_color="white").get_image().convert("L")
    return image.resize((modules * box, modules * box), Image.NEAREST)


# ── Карточка ─────────────────────────────────────────────────────────────────

def card_lines(card: Dict[str, Any]) -> Dict[str, Any]:
    """Что печатается на карточке (без рисования) — проверяется тестами.
    Пароль — только пока ребёнок не сменил его сам: после смены он известен лишь ему."""
    shown = card.get("password_shown")
    code = card.get("token") or ""
    return {
        "school": (card.get("school") or "").upper(),
        "class": card.get("class") or "",
        "name": card.get("name") or "",
        "code": f"{code[:4]} {code[4:]}".strip(),
        "site": card.get("site") or "",
        "login": card.get("login") or "—",
        "password": shown or "свой пароль",
        "password_known": bool(shown),
        "bot": bool(card.get("bot", True)),
    }


def draw_card(page: Image.Image, left: int, top: int, card: Dict[str, Any]) -> None:
    """Карточка в ячейке 95×69,25 мм с левым верхним углом (left, top)."""
    draw = ImageDraw.Draw(page)
    lines = card_lines(card)
    cw, ch = mm(95), mm(69.25)
    # Рамка реза ячейки — тонкая серая, сама карточка — двойная рамка «как у грамоты»
    outer = (left + mm(2.2), top + mm(2.2), left + cw - mm(2.2), top + ch - mm(2.2))
    draw.rounded_rectangle(outer, radius=mm(2.2), outline=INK_2, width=max(2, mm(0.3)))
    inner = (outer[0] + mm(0.9), outer[1] + mm(0.9), outer[2] - mm(0.9), outer[3] - mm(0.9))
    draw.rounded_rectangle(inner, radius=mm(1.6), outline=INK_3, width=max(1, mm(0.12)))

    x0, y0 = inner[0] + mm(3.2), inner[1] + mm(3)
    x1, y1 = inner[2] - mm(3.2), inner[3] - mm(3)
    width = x1 - x0

    # Школа капсом слева, класс — тёмной плашкой справа
    chip_size = pt(8)
    chip_w = text_width(lines["class"], chip_size, 700) + mm(3.2)
    chip_h = mm(4.4)
    draw.rounded_rectangle((x1 - chip_w, y0 - mm(0.6), x1, y0 - mm(0.6) + chip_h), radius=mm(1), fill=INK)
    draw_text(draw, (x1 - chip_w + mm(1.6), y0 - mm(0.35)), lines["class"], chip_size, 700, PAPER)
    school_w = width - chip_w - mm(3)
    school = ellipsis(lines["school"], school_w / 1.08, pt(6.5), 600)
    draw_text(draw, (x0, y0 + mm(0.3)), school, pt(6.5), 600, INK, tracking=0.14)

    # Имя: уменьшаем кегль, пока не влезет; не влезло и в 9 pt — две строки
    y = y0 + mm(6.2)
    name_size = fit(lines["name"], width, [pt(s) for s in (13, 12, 11, 10, 9.5, 9)], 700)
    if name_size:
        draw_text(draw, (x0, y), lines["name"], name_size, 700, INK)
    else:
        rows = wrap(lines["name"], width, pt(9.5), 700)[:2]
        for i, row in enumerate(rows):
            draw_text(draw, (x0, y - mm(1) + i * pt(9.5) * 1.15), ellipsis(row, width, pt(9.5), 700), pt(9.5), 700, INK)

    # QR 32 мм у нижнего края, справа — код и вход
    qr = qr_image(card.get("qr") or "", mm(32))
    qx, qy = x0 - mm(1.4), y1 - qr.height + mm(1.4)
    page.paste(qr, (int(qx), int(qy)))
    sx = int(qx + qr.width + mm(2.2))
    side_w = x1 - sx

    def caps(text: str, at: float) -> None:
        draw_text(draw, (sx, at), text, pt(6), 600, INK_2, tracking=0.12)

    # Правая колонка рисуется сверху вниз и кончается у нижнего края QR; если не помещается
    # рядом с QR — начинается выше него (над QR место есть), но строки не наезжают друг на друга
    caps_h, hint_line = pt(6) * 1.5, pt(7) * 1.3
    if lines["bot"]:
        code_size = fit(lines["code"], side_w, [pt(s) for s in (15, 14, 13, 12)], 700, MONO) or pt(12)
        hint = wrap("Наведи камеру на QR — откроется бот. Если камера не читает, отправь боту код.", side_w, pt(7))[:3]
        top_h = caps_h + code_size * 1.3 + hint_line * len(hint)
        web_caps, cred_size, value_size = "БЕЗ TELEGRAM — ЧЕРЕЗ САЙТ", pt(6.5), pt(7)
    else:
        code_size = 0
        hint = wrap("Наведи камеру на QR — откроется страница входа. Введи пароль с карточки.", side_w, pt(7))[:3]
        top_h = caps_h + hint_line * len(hint)
        web_caps, cred_size, value_size = "", pt(8), pt(9)
    line_h = value_size * 1.32
    block_h = mm(1.4) + (caps_h if web_caps else 0) + line_h * 3
    gap = mm(1.8)
    bottom = qy + qr.height - mm(1.4)                 # нижний край чёрных модулей QR
    sy = int(min(qy + mm(1.4), bottom - top_h - gap - block_h))

    if lines["bot"]:
        caps("КОД ДЛЯ БОТА", sy)
        draw_text(draw, (sx, sy + caps_h), lines["code"], code_size, 700, INK, MONO)
        hint_y = sy + caps_h + code_size * 1.3
    else:
        caps("ВХОД НА САЙТЕ", sy)
        hint_y = sy + caps_h
    for i, row in enumerate(hint):
        draw_text(draw, (sx, hint_y + i * hint_line), row, pt(7), 400, INK)

    # Вход через сайт — под пунктирной чертой
    rows: List[Tuple[str, str, bool]] = [("логин", lines["login"], True),
                                         ("пароль", lines["password"], lines["password_known"])]
    wy = int(max(sy + top_h + gap, bottom - block_h))
    for dx in range(sx, int(x1), mm(1.6)):
        draw.line((dx, wy, min(dx + mm(0.8), x1), wy), fill=INK_3, width=max(1, mm(0.2)))
    wy += mm(1.4)
    if web_caps:
        caps(web_caps, wy)
        wy += int(pt(6) * 1.5)
    site_size = fit(lines["site"], side_w, [value_size, pt(6.5), pt(6), pt(5.5)], 500, MONO) or pt(5.5)
    draw_text(draw, (sx, wy), lines["site"], site_size, 500, INK, MONO)
    wy += int(line_h)
    for label, value, mono in rows:
        lx = draw_text(draw, (sx, wy + (value_size - cred_size) * 0.6), label, cred_size, 400, INK_2) + mm(1.4)
        family, weight = (MONO, 600) if mono else (UI, 400)
        size = fit(value, x1 - lx, [value_size, pt(6.5), pt(6), pt(5.5), pt(5)], weight, family) or pt(5)
        draw_text(draw, (lx, wy), value if text_width(value, size, weight, family) <= x1 - lx
                  else ellipsis(value, x1 - lx, size, weight, family), size, weight, INK if mono else INK_2, family)
        wy += int(line_h)


def _marks(draw: ImageDraw.ImageDraw) -> None:
    """Метки реза на полях: вертикали по краям колонок, горизонтали по краям рядов — как на странице печати."""
    w = max(2, mm(0.2))
    for x in (10, 105, 200):
        for t in (3, 289):
            draw.rectangle((mm(x) - w // 2, mm(t), mm(x) + w // 2, mm(t + 5)), fill=INK)
    for y in (10, 79.25, 148.5, 217.75, 287):
        for left in (3, 202):
            draw.rectangle((mm(left), mm(y) - w // 2, mm(left + 5), mm(y) + w // 2), fill=INK)


def sheet(cards: Sequence[Dict[str, Any]]) -> Image.Image:
    """Лист А4 с до 8 карточек."""
    page = Image.new("L", (PAGE_W, PAGE_H), PAPER)
    draw = ImageDraw.Draw(page)
    _marks(draw)
    for i, card in enumerate(cards[:PER_SHEET]):
        left = mm(10) + (i % 2) * mm(95)
        top = mm(10) + (i // 2) * mm(69.25)
        # Пунктир реза по краю ячейки
        box = (left, top, left + mm(95), top + mm(69.25))
        for x in range(box[0], box[2], mm(2)):
            draw.line((x, box[1], min(x + mm(1), box[2]), box[1]), fill=CUT, width=1)
            draw.line((x, box[3], min(x + mm(1), box[2]), box[3]), fill=CUT, width=1)
        for y in range(box[1], box[3], mm(2)):
            draw.line((box[0], y, box[0], min(y + mm(1), box[3])), fill=CUT, width=1)
            draw.line((box[2], y, box[2], min(y + mm(1), box[3])), fill=CUT, width=1)
        draw_card(page, left, top, card)
    return page


def class_pdf(cards: Sequence[Dict[str, Any]]) -> bytes:
    """PDF класса: листы А4 по 8 карточек."""
    pages = [sheet(cards[i:i + PER_SHEET]) for i in range(0, len(cards), PER_SHEET)] or [sheet([])]
    if features.check("libtiff"):
        # Чистый ч/б 300 dpi (CCITT G4): ~40 КБ на лист вместо ~800 КБ в оттенках серого, края чёткие.
        # Серые линии реза (светлее порога) пропадают — метки на полях остаются.
        pages = [page.point(lambda v: 0 if v < BW_THRESHOLD else 255, "1") for page in pages]
    buffer = io.BytesIO()
    pages[0].save(buffer, "PDF", save_all=True, append_images=pages[1:], resolution=DPI,
                  title="Карточки учеников", producer="Звёзды")
    return buffer.getvalue()


def safe_name(name: str) -> str:
    """Имя файла внутри архива: без знаков, которые запрещены в Windows."""
    cleaned = "".join("_" if ch in '\\/:*?"<>|' else ch for ch in name).strip(" .")
    return cleaned or "класс"


def school_zip(classes: Iterable[Tuple[str, Sequence[Dict[str, Any]]]]) -> bytes:
    """Архив: по PDF на класс. Класс без учеников — без файла; одинаковые названия — с номером."""
    buffer = io.BytesIO()
    used: set = set()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, cards in classes:
            if not cards:
                continue
            base = safe_name(name)
            file, n = f"{base}.pdf", 2
            while file.lower() in used:
                file, n = f"{base} ({n}).pdf", n + 1
            used.add(file.lower())
            archive.writestr(file, class_pdf(cards))
    return buffer.getvalue()

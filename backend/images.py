"""Обработка загружаемых картинок: аватары детей, фотографии призов и картинки из чатов сотрудников."""
import io
import secrets
from pathlib import Path
from typing import Any, Callable, Optional, Tuple

import anyio
from fastapi import HTTPException, UploadFile, status
from PIL import Image, ImageOps, UnidentifiedImageError

from . import config

ALLOWED_FORMATS = ("JPEG", "PNG", "WEBP", "GIF", "BMP")

# Предел по точкам — по заголовку файла, до распаковки. PNG в 20 КБ может оказаться картинкой
# 13000×13000 и занять в памяти больше полугигабайта. 40 Мп — больше любого снимка телефона,
# который укладывается в 5 МБ, и любого снимка экрана.
MAX_PIXELS = 40_000_000
Image.MAX_IMAGE_PIXELS = MAX_PIXELS     # вдвое больше Pillow сам не откроет даже заголовок

_work: Optional[anyio.CapacityLimiter] = None


async def process(func: Callable[..., Any], *args: Any) -> Any:
    """Обработка картинки — в отдельном потоке и по одной за раз.

    В общем потоке сервера она останавливала бы на это время весь сайт и бота, а несколько
    больших картинок разом заняли бы всю память. Ждущие загрузки потоки не занимают."""
    global _work
    if _work is None:
        _work = anyio.CapacityLimiter(1)
    return await anyio.to_thread.run_sync(lambda: func(*args), limiter=_work)


async def read_upload(file: UploadFile) -> bytes:
    """Читает файл с ограничением по размеру."""
    data = await file.read(config.MAX_UPLOAD_BYTES + 1)
    if len(data) > config.MAX_UPLOAD_BYTES:
        mb = config.MAX_UPLOAD_BYTES // (1024 * 1024)
        raise HTTPException(status.HTTP_413_CONTENT_TOO_LARGE,
                            f"Файл слишком большой, максимум {mb} МБ")
    if not data:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Пустой файл")
    return data


def _too_big() -> HTTPException:
    return HTTPException(status.HTTP_413_CONTENT_TOO_LARGE,
                         "Картинка слишком большая по размеру — уменьшите её и попробуйте снова")


def _open(data: bytes, need: int) -> Image.Image:
    """Открывает картинку и проверяет, что это действительно изображение.

    need — сколько точек нужно результату по стороне: JPEG сразу читается уменьшенным
    (не меньше need), остальные форматы — целиком, но не больше MAX_PIXELS."""
    try:
        # Только наши форматы: остальные декодеры Pillow (TIFF, PSD, ICO…) до файла не допускаем
        image = Image.open(io.BytesIO(data), formats=ALLOWED_FORMATS)
    except UnidentifiedImageError:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST,
            "Не удалось распознать картинку. Подойдут JPG, PNG или WEBP. "
            "Фото с iPhone в формате HEIC сначала сохраните как JPG.",
        )
    except Image.DecompressionBombError:
        raise _too_big()
    except Exception:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Файл повреждён или это не картинка")

    width, height = image.size
    if width * height > MAX_PIXELS:
        raise _too_big()
    try:
        if image.format in ("JPEG", "MPO"):      # MPO — JPEG с телефона с несколькими кадрами
            image.draft(None, (need, need))
        image.load()
    except Exception:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Файл повреждён или это не картинка")

    # Телефоны пишут ориентацию в EXIF — разворачиваем, иначе фото ляжет боком
    image = ImageOps.exif_transpose(image)
    return image.convert("RGB")


def save_square(data: bytes, destination: Path, size: int = config.AVATAR_SIZE) -> None:
    """Обрезает по центру в квадрат и сохраняет WEBP — для аватаров."""
    image = _open(data, size)
    square = ImageOps.fit(image, (size, size), method=Image.LANCZOS, centering=(0.5, 0.4))
    destination.parent.mkdir(parents=True, exist_ok=True)
    square.save(destination, "WEBP", quality=88, method=5)


def save_wide(data: bytes, destination: Path,
              box: Tuple[int, int] = (config.PRIZE_IMAGE_WIDTH, int(config.PRIZE_IMAGE_WIDTH * 0.75))) -> None:
    """Заполняет рамку 4:3 фотографией приза (обрезка по центру) и сохраняет WEBP.

    Раньше фото вписывалось в рамку на белом фоне: вертикальный снимок с телефона
    получал белые полосы по бокам, а в тёмной теме они особенно бросались в глаза.
    Окно приза в панели показывает ту же обрезку, так что учитель видит результат
    до сохранения.
    """
    image = _open(data, max(box))
    framed = ImageOps.fit(image, box, method=Image.LANCZOS, centering=(0.5, 0.5))
    destination.parent.mkdir(parents=True, exist_ok=True)
    framed.save(destination, "WEBP", quality=82, method=5)


def save_fit(data: bytes, destination: Path, side: int = config.CHAT_IMAGE_SIDE) -> None:
    """Уменьшает так, чтобы длинная сторона была не больше side (без обрезки), и сохраняет WEBP —
    для картинок в чатах: снимок доски или документа должен остаться целиком."""
    image = _open(data, side)
    image.thumbnail((side, side), Image.LANCZOS)
    destination.parent.mkdir(parents=True, exist_ok=True)
    image.save(destination, "WEBP", quality=80, method=5)


# ── Где лежат загрузки ───────────────────────────────────────────────────────

UPLOADS_URL = "/static/uploads/"


def new_avatar_name() -> str:
    """Случайное имя для фото ребёнка.

    Раньше файл назывался по номеру ученика (student-101.webp): адрес угадывался
    перебором, и фотографии детей мог собрать кто угодно без входа.
    """
    return f"avatar-{secrets.token_hex(12)}.webp"


def new_chat_image_name() -> str:
    """Случайное имя картинки из чата: адрес не угадать перебором."""
    return f"chat-{secrets.token_hex(12)}.webp"


def upload_path(url: Optional[str]) -> Optional[Path]:
    """Файл на диске по адресу из базы. Только внутри каталога загрузок."""
    if not url or not url.startswith(UPLOADS_URL):
        return None
    relative = url.split("?", 1)[0][len(UPLOADS_URL):]
    root = config.UPLOADS_DIR.resolve()
    path = (root / relative).resolve()
    if root not in path.parents:
        return None
    return path


def drop_upload(url: Optional[str]) -> None:
    """Удаляет загруженный файл. Ссылки на встроенные картинки не трогает."""
    path = upload_path(url)
    if path:
        path.unlink(missing_ok=True)


def avatar_upload_url(student) -> Optional[str]:
    """Адрес загруженного фото ученика, если аватар — его собственное фото."""
    avatar = (student or {}).get("avatar") or {}
    return avatar.get("value") if avatar.get("type") == "photo" else None

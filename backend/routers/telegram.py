"""Приём обновлений от Telegram в режиме webhook.

Включается переменной USE_WEBHOOK=1. В режиме long polling маршрут отвечает 404 —
снаружи не видно даже того, что такая возможность есть.
"""
import hmac
import logging

from fastapi import APIRouter, HTTPException, Request, Response, status

from .. import config
from ..bot import bot as bot_module

log = logging.getLogger("stars.bot")
router = APIRouter(tags=["telegram"], include_in_schema=False)


@router.post("/telegram/{secret}")
async def telegram_webhook(secret: str, request: Request):
    if not config.USE_WEBHOOK or not config.WEBHOOK_SECRET:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Not Found")

    # Секрет в пути: случайный запрос к /telegram/... не должен ничего сообщать о системе
    if not hmac.compare_digest(secret.encode(), config.WEBHOOK_SECRET.encode()):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Not Found")

    # В заголовке Telegram присылает второй, отдельный секрет (config.WEBHOOK_HEADER_SECRET):
    # адрес webhook мог попасть в журналы прокси, а заголовок туда не пишется
    header = request.headers.get("X-Telegram-Bot-Api-Secret-Token", "")
    if not hmac.compare_digest(header.encode(), config.WEBHOOK_HEADER_SECRET.encode()):
        log.warning("Запрос на webhook без правильного заголовка — отклонён")
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Forbidden")

    try:
        payload = await request.json()
    except Exception:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Ожидался JSON")

    await bot_module.feed_webhook_update(payload)
    # Telegram важен только код ответа: тело он не читает
    return Response(status_code=status.HTTP_200_OK)


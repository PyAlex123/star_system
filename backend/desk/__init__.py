"""Рабочий стол учителя: задачи от руководства центра и просьбы учителей (MDs/08-teacher-desk.md, этап 4).

store.py — SQLite data/desk.sqlite3 (задачи, комментарии, «просмотрено», очередь сообщений в Telegram);
logic.py — чистые функции: корзины по срокам, переходы статусов, кто что видит.
Маршруты — backend/routers/desk.py, отправка сообщений — backend/checkin/notify.py (drain).
"""

# ── Шаг 1: интерфейс на React (frontend/ → static/dist) ─────────────────────
# Node нужен только здесь: в итоговый образ попадают готовые файлы сборки.
# Пакеты — строго по package-lock.json (npm ci); средства тестов (--omit=dev) не ставятся.
FROM node:22-slim AS frontend

WORKDIR /build/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

# ── Шаг 2: приложение ────────────────────────────────────────────────────────
FROM python:3.12-slim

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PIP_NO_CACHE_DIR=1 \
    DATA_DIR=/app/data

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY backend/ ./backend/
COPY static/ ./static/
COPY --from=frontend /build/static/dist ./static/dist
COPY app.py ./
# Без сборки интерфейса страницы на React не откроются — сборка остановится здесь,
# а работающий контейнер останется прежним
RUN python -c "import json; m = json.load(open('static/dist/.vite/manifest.json')); assert any(v.get('isEntry') for v in m.values())"
# Карточки в PDF рисует Pillow нашими шрифтами woff2. Не читает их — сборка остановится здесь,
# а работающий контейнер останется прежним
RUN python -c "from PIL import ImageFont; ImageFont.truetype('static/fonts/golos-cyrillic.woff2', 12); ImageFont.truetype('static/fonts/jetbrains-mono-latin.woff2', 12)"
# Из scripts/ серверу нужен только сброс пароля панели; генераторы картинок — нет
COPY scripts/reset_user_password.py ./scripts/

# Приложение пишет только в /app/data — его монтируют томом с хоста.
# Работаем не от root: если контейнер взломают, прав будет минимум.
RUN useradd --create-home --uid 10001 stars \
    && mkdir -p /app/data/uploads/avatars /app/data/uploads/prizes \
    && chown -R stars:stars /app

USER stars

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
    CMD python -c "import urllib.request;urllib.request.urlopen('http://127.0.0.1:8000/healthz',timeout=4)"

# --proxy-headers нужен за nginx: без него приложение считает соединение
# незащищённым и ставит cookie учителя без флага secure.
CMD ["uvicorn", "backend.main:app", \
     "--host", "0.0.0.0", "--port", "8000", \
     "--proxy-headers", "--forwarded-allow-ips", "*"]

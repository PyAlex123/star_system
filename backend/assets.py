"""Версии CSS и JS в адресах: долгий кеш без риска показать старую версию.

Раньше CSS и JS отдавались с «no-cache»: при каждом открытии страницы браузер
перепроверял каждый файл у сервера — по запросу на файл, на мобильном интернете
это заметно. Теперь адрес несёт отметку версии (theme.css?v=3f9a1c2b0e), такой
адрес кешируется навсегда, а после обновления файла меняется сама отметка —
и браузер сразу берёт новый файл.

Отметка считается из содержимого, а не из времени изменения: пересборка
Docker-образа без изменений в файле не сбрасывает кеш у детей.
"""
import hashlib
import json
import re
from typing import Dict, Tuple

from . import config

_cache: Dict[str, Tuple[int, int, str]] = {}

# Ссылки на наши CSS и JS внутри HTML: "/static/css/app.css" или "{{BASE}}/static/js/app.js"
ASSET_LINK = re.compile(r'(/static/((?:css|js)/[\w.-]+\.(?:css|js)))(")')


def version(relative: str) -> str:
    """Короткая отметка версии файла из static/, например 'css/theme.css'."""
    path = config.STATIC_DIR / relative
    stat = path.stat()
    cached = _cache.get(relative)
    if cached and cached[0] == stat.st_mtime_ns and cached[1] == stat.st_size:
        return cached[2]
    digest = hashlib.md5(path.read_bytes()).hexdigest()[:10]
    _cache[relative] = (stat.st_mtime_ns, stat.st_size, digest)
    return digest


def versioned(relative: str) -> str:
    """Адрес файла с отметкой версии: /static/css/theme.css?v=…"""
    return f"/static/{relative}?v={version(relative)}"


def add_versions(html: str) -> str:
    """Дописывает отметку версии ко всем ссылкам на наши CSS и JS в странице."""
    return ASSET_LINK.sub(lambda m: f"{m.group(1)}?v={version(m.group(2))}{m.group(3)}", html)


def files_stamp() -> int:
    """Сумма времён изменения всех CSS и JS и manifest сборки — чтобы кеш готовых страниц
    обновлялся, когда меняется любой из подключённых файлов. Каталога static/js нет с переноса
    интерфейса на React (скрипты — в static/dist); если он появится, его файлы тоже учитываются."""
    total = 0
    for folder in ("css", "js"):
        directory = config.STATIC_DIR / folder
        if directory.is_dir():
            for path in directory.iterdir():
                total += path.stat().st_mtime_ns
    manifest = manifest_file()
    if manifest.is_file():
        total += manifest.stat().st_mtime_ns
    return total


# ── Сборка на React: теги входа из manifest.json ─────────────────────────────
#
# Vite кладёт в static/dist/.vite/manifest.json, какой файл у каждого входа и какие общие куски
# он подключает. В оболочке страницы стоит заполнитель {{BUNDLE teacher}} — на его место встают
# <link rel="modulepreload"> для общих кусков и <script type="module"> самого входа.
#
# Имена файлов сборки уже содержат хеш содержимого — «?v=» к ним не дописываем: модуль с другим
# адресом браузер загрузил бы второй раз (два экземпляра состояния). Адреса — с {{BASE}}: страница
# /m/<код> лежит на два уровня глубже, относительные ссылки из HTML туда не годятся.

BUNDLE_MARK = re.compile(r"\{\{BUNDLE ([a-z][a-z-]*)\}\}")
_manifest: Dict[str, object] = {"stamp": None, "data": None}


class BundleMissing(RuntimeError):
    """Интерфейс не собран: нет manifest.json или в нём нет нужного входа."""


def manifest_file():
    return config.DIST_DIR / ".vite" / "manifest.json"


def manifest() -> dict:
    """manifest.json сборки (кеш по времени изменения). Файл посреди пересборки
    (vite build --watch) может быть недописан — тогда остаётся последний целый."""
    path = manifest_file()
    try:
        stat = path.stat()
    except FileNotFoundError:
        raise BundleMissing("Интерфейс не собран: в каталоге frontend выполните npm run build")
    stamp = (str(path), stat.st_mtime_ns, stat.st_size)
    if _manifest["stamp"] != stamp:
        try:
            _manifest["data"] = json.loads(path.read_text(encoding="utf-8"))
            _manifest["stamp"] = stamp
        except ValueError:
            if _manifest["data"] is None:
                raise BundleMissing("Сборка интерфейса не дописана — подождите и обновите страницу")
    return _manifest["data"]  # type: ignore[return-value]


def bundle_tags(entry: str) -> str:
    """Теги входа entry (src/entries/<entry>.tsx): общие куски — modulepreload, сам вход — module."""
    data = manifest()
    key = f"src/entries/{entry}.tsx"
    chunk = data.get(key)
    if not chunk:
        raise BundleMissing(f"В сборке нет входа «{entry}»: выполните npm run build в каталоге frontend")
    tags: list = []
    seen = set()

    def preload(name: str) -> None:
        if name in seen or name not in data:
            return
        seen.add(name)
        item = data[name]
        for dep in item.get("imports", []):
            preload(dep)
        tags.append(f'<link rel="modulepreload" href="{{{{BASE}}}}/static/dist/{item["file"]}">')

    for dep in chunk.get("imports", []):
        preload(dep)
    for css in chunk.get("css", []):
        tags.append(f'<link rel="stylesheet" href="{{{{BASE}}}}/static/dist/{css}">')
    tags.append(f'<script type="module" src="{{{{BASE}}}}/static/dist/{chunk["file"]}"></script>')
    return "\n".join(tags)


def add_bundles(html: str) -> str:
    """Заполнители {{BUNDLE имя}} → теги входа."""
    return BUNDLE_MARK.sub(lambda m: bundle_tags(m.group(1)), html)

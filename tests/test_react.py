"""Интерфейс на React (frontend/): мост к Vitest и проверке типов, проверки исходников без Node.

`python -m pytest` остаётся одной командой на всё: если есть Node и установлены пакеты
(cd frontend && npm install), здесь же запускаются тесты Vitest и `tsc --noEmit`; без них — пропуск.
Проверки исходников (служебные слова, запреты) Node не требуют."""
import json
import re
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
FRONTEND = ROOT / "frontend"
SRC = FRONTEND / "src"
NPM = shutil.which("npm")
INSTALLED = (FRONTEND / "node_modules" / ".bin").is_dir()

needs_node = pytest.mark.skipif(not (NPM and INSTALLED),
                                reason="нет Node или пакетов frontend (cd frontend && npm install)")


def sources():
    return sorted(p for p in SRC.rglob("*") if p.suffix in (".ts", ".tsx"))


COMMENTS = re.compile(r"/\*.*?\*/|(?<![:\"'`\\])//[^\n]*", re.S)


def code_of(path: Path) -> str:
    """Текст без комментариев: в комментариях можно ссылаться на старые файлы и служебные имена."""
    return COMMENTS.sub("", path.read_text(encoding="utf-8"))


def test_sources_exist():
    assert sources(), "frontend/src пуст"


# ── Запреты в исходниках ─────────────────────────────────────────────────────

# Служебные слова на экране (как tests/test_service_texts.py). initData здесь не ищем: это имя поля
# Telegram WebApp, в коде оно законно; на экране его ловит проверка страниц и тесты компонентов.
# Имена переменных окружения — заглавными: поле ответа сервера bot_username (/healthz) в коде законно.
SERVICE = re.compile(r"(?i:\.env\b)|BOT_TOKEN|BOT_USERNAME|TEACHER_PASSWORD|DEV_LOGIN|\bJWT\b|(?i:uvicorn)")


@pytest.mark.parametrize("path", sources(), ids=lambda p: str(p.relative_to(SRC)))
def test_no_service_words(path):
    found = SERVICE.findall(code_of(path))
    assert not found, f"служебные слова в {path.name}: {found}"


RULES = [
    (re.compile(r"import\.meta\.env"), "настройки сборки в интерфейс не попадают: подпуть — window.APP_BASE"),
    (re.compile(r"dangerouslySetInnerHTML"), "текст — только как текст (escape делает React)"),
    (re.compile(r"""import\s+(?:[^'"]+\s+from\s+)?['"][^'"]+\.css['"]"""),
     "стили — файлы static/css в оболочке страницы, не через сборку"),
    (re.compile(r"\bimport\s*\("), "без динамических import(): старый кусок после выкладки дал бы 404"),
    (re.compile(r"(?<![\w&])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b(?![\w-])"),
     "цвета — только var(--…) из tokens.css"),
    (re.compile(r"fonts\.googleapis|fonts\.gstatic"), "шрифты — локальные woff2"),
]


@pytest.mark.parametrize("path", sources(), ids=lambda p: str(p.relative_to(SRC)))
def test_source_rules(path):
    code = code_of(path)
    problems = [why for rule, why in RULES if rule.search(code)]
    assert not problems, f"{path.name}: " + "; ".join(problems)


def test_student_pages_do_not_import_teacher_panel():
    """Кабинет ученика и опрос не тянут код панели — им важен вес."""
    for page in ("app", "m", "login", "enter"):
        for path in (SRC / "pages" / page).rglob("*.ts*") if (SRC / "pages" / page).is_dir() else []:
            assert "pages/teacher" not in path.read_text(encoding="utf-8"), path


# ── Сборка ───────────────────────────────────────────────────────────────────

def test_lockfile_is_committed():
    assert (FRONTEND / "package-lock.json").is_file(), "Docker ставит пакеты по package-lock.json (npm ci)"
    deps = json.loads((FRONTEND / "package.json").read_text(encoding="utf-8"))["dependencies"]
    for name in ("react", "react-dom", "vite", "typescript"):
        assert name in deps, f"{name} нужен для сборки в Docker (npm ci --omit=dev)"


@pytest.mark.skipif(not (shutil.which("git") and (ROOT / ".git").exists()), reason="не рабочая копия git")
def test_sources_not_ignored_by_git():
    """Исходники интерфейса не скрыты .gitignore: правило `data/` без «/» когда-то прятало
    frontend/src/pages/teacher/data/ — сборка из свежей копии репозитория ломалась."""
    ignored = subprocess.run(["git", "ls-files", "--others", "--ignored", "--exclude-standard", "--directory", "frontend/src"],
                             cwd=ROOT, capture_output=True, text=True, check=True).stdout.split()
    assert ignored == []


MANIFEST = ROOT / "static" / "dist" / ".vite" / "manifest.json"


@pytest.mark.skipif(not MANIFEST.is_file(), reason="интерфейс не собран (cd frontend && npm run build)")
def test_built_manifest():
    data = json.loads(MANIFEST.read_text(encoding="utf-8"))
    entries = {k for k, v in data.items() if v.get("isEntry")}
    assert entries, "в сборке нет входов"
    for key, chunk in data.items():
        assert "css" not in chunk, f"{key}: стили не должны идти через сборку"
        assert not chunk.get("dynamicImports"), f"{key}: динамический import()"
        assert chunk["file"].startswith("assets/")


# Вес страниц для учеников: их открывают на телефонах по мобильной сети. React — около 60 КБ gzip; опрос сейчас
# ~74 КБ, кабинет ~86 КБ. Граница с запасом, чтобы тяжёлая библиотека не пришла незаметно.
BUDGETS_GZIP = {"m": 90 * 1024, "app": 110 * 1024}


def entry_weight(data: dict, entry: str) -> int:
    import gzip
    keys, todo = [], [f"src/entries/{entry}.tsx"]
    while todo:
        key = todo.pop()
        if key not in keys:
            keys.append(key)
            todo.extend(data[key].get("imports", []))
    return sum(len(gzip.compress((MANIFEST.parent.parent / data[k]["file"]).read_bytes(), 9)) for k in keys)


@pytest.mark.skipif(not MANIFEST.is_file(), reason="интерфейс не собран (cd frontend && npm run build)")
@pytest.mark.parametrize("entry", sorted(BUDGETS_GZIP))
def test_student_page_weight(entry):
    size = entry_weight(json.loads(MANIFEST.read_text(encoding="utf-8")), entry)
    assert size <= BUDGETS_GZIP[entry], f"{entry}: {size // 1024} КБ gzip (граница {BUDGETS_GZIP[entry] // 1024})"


# ── Vitest и проверка типов ──────────────────────────────────────────────────

def run_npm(*args, timeout=600):
    return subprocess.run([NPM, *args], cwd=FRONTEND, capture_output=True, text=True, timeout=timeout)


@needs_node
def test_typescript():
    r = run_npm("run", "--silent", "typecheck")
    assert r.returncode == 0, r.stdout[-4000:] + r.stderr[-2000:]


@needs_node
def test_vitest():
    r = run_npm("test", "--silent", "--", "--reporter=dot")
    assert r.returncode == 0, r.stdout[-6000:] + r.stderr[-2000:]


# ── Правила, общие для сервера и интерфейса ──────────────────────────────────

def test_parallel_rule_matches_server():
    """Параллель класса в интерфейсе (shared/lib/classes.ts) и на сервере (stats.parallel_of) — одно правило:
    общая таблица случаев, её проверяет и Vitest."""
    from backend import stats
    cases = json.loads((SRC / "shared" / "lib" / "parallel.cases.json").read_text(encoding="utf-8"))
    assert cases
    for name, parallel in cases:
        assert stats.parallel_of(name) == parallel, name

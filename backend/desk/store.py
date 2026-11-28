"""SQLite «Рабочего стола»: data/desk.sqlite3 — задачи, просьбы, комментарии, «просмотрено»,
чаты сотрудников (этап 6) и очередь сообщений в Telegram.

Почему не JSON-база: задачи и комментарии копятся каждый день (ARCHITECTURE.md §3.2), а JSON
переписывается целиком на каждое изменение. Устроено как «Мониторинг» (backend/monitoring/store.py):
соединение на операцию, режим WAL, записи под одной блокировкой процесса, снимок для бэкапа.

Время — секунды UTC; «сейчас» — checkin.clock.now_utc() (в тестах его останавливают).
Имена автора, исполнителя и закрывшего — снимком: сотрудника могут удалить.
"""
import sqlite3
import threading
from contextlib import contextmanager
from typing import Any, Dict, Iterable, Iterator, List, Optional

from .. import config
from ..checkin import clock

# 1 — задачи и просьбы (этап 4); 2 — чаты: chats, messages, chat_reads (этап 6).
# Схема — только CREATE … IF NOT EXISTS: старая база дописывается новыми таблицами.
SCHEMA_VERSION = 2

_write_lock = threading.RLock()
_ready_for: Optional[str] = None

SCHEMA = """
CREATE TABLE IF NOT EXISTS tasks (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    kind           TEXT NOT NULL,                 -- task | request
    title          TEXT NOT NULL,
    body           TEXT NOT NULL DEFAULT '',
    author_id      INTEGER NOT NULL,
    author_name    TEXT NOT NULL DEFAULT '',
    assignee_id    INTEGER,                       -- у просьбы NULL: она руководству центра
    assignee_name  TEXT NOT NULL DEFAULT '',
    school_id      INTEGER,
    class_id       INTEGER,
    student_id     INTEGER,
    due_at         INTEGER,                       -- NULL — без срока
    status         TEXT NOT NULL,                 -- задача: open | done; просьба: new | in_work | done | declined
    created_at     INTEGER NOT NULL,
    updated_at     INTEGER NOT NULL,
    closed_at      INTEGER,
    closed_by      INTEGER,
    closed_by_name TEXT NOT NULL DEFAULT '',
    reply          TEXT NOT NULL DEFAULT ''       -- ответ на просьбу
);
CREATE INDEX IF NOT EXISTS tasks_assignee ON tasks (assignee_id, status);
CREATE INDEX IF NOT EXISTS tasks_author ON tasks (author_id, kind);
CREATE TABLE IF NOT EXISTS task_comments (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id     INTEGER NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
    author_id   INTEGER NOT NULL,
    author_name TEXT NOT NULL DEFAULT '',
    body        TEXT NOT NULL,
    created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS comments_task ON task_comments (task_id);
CREATE TABLE IF NOT EXISTS task_seen (
    task_id INTEGER NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL,
    seen_at INTEGER NOT NULL,
    PRIMARY KEY (task_id, user_id)
);
-- Сообщения в Telegram: ставит маршрут, отправляет checkin/notify.drain() (раз в минуту)
CREATE TABLE IF NOT EXISTS outbox (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id    INTEGER NOT NULL,
    kind       TEXT NOT NULL,                     -- desk_task_new | desk_request_new | desk_request_reply | desk_task_done | chat_direct
    task_id    INTEGER,                           -- задача или (у chat_direct) чат
    lang       TEXT NOT NULL DEFAULT 'ru',
    text       TEXT NOT NULL,
    status     TEXT NOT NULL DEFAULT 'pending',   -- pending | sent | skipped | failed
    created_at INTEGER NOT NULL,
    sent_at    INTEGER
);
CREATE INDEX IF NOT EXISTS outbox_pending ON outbox (status, id);
-- Чаты сотрудников. Состав групп не хранится — его считают из сотрудников при каждом запросе
CREATE TABLE IF NOT EXISTS chats (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    kind       TEXT NOT NULL,                     -- all | school | direct
    school_id  INTEGER,                           -- у группы школы
    pair       TEXT UNIQUE,                       -- у личного: «меньший id:больший id»
    created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS chats_all ON chats (kind) WHERE kind = 'all';
CREATE UNIQUE INDEX IF NOT EXISTS chats_school ON chats (school_id) WHERE kind = 'school';
CREATE TABLE IF NOT EXISTS messages (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_id     INTEGER NOT NULL REFERENCES chats (id) ON DELETE CASCADE,
    author_id   INTEGER NOT NULL,
    author_name TEXT NOT NULL DEFAULT '',
    body        TEXT NOT NULL DEFAULT '',
    image       TEXT,                             -- /static/uploads/chat/<случайное имя>.webp
    created_at  INTEGER NOT NULL,
    deleted_at  INTEGER                           -- удалено: текст и картинка стёрты
);
CREATE INDEX IF NOT EXISTS messages_chat ON messages (chat_id, id);
CREATE TABLE IF NOT EXISTS chat_reads (
    chat_id      INTEGER NOT NULL REFERENCES chats (id) ON DELETE CASCADE,
    user_id      INTEGER NOT NULL,
    last_read_id INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (chat_id, user_id)
);
"""


def now() -> int:
    return int(clock.now_utc().timestamp())


def db_file():
    return config.DATA_DIR / "desk.sqlite3"


def _open() -> sqlite3.Connection:
    global _ready_for
    path = db_file()
    conn = sqlite3.connect(str(path), timeout=10, isolation_level=None)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    if _ready_for != str(path):
        with _write_lock:
            path.parent.mkdir(parents=True, exist_ok=True)
            conn.execute("PRAGMA journal_mode = WAL")
            if conn.execute("PRAGMA user_version").fetchone()[0] < SCHEMA_VERSION:
                conn.executescript(SCHEMA)
                conn.execute(f"PRAGMA user_version = {SCHEMA_VERSION}")
            _ready_for = str(path)
    return conn


def forget() -> None:
    """Следующее соединение заново проверит схему — после удаления файла (тесты)."""
    global _ready_for
    _ready_for = None


@contextmanager
def read() -> Iterator[sqlite3.Connection]:
    conn = _open()
    try:
        yield conn
    finally:
        conn.close()


@contextmanager
def write() -> Iterator[sqlite3.Connection]:
    """Транзакция записи: всё или ничего, по одной за раз."""
    with _write_lock:
        conn = _open()
        try:
            conn.execute("BEGIN IMMEDIATE")
            yield conn
            conn.execute("COMMIT")
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()


def backup_to(target: str) -> None:
    """Согласованная копия для бэкапа (файл в режиме WAL нельзя просто скопировать)."""
    with read() as conn:
        dest = sqlite3.connect(target)
        try:
            conn.backup(dest)
        finally:
            dest.close()


def rows(cursor: Iterable[sqlite3.Row]) -> List[Dict[str, Any]]:
    return [dict(r) for r in cursor]


# ── Задачи ────────────────────────────────────────────────────────────────────

TASK_FIELDS = ("kind", "title", "body", "author_id", "author_name", "assignee_id", "assignee_name",
               "school_id", "class_id", "student_id", "due_at", "status")
TEXT_FIELDS = ("body", "author_name", "assignee_name")
EDITABLE = ("title", "body", "assignee_id", "assignee_name", "school_id", "class_id", "student_id", "due_at",
            "status", "closed_at", "closed_by", "closed_by_name", "reply")


def create_task(conn: sqlite3.Connection, **fields: Any) -> int:
    stamp = now()
    values = [fields.get(f) or ("" if f in TEXT_FIELDS else None) for f in TASK_FIELDS]
    cur = conn.execute(
        f"INSERT INTO tasks ({', '.join(TASK_FIELDS)}, created_at, updated_at) "
        f"VALUES ({', '.join('?' * len(TASK_FIELDS))}, ?, ?)", (*values, stamp, stamp))
    return int(cur.lastrowid)


def get_task(conn: sqlite3.Connection, task_id: int) -> Optional[Dict[str, Any]]:
    row = conn.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone()
    return dict(row) if row else None


def update_task(conn: sqlite3.Connection, task_id: int, **fields: Any) -> None:
    keys = [k for k in fields if k in EDITABLE]
    if not keys:
        return
    conn.execute(f"UPDATE tasks SET {', '.join(f'{k} = ?' for k in keys)}, updated_at = ? WHERE id = ?",
                 (*[fields[k] for k in keys], now(), task_id))


def delete_task(conn: sqlite3.Connection, task_id: int) -> None:
    conn.execute("DELETE FROM tasks WHERE id = ?", (task_id,))


def all_tasks(conn: sqlite3.Connection, user_id: Optional[int] = None,
              viewer: Optional[int] = None) -> List[Dict[str, Any]]:
    """Задачи с числом комментариев и моментом просмотра (seen_at) для viewer.
    user_id — только его задачи (исполнитель) и его просьбы (автор); None — все."""
    where, args = "", []
    if user_id is not None:
        where = "WHERE (t.kind = 'task' AND t.assignee_id = ?) OR (t.kind = 'request' AND t.author_id = ?)"
        args = [user_id, user_id]
    viewer = viewer if viewer is not None else (user_id if user_id is not None else -1)
    return rows(conn.execute(
        f"""SELECT t.*, (SELECT COUNT(*) FROM task_comments c WHERE c.task_id = t.id) AS comments,
                   (SELECT seen_at FROM task_seen s WHERE s.task_id = t.id AND s.user_id = ?) AS seen_at
            FROM tasks t {where} ORDER BY t.id DESC""", (viewer, *args)))


def comments(conn: sqlite3.Connection, task_id: int) -> List[Dict[str, Any]]:
    return rows(conn.execute("SELECT * FROM task_comments WHERE task_id = ? ORDER BY id", (task_id,)))


def add_comment(conn: sqlite3.Connection, task_id: int, author_id: int, author_name: str, body: str) -> int:
    stamp = now()
    cur = conn.execute("INSERT INTO task_comments (task_id, author_id, author_name, body, created_at) "
                       "VALUES (?, ?, ?, ?, ?)", (task_id, author_id, author_name, body, stamp))
    conn.execute("UPDATE tasks SET updated_at = ? WHERE id = ?", (stamp, task_id))
    return int(cur.lastrowid)


def mark_seen(conn: sqlite3.Connection, task_id: int, user_id: int) -> None:
    conn.execute("INSERT INTO task_seen (task_id, user_id, seen_at) VALUES (?, ?, ?) "
                 "ON CONFLICT (task_id, user_id) DO UPDATE SET seen_at = excluded.seen_at", (task_id, user_id, now()))


# ── Каскады из JSON-базы ──────────────────────────────────────────────────────

def drop_user(user_id: int) -> None:
    """Сотрудника удалили: его открытые задачи уходят; выполненные и его просьбы остаются с именем."""
    with write() as conn:
        conn.execute("DELETE FROM tasks WHERE kind = 'task' AND assignee_id = ? AND status = 'open'", (user_id,))
        conn.execute("UPDATE outbox SET status = 'skipped' WHERE user_id = ? AND status = 'pending'", (user_id,))


def unlink(school_id: Optional[int] = None, class_ids: Iterable[int] = (), student_ids: Iterable[int] = ()) -> None:
    """Школу, класс или учеников удалили — ссылка в задаче обнуляется, сама задача остаётся."""
    class_ids, student_ids = list(class_ids), list(student_ids)
    with write() as conn:
        if school_id is not None:
            conn.execute("UPDATE tasks SET school_id = NULL, class_id = NULL, student_id = NULL WHERE school_id = ?",
                         (school_id,))
        for class_id in class_ids:
            conn.execute("UPDATE tasks SET class_id = NULL, student_id = NULL WHERE class_id = ?", (class_id,))
        for student_id in student_ids:
            conn.execute("UPDATE tasks SET student_id = NULL WHERE student_id = ?", (student_id,))


# ── Чаты ──────────────────────────────────────────────────────────────────────

PAGE = 50              # сообщений за раз


def group_chat(conn: sqlite3.Connection, kind: str, school_id: Optional[int] = None) -> Dict[str, Any]:
    """Общая группа (kind = all) или группа школы — существующая или новая."""
    if kind == "all":
        row = conn.execute("SELECT * FROM chats WHERE kind = 'all'").fetchone()
    else:
        row = conn.execute("SELECT * FROM chats WHERE kind = 'school' AND school_id = ?", (school_id,)).fetchone()
    if row:
        return dict(row)
    cur = conn.execute("INSERT INTO chats (kind, school_id, created_at) VALUES (?, ?, ?)",
                       (kind, school_id if kind == "school" else None, now()))
    return get_chat(conn, int(cur.lastrowid))


def direct_chat(conn: sqlite3.Connection, pair: str) -> Dict[str, Any]:
    """Личный чат пары — существующий или новый (один на пару)."""
    row = conn.execute("SELECT * FROM chats WHERE kind = 'direct' AND pair = ?", (pair,)).fetchone()
    if row:
        return dict(row)
    cur = conn.execute("INSERT INTO chats (kind, pair, created_at) VALUES ('direct', ?, ?)", (pair, now()))
    return get_chat(conn, int(cur.lastrowid))


def get_chat(conn: sqlite3.Connection, chat_id: int) -> Optional[Dict[str, Any]]:
    row = conn.execute("SELECT * FROM chats WHERE id = ?", (chat_id,)).fetchone()
    return dict(row) if row else None


def chats_of(conn: sqlite3.Connection, user_id: int, group_ids: Iterable[int]) -> List[Dict[str, Any]]:
    """Чаты для списка: группы с данными id и личные чаты человека — с последним сообщением
    и числом непрочитанных (чужие неудалённые сообщения после last_read_id)."""
    ids = list(group_ids)
    marks = ",".join("?" * len(ids)) or "NULL"
    return rows(conn.execute(
        f"""SELECT c.*,
               (SELECT MAX(id) FROM messages m WHERE m.chat_id = c.id) AS last_id,
               COALESCE((SELECT last_read_id FROM chat_reads r WHERE r.chat_id = c.id AND r.user_id = ?), 0) AS read_id,
               (SELECT COUNT(*) FROM messages m WHERE m.chat_id = c.id AND m.author_id != ? AND m.deleted_at IS NULL
                  AND m.id > COALESCE((SELECT last_read_id FROM chat_reads r WHERE r.chat_id = c.id AND r.user_id = ?), 0))
                  AS unread
            FROM chats c
            WHERE c.id IN ({marks}) OR (c.kind = 'direct' AND (c.pair LIKE ? OR c.pair LIKE ?))""",
        (user_id, user_id, user_id, *ids, f"{user_id}:%", f"%:{user_id}")))


def message(conn: sqlite3.Connection, message_id: int) -> Optional[Dict[str, Any]]:
    row = conn.execute("SELECT * FROM messages WHERE id = ?", (message_id,)).fetchone()
    return dict(row) if row else None


def messages(conn: sqlite3.Connection, chat_id: int, before: Optional[int] = None,
             after: Optional[int] = None, limit: int = PAGE) -> List[Dict[str, Any]]:
    """Страница сообщений по возрастанию: последние limit; before — старше этого id; after — только новые."""
    if after is not None:
        return rows(conn.execute("SELECT * FROM messages WHERE chat_id = ? AND id > ? ORDER BY id LIMIT ?",
                                 (chat_id, after, limit * 4)))
    if before is not None:
        found = conn.execute("SELECT * FROM messages WHERE chat_id = ? AND id < ? ORDER BY id DESC LIMIT ?",
                             (chat_id, before, limit))
    else:
        found = conn.execute("SELECT * FROM messages WHERE chat_id = ? ORDER BY id DESC LIMIT ?", (chat_id, limit))
    return list(reversed(rows(found)))


def add_message(conn: sqlite3.Connection, chat_id: int, author_id: int, author_name: str, body: str,
                image: Optional[str]) -> int:
    cur = conn.execute("INSERT INTO messages (chat_id, author_id, author_name, body, image, created_at) "
                       "VALUES (?, ?, ?, ?, ?, ?)", (chat_id, author_id, author_name, body, image, now()))
    mark_read(conn, chat_id, author_id, int(cur.lastrowid))      # своё — прочитано
    return int(cur.lastrowid)


def delete_message(conn: sqlite3.Connection, message_id: int) -> None:
    """Сообщение остаётся строкой «Сообщение удалено»: текст и картинка стираются."""
    conn.execute("UPDATE messages SET body = '', image = NULL, deleted_at = ? WHERE id = ?", (now(), message_id))


def mark_read(conn: sqlite3.Connection, chat_id: int, user_id: int, last_id: int) -> int:
    """Прочитано до last_id (не дальше последнего сообщения и не назад)."""
    top = conn.execute("SELECT COALESCE(MAX(id), 0) FROM messages WHERE chat_id = ?", (chat_id,)).fetchone()[0]
    last_id = max(0, min(int(last_id), int(top)))
    conn.execute("INSERT INTO chat_reads (chat_id, user_id, last_read_id) VALUES (?, ?, ?) "
                 "ON CONFLICT (chat_id, user_id) DO UPDATE SET last_read_id = MAX(last_read_id, excluded.last_read_id)",
                 (chat_id, user_id, last_id))
    return last_id


def drop_school_chat(school_id: int) -> List[str]:
    """Школу удалили — её группа уходит вместе с сообщениями. Возвращает картинки, которые нужно стереть."""
    with write() as conn:
        chat = conn.execute("SELECT id FROM chats WHERE kind = 'school' AND school_id = ?", (school_id,)).fetchone()
        if not chat:
            return []
        images = [r[0] for r in conn.execute("SELECT image FROM messages WHERE chat_id = ? AND image IS NOT NULL",
                                              (chat["id"],))]
        conn.execute("DELETE FROM chats WHERE id = ?", (chat["id"],))
        return images


def recently_notified(conn: sqlite3.Connection, user_id: int, kind: str, ref_id: int, since: int) -> bool:
    """Было ли уже сообщение в Telegram этому человеку по этому чату (задаче) после since."""
    return conn.execute("SELECT 1 FROM outbox WHERE user_id = ? AND kind = ? AND task_id = ? AND created_at >= ? LIMIT 1",
                        (user_id, kind, ref_id, since)).fetchone() is not None


# ── Очередь сообщений в Telegram ──────────────────────────────────────────────

def enqueue(conn: sqlite3.Connection, user_id: int, kind: str, task_id: Optional[int], lang: str, text: str) -> None:
    conn.execute("INSERT INTO outbox (user_id, kind, task_id, lang, text, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                 (user_id, kind, task_id, lang, text, now()))


def pending(max_age_sec: int, limit: int = 40) -> List[Dict[str, Any]]:
    """Что отправить. Устаревшее (сервер долго стоял) помечается пропущенным — без лавины."""
    with write() as conn:
        conn.execute("UPDATE outbox SET status = 'skipped' WHERE status = 'pending' AND created_at < ?",
                     (now() - max_age_sec,))
        return rows(conn.execute("SELECT * FROM outbox WHERE status = 'pending' ORDER BY id LIMIT ?", (limit,)))


def mark_sent(message_id: int, status: str) -> None:
    with write() as conn:
        conn.execute("UPDATE outbox SET status = ?, sent_at = ? WHERE id = ?",
                     (status, now() if status == "sent" else None, message_id))

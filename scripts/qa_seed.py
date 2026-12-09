"""Тестовые данные стенда паритета (frontend/e2e): одна папка данных для старого и нового интерфейса.

    python scripts/qa_seed.py <папка данных>

Всё создаётся через настоящий API сервера (TestClient), а не правкой базы: так данные не устареют,
когда меняется схема. Время остановлено (time-machine): настройка школы — 1 сентября, уроки — по датам,
задачи и переписка — в последние дни перед «сейчас» стенда (frontend/e2e/qa.json: среда 25.11.2026,
10:20 по Ташкенту, идёт 3-й урок). Рабочая база data/ не трогается: папку данных задаёт аргумент.

Только для разработки: time-machine — в requirements-dev.txt.
"""
import json
import os
import sys
from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[1]
QA = json.loads((ROOT / "frontend" / "e2e" / "qa.json").read_text(encoding="utf-8"))
TZ = ZoneInfo(QA["timezone"])
NOW = datetime.fromisoformat(QA["now"])
SETUP = datetime(2026, 9, 1, 8, 0, tzinfo=TZ)
PASSWORDS = QA["passwords"]


def qa_env(data_dir: str, port: int = 0, prefix: str = "") -> None:
    """Настройки сервера стенда (как .env): своя папка данных, известные пароли, без бота."""
    os.environ.update(
        DATA_DIR=str(data_dir), ADMIN_PASSWORD=PASSWORDS["admin"], TEACHER_PASSWORD=PASSWORDS["teacher"],
        BOT_TOKEN="", BOT_USERNAME="", DEV_LOGIN="1", URL_PREFIX=prefix, USE_WEBHOOK="0",
        BASE_URL=f"http://127.0.0.1:{port or QA['port']}",
    )


# ── Данные ───────────────────────────────────────────────────────────────────

FIVE_A = ["Абдуллаев Сардор-Бек Рустамович", "Алиев Тимур", "Ахмедова Нигина", "Бахромов Жасур", "Ганиева Мадина",
          "Давлатов Шахзод", "Ергашева Сабина", "Жураев Азиз", "Ибрагимова Лола", "Исмоилов Бобур",
          "Каримова Севара", "Ким Виктория", "Латипов Санжар", "Ли Даниил", "Мирзаева Камила", "Назаров Фаррух",
          "Олимова Дилноза", "Пак Елизавета", "Рахимов Отабек", "Султанова Малика", "Ташкентова Зарина",
          "Усманов Ильхом", "Файзиева Гулноза", "Хасанов Ислом", "Шарипова Мохира", "Юлдашев Достон"]
FIVE_B = ["Азимов Акбар", "Бекова Нилуфар", "Валиев Сардор", "Гафурова Шахноза", "Додхоев Мухаммад",
          "Ершова Анна", "Зокиров Улугбек", "Исаева Феруза"]
SIX_A = ["Абдурахманов Жахонгир", "Бобоева Дильфуза", "Ву Александр", "Гуломов Рустам", "Душанбиева Ойша"]
SEVEN_B = ["Алимов Мирзо", "Борисова Полина", "Икромов Темур", "Норматова Сарвиноз", "Юсупова Асаль"]
ROBOT = ["Юсупов Амир", "Назарова Лола", "Ким Даниил"]


def seed(data_dir: str) -> None:
    import time_machine

    qa_env(data_dir)
    traveller = time_machine.travel(SETUP, tick=False)
    clock = traveller.start()          # clock.move_to(момент) — перевести остановленные часы
    try:
        _seed(clock)
    finally:
        traveller.stop()


def _seed(clock) -> None:
    from fastapi.testclient import TestClient

    from backend.main import app

    def client(login: str, password: str) -> TestClient:
        c = TestClient(app)
        r = c.post("/api/auth/teacher", json={"login": login, "password": password})
        assert r.status_code == 200, (login, r.text)
        return c

    def ok(r):
        assert r.status_code < 300, (r.request.method, r.request.url, r.status_code, r.text[:300])
        return r.json()

    admin = client("admin", PASSWORDS["admin"])

    # Школы: первая — с системой наград и покупкой призов самими учениками, вторая — без наград
    ok(admin.patch("/api/schools/1", json={"name": "Школа № 1 имени Алишера Навои"}))
    ok(admin.put("/api/schools/1/rewards", json={"self_buy": True}))
    second = ok(admin.post("/api/schools", json={"name": "Частная школа «Звёздочка» на Юнусабаде"}))["school"]["id"]
    ok(admin.put(f"/api/schools/{second}/rewards", json={"rewards": False}))
    seven_b = ok(admin.post("/api/classes", json={"school_id": 1, "name": "7-Б"}))["class"]["id"]
    robot = ok(admin.post("/api/classes", json={"school_id": second, "name": "Робототехника"}))["class"]["id"]

    # Сотрудники: учитель двух школ, второй учитель, директор без уроков
    users = {u["login"]: u for u in ok(admin.get("/api/state"))["users"]}
    teacher_id = users["teacher"]["id"]
    ok(admin.patch(f"/api/users/{teacher_id}", json={"name": "Каримова Дилноза Рустамовна",
                                                      "posts": {"1": ["teacher"], str(second): ["teacher"]}}))
    yusupov_id = ok(admin.post("/api/users", json={"login": "yusupov", "name": "Юсупов Бобур",
                                                   "password": PASSWORDS["yusupov"], "posts": {"1": ["teacher"]}}))["user"]["id"]
    ok(admin.post("/api/users", json={"login": "direktor", "name": "Иванова Ольга Петровна",
                                      "password": PASSWORDS["direktor"], "posts": {"1": ["director"]}}))
    teacher = client("teacher", PASSWORDS["teacher"])
    yusupov = client("yusupov", PASSWORDS["yusupov"])

    # Ученики: длинный класс 5-А, остальные короче; балансы от 0 до 1250
    rows = []
    for i, name in enumerate(FIVE_A):
        rows.append({"school_id": 1, "class_name": "5-А", "name": name, "total_stars": [0, 3, 12, 27, 48, 95, 1250][i % 7]})
    rows += [{"school_id": 1, "class_name": "5-Б", "name": n, "total_stars": 10 + 7 * i} for i, n in enumerate(FIVE_B)]
    rows += [{"school_id": 1, "class_name": "6-А", "name": n, "total_stars": 5 * i} for i, n in enumerate(SIX_A)]
    rows += [{"school_id": 1, "class_name": "7-Б", "name": n, "total_stars": 20 + i} for i, n in enumerate(SEVEN_B)]
    rows += [{"school_id": second, "class_name": "Робототехника", "name": n, "total_stars": 0} for n in ROBOT]
    ok(admin.post("/api/students/bulk", json=rows))
    # Новый ученик начинает с 0 ★ (решение владельца 09.12.2026), а стенду нужны балансы до 1250 — кладём их
    # прямо в базу так же, как раньше их записывал импорт: данные стенда и эталоны не меняются
    from backend import db

    def _balances(database):
        for row in rows:
            student = next(s for s in database["students"] if s["name"] == row["name"])
            student["total_stars"] = row["total_stars"]
            if row["total_stars"]:
                student["history"].append({"date": db.today(), "delta": row["total_stars"],
                                           "reason": "Импорт из таблицы"})
    db.transaction(_balances)

    state = ok(admin.get("/api/state"))
    classes = {c["name"]: c["id"] for c in state["classes"]}
    students = {}
    for s in state["students"]:
        students.setdefault(s["class_id"], []).append(s["id"])

    # Расписание (с 1 сентября): общий урок 5-А + 5-Б, урок второго учителя, школа без наград
    def cell(client, school, weekday, lesson, class_ids, user_ids):
        ok(client.put("/api/schedule/cell", json={"school_id": school, "weekday": weekday, "lesson": lesson,
                                                  "class_ids": class_ids, "user_ids": user_ids}))
    cell(admin, 1, 1, 1, [classes["5-А"], classes["5-Б"]], [teacher_id])
    cell(admin, 1, 1, 3, [seven_b], [yusupov_id])
    cell(admin, 1, 2, 3, [classes["6-А"]], [teacher_id])
    cell(admin, 1, 3, 1, [classes["5-А"]], [teacher_id])
    cell(admin, 1, 3, 3, [classes["6-А"]], [teacher_id])
    cell(admin, 1, 4, 2, [seven_b], [teacher_id])
    cell(admin, 1, 5, 5, [classes["5-А"]], [teacher_id])
    cell(admin, second, 4, 2, [robot], [teacher_id])

    # Журнал: уроки со 2 по 24 ноября (дата урока — поле запроса); несколько оставлены неотмеченными.
    # Сессия панели живёт 12 часов — после каждого перевода часов входим заново
    clock.move_to(datetime(2026, 11, 24, 7, 0, tzinfo=TZ))
    admin = client("admin", PASSWORDS["admin"])
    teacher = client("teacher", PASSWORDS["teacher"])
    yusupov = client("yusupov", PASSWORDS["yusupov"])
    plan = {1: [((classes["5-А"], classes["5-Б"]), teacher), ((seven_b,), yusupov)],
            2: [((classes["6-А"],), teacher)],
            3: [((classes["5-А"],), teacher), ((classes["6-А"],), teacher)],
            4: [((seven_b,), teacher), ((robot,), teacher)],
            5: [((classes["5-А"],), teacher)]}
    skip = {(date(2026, 11, 23), classes["5-А"]), (date(2026, 11, 19), seven_b), (date(2026, 11, 13), classes["5-А"])}
    day = date(2026, 11, 2)
    n = 0
    while day < NOW.date():
        for class_ids, who in plan.get(day.isoweekday(), []):
            if (day, class_ids[0]) in skip:
                continue
            n += 1
            kids = [s for c in class_ids for s in students.get(c, [])]
            awards = [] if class_ids == (robot,) else \
                [{"student_id": s, "stars": 1 + (n + i) % 3} for i, s in enumerate(kids[(n % 4):(n % 4) + 4])]
            marks = [{"student_id": kids[(n * 3) % len(kids)], "status": ["absent", "late", "excused"][n % 3]}] \
                if kids and n % 2 else []
            marks = [m for m in marks if m["status"] == "late" or all(a["student_id"] != m["student_id"] for a in awards)]
            body = {"class_id": class_ids[0], "date": day.isoformat(), "awards": awards, "attendance": marks}
            if len(class_ids) > 1:
                body["class_ids"] = list(class_ids)
            ok(who.post("/api/lessons/complete", json=body))
        day += timedelta(days=1)

    # Ближе к «сейчас»: покупки учеников, план занятий, задачи, просьба, переписка
    clock.move_to(NOW - timedelta(days=1, hours=2))
    rich = [s["id"] for s in ok(admin.get("/api/state"))["students"] if s.get("total_stars", 0) >= 1000]
    for student_id, prize_id in ((rich[0], 1), (rich[1], 2)):
        token = ok(TestClient(app).post(f"/api/auth/dev?student_id={student_id}"))["token"]
        ok(TestClient(app).post("/api/me/orders", json={"prize_id": prize_id},
                                headers={"Authorization": f"Bearer {token}"}))

    ok(admin.post("/api/plans", json={"class_ids": [classes["5-А"], classes["5-Б"], classes["6-А"]],
                                      "date_from": "2026-11-02", "date_to": "2026-12-27", "lessons": 16,
                                      "note": "2-я четверть"}))
    ok(admin.post("/api/plans", json={"class_ids": [robot], "date_from": "2026-11-01", "date_to": "2027-01-31",
                                      "lessons": 12, "note": "Курс «Электроника»"}))

    ok(admin.post("/api/desk/tasks", json={"title": "Сдать отчёт по посещаемости за ноябрь",
                                           "assignee_ids": [teacher_id, yusupov_id], "due": "2026-11-24T15:00",
                                           "body": "Выгрузка из «Статистики» за месяц, по каждому классу."}))
    ok(admin.post("/api/desk/tasks", json={"title": "Проверить тетради 5-А", "assignee_ids": [teacher_id],
                                           "class_id": classes["5-А"], "due": "2026-11-25T18:00"}))
    ok(admin.post("/api/desk/tasks", json={"title": "Подготовить открытый урок", "assignee_ids": [teacher_id]}))
    ok(teacher.post("/api/desk/requests", json={"title": "Нужны карточки для 5-Б", "class_id": classes["5-Б"],
                                                "body": "Трое новых учеников без карточек."}))

    clock.move_to(NOW - timedelta(hours=6))
    admin = client("admin", PASSWORDS["admin"])
    teacher = client("teacher", PASSWORDS["teacher"])
    yusupov = client("yusupov", PASSWORDS["yusupov"])
    chats = ok(teacher.get("/api/chats"))["chats"]
    everyone = next(c["id"] for c in chats if c["kind"] == "all")
    for minutes, who, text in ((300, admin, "Коллеги, в пятницу в 16:00 общее собрание."),
                               (280, yusupov, "Буду. Можно подключиться онлайн?"),
                               (60, admin, "Да, ссылку пришлю утром.")):
        clock.move_to(NOW - timedelta(minutes=minutes))
        ok(who.post(f"/api/chats/{everyone}/messages", data={"body": text}))
    direct = ok(yusupov.post("/api/chats/direct", json={"user_id": teacher_id}))["chat"]["id"]
    clock.move_to(NOW - timedelta(minutes=12))
    ok(yusupov.post(f"/api/chats/{direct}/messages", data={"body": "Можно поменяться уроками в среду?"}))

    _seed_checkin(clock, client, ok, teacher_id, yusupov_id)


def _seed_checkin(clock, client, ok, teacher_id: int, yusupov_id: int) -> None:
    """«Отметки»: точка школы № 1, отмечаются учитель (со ставкой) и второй учитель — с понедельника 23.11.
    Геолокацию и кругляшок присылают только из Telegram — здесь их передаём сервису отметок так же, как бот
    (backend/checkin/handlers.py). Остальное — через API. «Нет отметки» уроки получают при первом тике
    планировщика уже на сервере стенда (часы стоят — итог одинаков при каждом запуске)."""
    from backend.checkin import service

    def at(day: int, hour: int, minute: int) -> datetime:
        return datetime(2026, 11, day, hour, minute, tzinfo=TZ)

    def checkin(user_id: int, moment: datetime, lat: float, lon: float, accuracy: float, video: bool = True):
        clock.move_to(moment)
        service.start_checkin(user_id, lat, lon, moment, accuracy=accuracy)
        if video:
            later = moment + timedelta(minutes=1)
            clock.move_to(later)
            service.finish_checkin(user_id, "video_note", False, f"qa-note-{user_id}-{moment:%d%H%M}",
                                   f"qa-unique-{user_id}-{moment:%d%H%M}", later)

    clock.move_to(at(23, 7, 0))
    admin = client("admin", PASSWORDS["admin"])
    ok(admin.put("/api/checkin/schools/1/location", json={"address": "Чиланзар, 5-й квартал, 12", "lat": 41.311081,
                                                          "lon": 69.279737, "radius_m": 200}))
    ok(admin.patch(f"/api/users/{teacher_id}", json={"checkin_tracked": True, "hourly_rate": 60000}))
    ok(admin.patch(f"/api/users/{yusupov_id}", json={"checkin_tracked": True}))
    ok(admin.get("/api/checkin/day"))            # уроки отмечающихся — по датам на две недели вперёд

    # Пн 23.11: учитель — у школы, вовремя; второй учитель — с опозданием и далеко от школы (на проверку)
    checkin(teacher_id, at(23, 7, 52), 41.311300, 69.279900, 12)
    checkin(yusupov_id, at(23, 10, 2), 41.319000, 69.279737, 35)
    # Вт 24.11: учитель не отметился (урок 6-А уйдёт в очередь); администратор — праздник в календаре
    clock.move_to(at(24, 12, 0))
    admin = client("admin", PASSWORDS["admin"])
    ok(admin.post("/api/checkin/exceptions", json={"kind": "holiday", "date_from": "2026-12-08", "date_to": "2026-12-08",
                                                   "school_id": None, "scope": "", "reason": "День Конституции"}))
    # Ср 25.11 («сегодня» стенда): учитель отметился до первого урока; второй учитель прислал точку без урока
    checkin(teacher_id, at(25, 7, 50), 41.311200, 69.279600, 8)
    checkin(yusupov_id, at(25, 9, 5), 41.312000, 69.281000, 20, video=False)


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("python scripts/qa_seed.py <папка данных>")
    target = Path(sys.argv[1]).resolve()
    if target.exists() and any(target.iterdir()):
        sys.exit(f"Папка {target} не пуста — для стенда нужна новая")
    target.mkdir(parents=True, exist_ok=True)
    sys.path.insert(0, str(ROOT))
    seed(str(target))
    print(f"Данные стенда: {target}")

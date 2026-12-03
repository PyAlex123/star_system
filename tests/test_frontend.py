"""Проверки клиентского кода через Node.js — без браузера и сборки.

Зачем: синтаксическая проверка (node --check) не видит, если незакрытый
комментарий «съел» кусок кода до следующего «*/». Файл остаётся корректным,
а функций в нём уже нет — панель ломается только в браузере. Однажды так
и случилось при выносе общих функций в common.js.

Если Node.js не установлен, тесты пропускаются.
"""
import json
import re
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
JS = ROOT / "static" / "js"
NODE = shutil.which("node")

pytestmark = pytest.mark.skipif(NODE is None, reason="Node.js не установлен")


def run_node(*args, script=None):
    cmd = [NODE, *(["-e", script] if script else []), *map(str, args)]
    return subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", timeout=60)


BUILTINS = {"if", "parseInt"}


def html_handlers(page: str) -> set:
    """Наши функции из onclick/onchange/oninput в разметке страницы.

    Вызовы методов (location.reload(), this.value) пропускаем: это не наши функции.
    """
    html = (ROOT / "static" / page).read_text(encoding="utf-8")
    names = set()
    for call in re.findall(r'on(?:click|change|input|submit)="([^"]+)"', html):
        names.update(re.findall(r"(?<![\w.])([a-zA-Z_]\w*)\(", call))
    return names - BUILTINS


def page_scripts(page: str) -> list:
    """Скрипты страницы в порядке подключения, кроме common.js."""
    html = (ROOT / "static" / page).read_text(encoding="utf-8")
    return [JS / name for name in re.findall(r'src="[^"]*/static/js/([\w.-]+\.js)"', html) if name != "common.js"]


@pytest.mark.parametrize("page_html", ["teacher.html"])        # кабинет ученика — на React (frontend/)
def test_every_handler_in_markup_exists(page_html):
    """Каждая функция, на которую ссылается кнопка в разметке, объявлена в скриптах."""
    names = sorted(html_handlers(page_html))
    assert len(names) > 5, "в разметке почти нет обработчиков — проверка сломалась"
    scripts = page_scripts(page_html)
    assert scripts, "не нашли скрипты страницы"
    r = run_node(ROOT / "tests" / "js_load_check.js", JS / "common.js", *scripts, "--", *names)
    assert r.returncode == 0, r.stdout + r.stderr


@pytest.mark.parametrize("name", sorted(p.name for p in JS.glob("*.js")))
def test_syntax(name):
    r = run_node("--check", JS / name)
    assert r.returncode == 0, r.stderr


def eval_common(expression: str, extra=()):
    """Выражение после common.js (и дополнительных скриптов без кода на верхнем уровне)."""
    loads = "".join(f"vm.runInContext(fs.readFileSync({json.dumps(str(JS / name))}, 'utf8'), ctx);"
                    for name in ("common.js", *extra))
    script = (
        "const vm = require('vm'), fs = require('fs');"
        "const ctx = vm.createContext({window: {APP_BASE: '/stars'}, document: {}});"
        f"{loads}"
        f"console.log(JSON.stringify(vm.runInContext({json.dumps(expression)}, ctx)));"
    )
    r = run_node(script=script)
    assert r.returncode == 0, r.stderr
    return json.loads(r.stdout)


@pytest.mark.parametrize("n,expected", [(1, "звезда"), (2, "звезды"), (5, "звёзд"), (11, "звёзд"),
                                        (21, "звезда"), (22, "звезды"), (111, "звёзд")])
def test_plural(n, expected):
    assert eval_common(f'plural({n}, "звезда", "звезды", "звёзд")') == expected


def test_escape_html():
    assert eval_common("escapeHtml(`<b onclick=\"x\">'&`)") == "&lt;b onclick=&quot;x&quot;&gt;&#39;&amp;"


def test_asset_url_respects_prefix():
    assert eval_common('assetUrl("/static/img/avatars/fox.svg")') == "/stars/static/img/avatars/fox.svg"
    assert eval_common('assetUrl("https://t.me/i/userpic/1.jpg")') == "https://t.me/i/userpic/1.jpg"
    assert eval_common('assetUrl("")') == ""


def eval_schedule(expression: str):
    """Чистые функции расписания: schedule.js без страницы (DOM не нужен)."""
    script = (
        "const vm = require('vm'), fs = require('fs');"
        "const ctx = vm.createContext({window: {APP_BASE: ''}, document: {}});"
        f"vm.runInContext(fs.readFileSync({json.dumps(str(JS / 'schedule.js'))}, 'utf8'), ctx);"
        f"console.log(JSON.stringify(vm.runInContext({json.dumps(expression)}, ctx)));"
    )
    r = run_node(script=script)
    assert r.returncode == 0, r.stderr
    return json.loads(r.stdout)


def test_make_bells():
    assert eval_schedule('makeBells("08:00", 45, 10, 3)') == [
        {"start": "08:00", "end": "08:45"}, {"start": "08:55", "end": "09:40"}, {"start": "09:50", "end": "10:35"}]
    assert len(eval_schedule('makeBells("22:00", 45, 15, 5)')) == 2, "за полночь не уходим"


def test_bells_error():
    assert eval_schedule('bellsError([{start: "08:00", end: "08:45"}, {start: "08:55", end: "09:40"}])') == ""
    assert eval_schedule('bellsError([])') == "Нужен хотя бы один урок"
    assert "2-й урок начинается раньше" in eval_schedule(
        'bellsError([{start: "08:00", end: "08:45"}, {start: "08:30", end: "09:15"}])')
    assert "позже" in eval_schedule('bellsError([{start: "09:00", end: "08:00"}])')
    assert "Заполните" in eval_schedule('bellsError([{start: "", end: "08:00"}])')


def test_visible_days():
    assert eval_schedule("visibleDays(5, [])") == 5
    assert eval_schedule("visibleDays(5, [{weekday: 6}])") == 6, "занятие в субботу видно и без учебной субботы"
    assert eval_schedule("visibleDays(6, [{weekday: 2}])") == 6


def test_combined_name():
    """Объединённые классы в клетке таблицы — коротко, как пишут в школьном расписании."""
    assert eval_schedule('combinedName(["5-А"])') == "5-А"
    assert eval_schedule('combinedName(["8-А", "8-Б", "8-В"])') == "8-АБВ"
    assert eval_schedule('combinedName(["7-А", "7-В", "9-Б"])') == "7-АВ + 9-Б"
    assert eval_schedule('combinedName(["10А", "Кружок робототехники"])') == "10-А + Кружок робототехники"


def test_error_text_handles_lists():
    """Иначе на экране оказалось бы «[object Object]»."""
    assert eval_common('errorText([{msg: "a"}, {msg: "b"}])') == "a; b"
    assert eval_common('errorText("Готово")') == "Готово"


# ── Отметки преподавателей: помощники панели (static/js/checkin.js) ───────────

CHECKIN = ("schedule.js", "checkin.js")


@pytest.mark.parametrize("text,expected", [
    ("41.311081, 69.279737", {"lat": 41.311081, "lon": 69.279737}),
    ("41.311081 69.279737", {"lat": 41.311081, "lon": 69.279737}),
    ("  41.3;69.2 ", {"lat": 41.3, "lon": 69.2}),
    ("41.311081° N, 69.279737° E", {"lat": 41.311081, "lon": 69.279737}),
    ("https://www.google.com/maps/place/x/@41.3110811,69.2797372,17z/data=x", {"lat": 41.3110811, "lon": 69.2797372}),
    # Метка здания (!3d…!4d…) главнее центра экрана (@…) — иначе точка уезжает в сторону
    ("https://www.google.com/maps/place/School/@41.30,69.20,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d41.3111!4d69.2797",
     {"lat": 41.3111, "lon": 69.2797}),
    ("https://maps.google.com/?q=41.3111,69.2797", {"lat": 41.3111, "lon": 69.2797}),
    # Яндекс: «долгота, широта»
    ("https://yandex.uz/maps/10335/tashkent/?ll=69.279737%2C41.311081&z=17", {"lat": 41.311081, "lon": 69.279737}),
    ("https://yandex.ru/maps/?pt=69.2797,41.3111&z=18&l=map", {"lat": 41.3111, "lon": 69.2797}),
    ("", None),
])
def test_parse_coords(text, expected):
    assert eval_common(f"parseCoords({json.dumps(text)})", CHECKIN) == expected


@pytest.mark.parametrize("text", ["Ташкент", "41.3", "141.3, 69.2", "41.3, 200", "41,311 69,279"])
def test_parse_coords_rejects(text):
    result = eval_common(f"(() => {{ try {{ parseCoords({json.dumps(text)}); return 'ok'; }} "
                         f"catch (e) {{ return e.message; }} }})()", CHECKIN)
    assert result != "ok" and len(result) > 20, "понятное объяснение, а не молчание"


def test_points_center_flags_misplaced_school_point():
    """ForKids 30.11: учитель отметился в 915 м от точки школы — середина точек далеко от неё."""
    points = "[{lat: 41.2830, lon: 69.3455}, {lat: 41.2831, lon: 69.3456}, {lat: 41.2829, lon: 69.3454}]"
    center = eval_common(f"pointsCenter({points}, 41.291113, 69.343167)", ("map.js",))
    assert center["count"] == 3 and 880 < center["distance"] < 950
    assert eval_common("pointsCenter([], 1, 1)", ("map.js",)) is None
    assert eval_common("pointsCenter([{lat: 41.2830, lon: 69.3455}], 41.291113, 69.343167).count", ("map.js",)) == 1
    assert eval_common("Math.round(geoDistance(41, 69, 42, 69))", ("map.js",)) == pytest.approx(111_195, abs=50)


def test_entry_active_on_matches_server_rule():
    """Как backend/checkin/domain.entry_active_on: пустое «с» — с того дня, как внесли."""
    entry = '{created_at: "2026-11-10", valid_from: null, valid_to: "2026-12-31"}'
    assert eval_common(f"[entryActiveOn({entry}, '2026-11-09'), entryActiveOn({entry}, '2026-11-10'),"
                       f" entryActiveOn({entry}, '2026-12-31'), entryActiveOn({entry}, '2027-01-01')]",
                       CHECKIN) == [False, True, True, False]
    assert eval_common("entryActiveOn({valid_from: '2026-12-01', created_at: '2026-11-30'}, '2026-11-30')",
                       CHECKIN) is False
    assert eval_common("entryActiveOn({weekday: 1}, '2000-01-01')", CHECKIN) is True


def test_entry_shown_on_ignores_created_at():
    """Таблица расписания (как _shown_on на сервере): поставленное в среду на понедельник
    видно и в понедельник этой недели; явный срок «с … по …» действует."""
    entry = '{created_at: "2026-11-25", valid_from: null, valid_to: "2026-12-31"}'
    assert eval_common(f"[entryShownOn({entry}, '2026-11-23'), entryShownOn({entry}, '2027-01-01'),"
                       f" entryShownOn({{valid_from: '2026-12-07'}}, '2026-11-30')]",
                       CHECKIN) == [True, False, False]


def test_entry_bounds_label_and_day_before():
    assert eval_common("entryBoundsLabel({valid_to: '2026-12-31'}, '2026-11-24')", CHECKIN).startswith("до 31.12")
    assert eval_common("entryBoundsLabel({valid_from: '2026-12-01'}, '2026-11-24')", CHECKIN).startswith("с 01.12")
    assert eval_common("entryBoundsLabel({valid_from: '2026-11-01'}, '2026-11-24')", CHECKIN) == "", \
        "уже действующее «с» не показываем"
    assert eval_common("dayBefore('2026-03-01')", CHECKIN) == "2026-02-28"
    assert eval_common("dayBefore('2027-01-01')", CHECKIN) == "2026-12-31"


def test_tg_state_and_code_text():
    """Код сотрудника постоянный — состояний «ждём по ссылке» и «ссылка истекла» больше нет."""
    cases = {"{tg_id: 900}": "bound", "{tg_id: 900, tg_blocked_at: '2026-11-20'}": "blocked",
             "{}": "none", "{bot_code: 'TCHR2345'}": "none"}
    for user, expected in cases.items():
        assert eval_common(f"tgState({user})", CHECKIN) == expected, user
    assert eval_common("codeText('TCHR2345')", CHECKIN) == "TCHR 2345"
    assert eval_common("codeText(null)", CHECKIN) == ""
    assert eval_common("staffLink('TCHR2345', 'faraday_system_bot')", CHECKIN) == \
        "https://t.me/faraday_system_bot?start=inv_TCHR2345"
    assert eval_common("staffLink('TCHR2345', null)", CHECKIN) == "", "бот не подключён — ссылки нет"


# ── Раздел «Отметки» (static/js/checkin-page.js) ─────────────────────────────

PAGE = ("schedule.js", "checkin.js", "checkin-page.js")


def test_tg_message_link_only_for_supergroups():
    assert eval_common("tgMessageLink(-1001234567890, 42)", PAGE) == "https://t.me/c/1234567890/42"
    assert eval_common("tgMessageLink('-1001234567890', 42)", PAGE) == "https://t.me/c/1234567890/42"
    assert eval_common("tgMessageLink(-4321, 42)", PAGE) == "", "у обычной группы ссылки на сообщение нет"
    assert eval_common("tgMessageLink(-1001234567890, 0)", PAGE) == ""


def test_month_and_day_shift():
    assert eval_common("[shiftMonth('2026-12', 1), shiftMonth('2026-01', -1), shiftMonth('2026-11', 0)]", PAGE) == \
        ["2027-01", "2025-12", "2026-11"]
    assert eval_common("[shiftDay('2026-12-31', 1), shiftDay('2026-03-01', -1)]", PAGE) == ["2027-01-01", "2026-02-28"]
    assert eval_common("monthLabel('2026-11')", PAGE) == "ноябрь 2026"


def test_state_labels_and_hours():
    assert eval_common("[ckStateLabel('missing'), ckStateLabel('review'), ckStateLabel('x')]", PAGE) == \
        ["нет отметки", "на проверке", "x"]
    assert eval_common("[ckHours(0.75), ckHours(2), ckHours(0.8333)]", PAGE) == ["0,75", "2", "0,83"]


def test_staff_week_by_weekday():
    """Страница сотрудника: расписание этой недели по дням; объединённые классы — одной строкой;
    закончившееся занятие и чужие — не показываются."""
    schedule = """[
      {user_id: 2, weekday: 1, start: "09:00", end: "09:45", class_id: 1, room: "12", tag: "t1", lesson: 2},
      {user_id: 2, weekday: 1, start: "09:00", end: "09:45", class_id: 2, room: "", lesson: 2},
      {user_id: 2, weekday: 3, start: "11:00", end: "11:45", class_id: 3, room: ""},
      {user_id: 2, weekday: 2, start: "10:00", end: "10:45", class_id: 1, valid_to: "2026-11-01"},
      {user_id: 3, weekday: 1, start: "12:00", end: "12:45", class_id: 1}]"""
    classes = ('[{id: 1, school_id: 1, name: "5-А"}, {id: 2, school_id: 1, name: "5-Б"},'
               ' {id: 3, school_id: 2, name: "Нулевка", room: "7"}]')
    schools = '[{id: 1, name: "Бек"}, {id: 2, name: "ForKids"}]'
    week = eval_common(f"staffWeek({schedule}, 2, '2026-12-02', {classes}, {schools})", PAGE + ("staff.js",))
    assert [(d["weekday"], d["date"]) for d in week] == [(1, "2026-11-30"), (3, "2026-12-02")]
    assert week[0]["lessons"] == [{"start": "09:00", "end": "09:45", "school": "Бек", "school_id": 1, "lesson": 2,
                                   "classes": ["5-А", "5-Б"], "class_ids": [1, 2], "room": "12", "tag": "t1"}]
    other = week[1]["lessons"][0]
    assert (other["school"], other["school_id"], other["room"]) == ("ForKids", 2, "7"), "кабинет — у класса"
    # Любая дата недели даёт ту же неделю; следующая неделя — свои даты
    assert eval_common(f"staffWeek({schedule}, 2, '2026-11-30', {classes}, {schools})", PAGE + ("staff.js",)) == week
    later = eval_common(f"staffWeek({schedule}, 2, '2026-12-07', {classes}, {schools})", PAGE + ("staff.js",))
    assert [d["date"] for d in later] == ["2026-12-07", "2026-12-09"]


def test_teachers_week_rows():
    """«Расписание» → «Учителя» («Все школы»): строка на учителя по всем его школам; без уроков — не попадает."""
    schedule = """[
      {user_id: 2, weekday: 1, start: "09:00", end: "09:45", class_id: 1},
      {user_id: 2, weekday: 1, start: "09:00", end: "09:45", class_id: 2},
      {user_id: 2, weekday: 2, start: "14:00", end: "14:30", class_id: 3},
      {user_id: 3, weekday: 4, start: "08:00", end: "08:45", class_id: 1, valid_to: "2026-11-01"},
      {user_id: 4, weekday: 5, start: "10:00", end: "10:45", class_id: 3}]"""
    classes = '[{id: 1, school_id: 1, name: "5-А"}, {id: 2, school_id: 1, name: "5-Б"}, {id: 3, school_id: 2, name: "Нулевка"}]'
    schools = '[{id: 1, name: "Бек"}, {id: 2, name: "ForKids"}]'
    rows = eval_common(f"teachersWeek({schedule}, [2, 3, 4], '2026-12-02', {classes}, {schools})", PAGE + ("staff.js",))
    assert [(r["user_id"], r["lessons"]) for r in rows] == [(2, 2), (4, 1)], "у 3-го занятие закончилось"
    assert [l["school"] for d in rows[0]["days"] for l in d["lessons"]] == ["Бек", "ForKids"], "обе школы — в одной строке"
    assert rows[0]["days"][0]["lessons"][0]["classes"] == ["5-А", "5-Б"]


def test_bell_school_when_all_schools():
    """Звонок во «Всех школах»: школа урока, который идёт; иначе следующего; иначе последнего сегодня."""
    schedule = """[
      {user_id: 2, weekday: 3, start: "09:00", end: "09:45", class_id: 1},
      {user_id: 2, weekday: 3, start: "13:00", end: "13:30", class_id: 3},
      {user_id: 3, weekday: 3, start: "11:00", end: "11:45", class_id: 1}]"""
    classes = '[{id: 1, school_id: 1}, {id: 3, school_id: 2}]'
    at = lambda hm, user=2: eval_common(
        f"bellSchoolAt({schedule}, {classes}, {user}, new Date(2026, 11, 2, {hm[0]}, {hm[1]}))", PAGE + ("bell.js",))
    assert at((8, 0)) == 1, "до уроков — школа первого"
    assert at((9, 10)) == 1, "идёт урок"
    assert at((10, 0)) == 2, "окно — школа следующего"
    assert at((13, 10)) == 2
    assert at((16, 0)) == 2, "после уроков — школа последнего"
    assert at((9, 10), user=5) is None, "своих уроков сегодня нет — звонка нет"


def test_day_groups_one_row_per_teacher_and_school():
    """«Сегодня»: одна отметка закрывает все уроки учителя в школе — строка одна на учителя в школе,
    общее состояние — самое важное: нет отметки > на проверке > опоздал > идёт > пришёл > впереди."""
    lessons = """[
      {id: 1, user_id: 2, school_id: 1, start: "09:00", state: "ok", teacher: "Спартак"},
      {id: 2, user_id: 3, school_id: 1, start: "09:00", state: "ok", teacher: "Суннат"},
      {id: 3, user_id: 2, school_id: 1, start: "09:45", state: "ok", teacher: "Спартак"},
      {id: 4, user_id: 2, school_id: 5, start: "14:00", state: "ahead", teacher: "Спартак"}]"""
    groups = eval_common(f"ckDayGroups({lessons}).map((g) => [g.key, g.lessons.map((l) => l.id)])", PAGE)
    assert groups == [["2:1", [1, 3]], ["3:1", [2]], ["2:5", [4]]], "вторая школа — своя строка"
    state = lambda states: eval_common(f"ckGroupState({json.dumps([{'state': s} for s in states])})", PAGE)
    assert state(["late", "ok", "ok"]) == "late", "опоздал на первый — видно сразу"
    assert state(["ok", "ok", "ahead"]) == "ok"
    assert state(["ok", "review"]) == "review" and state(["review", "missing"]) == "missing"
    assert state(["cancelled", "ok"]) == "ok" and state(["cancelled"]) == "cancelled"


def test_audit_summary_in_words():
    item = ("{entity: 'lesson', action: 'approve', before: {status: 'no_checkin', hours_override: null},"
            " after: {status: 'approved', hours_override: null}}")
    assert eval_common(f"auditSummary({item})", PAGE) == {
        "what": "засчитал урок", "changes": ["статус: нет отметки → засчитан"]}
    rate = "{entity: 'user', action: 'update', before: {hourly_rate: 80000}, after: {hourly_rate: 90000}}"
    summary = eval_common(f"auditSummary({rate})", PAGE)
    assert summary["what"] == "изменил сотрудника" and summary["changes"][0].startswith("ставка: 80")
    unknown = "{entity: 'x', action: 'y', before: null, after: null}"
    assert eval_common(f"auditSummary({unknown})", PAGE) == {"what": "x: y", "changes": []}
def test_parallel_of_matches_server():
    """Плитки классов делят классы на параллели по тому же правилу, что статистика сервера."""
    from backend import stats
    for name in ["5-А", "5 Б", "10-Ф1", " 7 Б", "Робототехника", "123", "11А", ""]:
        assert eval_common(f"parallelOf({json.dumps(name)})") == stats.parallel_of(name), name


def test_group_by_parallel():
    groups = eval_common('groupByParallel([{name: "10-А"}, {name: "Кружок"}, {name: "2-Б"}, {name: "2-А"}, {name: "9-В"}])'
                         '.map(g => [g.parallel, g.classes.map(c => c.name)])')
    assert groups == [[2, ["2-Б", "2-А"]], [9, ["9-В"]], [10, ["10-А"]], [None, ["Кружок"]]]


def test_lesson_tile_state():
    day = "2026-11-26"
    call = lambda date, now, held=False: eval_schedule(
        f'lessonTileState("10:00", "10:45", "{date}", "{day}", {now}, {str(held).lower()})')
    assert call(day, 9 * 60) == "later"
    assert call(day, 10 * 60 + 5) == "now"
    assert call(day, 11 * 60) == "past", "время прошло, урок не отмечен"
    assert call(day, 11 * 60, held=True) == "done"
    assert call("2026-11-25", 9 * 60) == "past"
    assert call("2026-11-27", 23 * 60) == "later"


# ── Звонок и «кто сейчас на работе» (static/js/bell.js) ───────────────────────

BELL = ("schedule.js", "checkin.js", "bell.js")
SLOTS = '[{start: "08:00", end: "08:45", n: 1}, {start: "08:55", end: "09:40", n: 2}]'


@pytest.mark.parametrize("clock,expected", [
    ("07:30:00", {"kind": "before", "i": 0, "left": 1800, "total": None}),
    ("08:20:00", {"kind": "lesson", "i": 0, "left": 1500, "total": 2700}),
    ("08:45:00", {"kind": "break", "i": 1, "left": 600, "total": 600}),   # звонок с урока — уже перемена
    ("08:50:30", {"kind": "break", "i": 1, "left": 270, "total": 600}),
    ("09:39:59", {"kind": "lesson", "i": 1, "left": 1, "total": 2700}),
    ("09:40:00", {"kind": "after", "i": 1, "left": 0, "total": None}),
])
def test_bell_moment(clock, expected):
    h, m, s = map(int, clock.split(":"))
    assert eval_common(f"bellMoment({SLOTS}, {h * 3600 + m * 60 + s})", BELL) == expected


GARDEN_SCHOOL = ('{bells: [{start: "09:00", end: "09:45"}, {start: "09:50", end: "10:35"}, {start: "12:20", end: "13:05"}],'
                 ' bells2: {name: "Детский сад", bells: [{start: "09:30", end: "10:00"}, {start: "10:00", end: "10:30"}]}}')


def test_bell_rows_mix_two_times_by_clock():
    rows = eval_common(f"bellRows({GARDEN_SCHOOL}).map(r => [r.lesson, r.n, r.start, r.set])", BELL)
    assert rows == [[1, 1, "09:00", ""], [101, 1, "09:30", "Детский сад"], [2, 2, "09:50", ""],
                    [102, 2, "10:00", "Детский сад"], [3, 3, "12:20", ""]]
    assert eval_common(f"[lessonLabel({GARDEN_SCHOOL}, 2), lessonLabel({GARDEN_SCHOOL}, 102), lessonLabel({GARDEN_SCHOOL}, null)]",
                       BELL) == ["2-й урок", "2-й урок · Детский сад", ""]


def test_bell_slots_prefer_my_garden_lessons():
    mine = '[{lesson: 101, start: "09:30", end: "10:00"}, {lesson: 102, start: "10:00", end: "10:30"}, {lesson: 3, start: "12:20", end: "13:05"}]'
    slots = eval_common(f"bellSlots({GARDEN_SCHOOL}, {mine}).map(s => [s.start, s.n, s.set])", BELL)
    assert slots == [["09:30", 1, "Детский сад"], ["10:00", 2, "Детский сад"], ["12:20", 3, ""]], \
        "у учителя садовские занятия — звонок по ним, наложившиеся школьные уроки не мешают"
    plain = eval_common(f"bellSlots({GARDEN_SCHOOL}, []).map(s => s.start)", BELL)
    assert plain == ["09:00", "09:50", "12:20"], "без своих садовских занятий — школьные звонки"


def test_entries_name_counts_class_once():
    entries = "[{class_id: 1, user_id: 7}, {class_id: 1, user_id: 8}, {class_id: 2, user_id: 7}]"
    assert eval_common(f"uniqueClasses({entries}).map(e => e.class_id)", BELL) == [1, 2], \
        "урок вдвоём — два занятия, а класс в клетке один"


def test_bell_moment_without_lessons():
    assert eval_common("bellMoment([], 30000)", BELL) == {"kind": "none"}


def test_left_text_and_words():
    assert eval_common("[leftText(59), leftText(754), leftText(0), leftText(3599), leftText(3900), leftText(7200)]",
                       BELL) == ["00:59", "12:34", "00:00", "59:59", "1 ч 05 мин", "2 ч 00 мин"]
    assert eval_common("[leftWords(30), leftWords(754), leftWords(3600), leftWords(3900)]", BELL) == \
        ["1 минута", "13 минут", "1 час", "1 час 5 минут"]


@pytest.mark.parametrize("minutes,kind,start", [
    (7 * 60, "before", "08:00"),
    (8 * 60 + 10, "lesson", "08:00"),
    (8 * 60 + 50, "break", "10:00"),
    (11 * 60, "done", "10:00"),
])
def test_staff_moment(minutes, kind, start):
    lessons = '[{start: "10:00", end: "10:45"}, {start: "08:00", end: "08:45"}]'
    moment = eval_common(f"staffMoment({lessons}, {minutes})", BELL)
    assert moment["kind"] == kind and moment["lesson"]["start"] == start


def test_staff_moment_no_lessons():
    assert eval_common("staffMoment([], 600)", BELL) == {"kind": "none"}


def test_staff_mark():
    mark = lambda lessons: eval_common(f"staffMark({lessons})", BELL)
    assert mark("[]") is None
    assert mark('[{state: "ok", checkin_at: "08:12"}, {state: "ok", checkin_at: "07:58"}]') == \
        {"cls": "ok", "text": "Отметка в 07:58", "came": True}
    assert mark('[{state: "ok", checkin_at: "07:58"}, {state: "late", late_minutes: 7}]')["text"] == "Опоздание 7 мин"
    assert mark('[{state: "missing"}, {state: "ahead"}]')["cls"] == "missing"
    assert mark('[{state: "now"}]') == {"cls": "", "text": "Ждём отметку", "came": False}
    assert mark('[{state: "ahead"}]') is None


def test_staff_marks_per_school():
    """Отметился в первой школе, во второй — нет: оба значка, пропуск не прячется."""
    lessons = ('[{state: "missing", start: "13:00", school_id: 2, school: "ForKids"},'
               ' {state: "ok", checkin_at: "08:50", start: "09:00", school_id: 1, school: "Genesis"},'
               ' {state: "ok", checkin_at: "08:50", start: "09:50", school_id: 1, school: "Genesis"}]')
    marks = eval_common(f"staffMarks({lessons}).map(m => [m.cls, m.text])", BELL)
    assert marks == [["ok", "Genesis: Отметка в 08:50"], ["missing", "ForKids: Нет отметки"]]
    assert eval_common(f"marksSummary(staffMarks({lessons}))", BELL) == {"cls": "missing", "came": True}
    one = '[{state: "ok", checkin_at: "08:50", start: "09:00", school_id: 1, school: "Genesis"}]'
    assert eval_common(f"staffMarks({one}).map(m => m.text)", BELL) == ["Отметка в 08:50"], "одна школа — как раньше"
    assert eval_common('staffMarks([{state: "ahead", start: "09:00", school_id: 1}])', BELL) == []


def test_group_lessons_joins_classes_of_one_lesson():
    items = ('[{start: "09:00", end: "09:45", school_id: 1, class: "8-Б", room: ""},'
             ' {start: "08:00", end: "08:45", school_id: 1, class: "5-А", room: "12"},'
             ' {start: "09:00", end: "09:45", school_id: 1, class: "8-А", room: "3"}]')
    assert eval_common(f"groupLessons({items}).map(l => [l.start, l.class, l.room])", BELL) == \
        [["08:00", "5-А", "12"], ["09:00", "8-БА", "3"]]


def test_initials():
    assert eval_common('initials("Иванова Мария Сергеевна")') == "ИМ"
    assert eval_common('initials("Алишер")') == "А"
    assert eval_common('initials("  ali  valiyev ")') == "AV"
    assert eval_common('initials("")') == "?"
    assert eval_common('initials("— Учитель")') == "У", "знаки без букв пропускаются"


# ── «Главная»: рабочий стол учителя (static/js/home.js) ──────────────────────

HOME = ("schedule.js", "checkin.js", "checkin-page.js", "bell.js", "home.js")
# Занятие расписания и запись урока; 23.11.2026 — понедельник, 26.11 — четверг
HOME_DATA = """
const E = (id, c, wd, s, e, x = {}) => ({id, class_id: c, weekday: wd, start: s, end: e, lesson: null, room: "",
  user_id: 2, created_at: "2026-09-01", valid_from: null, valid_to: null, ...x});
const L = (id, c, date, x = {}) => ({id, class_id: c, date, user_id: 2, total_stars: 5, ...x});
const occ = (entries, lessons, to = "2026-11-30") => homeOccurrences(entries, lessons, "2026-10-26", to);
"""


def home(body):
    return eval_common(f"(() => {{ {HOME_DATA} {body} }})()", HOME)


def test_home_missed_lessons():
    """Не отмечены: прошедшие уроки без записи. Общий урок двух классов — одна строка;
    занятие, внесённое в среду, не «пропущено» раньше; сегодняшний — только когда закончился."""
    rows = home("""
      const entries = [E(1, 1, 1, "08:00", "08:45", {lesson: 1}), E(2, 2, 1, "08:00", "08:45", {lesson: 1}),
                       E(3, 3, 3, "10:00", "10:45", {created_at: "2026-11-25"}),
                       E(4, 1, 4, "09:00", "09:45"), E(5, 2, 4, "14:00", "14:45")];
      return missedLessons(occ(entries, []), "2026-11-26", 12 * 60).map((o) => [o.date, o.start, o.classIds]);""")
    assert rows == [
        ["2026-11-26", "09:00", [1]],           # сегодня закончился; 14:00 ещё впереди
        ["2026-11-25", "10:00", [3]],           # внесли 25.11 — 18.11 не «пропущено»
        ["2026-11-23", "08:00", [1, 2]],        # общий урок — одна строка
        ["2026-11-19", "14:00", [2]],
        ["2026-11-19", "09:00", [1]],
        ["2026-11-16", "08:00", [1, 2]],
    ]


def test_home_missed_window_validity_and_marks():
    rows = home("""
      const entries = [E(1, 1, 2, "11:00", "11:45", {valid_to: "2026-11-20"}), E(2, 2, 4, "09:00", "09:45")];
      return missedLessons(occ(entries, []), "2026-11-26", 12 * 60).map((o) => o.date);""")
    assert rows == ["2026-11-26", "2026-11-19", "2026-11-17"], "14 дней (12.11 — уже нет), срок «по» 20.11"
    joint = """const entries = [E(1, 1, 1, "08:00", "08:45", {lesson: 1}), E(2, 2, 1, "08:00", "08:45", {lesson: 1})];
               const day = (lessons) => missedLessons(occ(entries, lessons, "2026-11-23"), "2026-11-23", 600)
                 .map((o) => o.date);"""
    assert home(joint + 'return day([L(1, 1, "2026-11-23")]);')[0] == "2026-11-23", "отмечен один класс из двух"
    assert "2026-11-23" not in home(joint + 'return day([L(1, 1, "2026-11-23"), L(2, 2, "2026-11-23")]);')


def test_home_week_progress():
    """X из Y — с понедельника по сейчас; разница — с прошлой неделей к тому же дню и часу."""
    body = """
      const entries = [E(1, 1, 1, "08:00", "08:45"), E(2, 1, 3, "08:00", "08:45"),
                       E(3, 1, 4, "09:00", "09:45"), E(4, 1, 5, "09:00", "09:45")];
      const lessons = [L(1, 1, "2026-11-23"), L(2, 1, "2026-11-16"), L(3, 1, "2026-11-18")];
      return weekProgress(occ(entries, lessons), "2026-11-26", MINUTES);"""
    assert home(body.replace("MINUTES", "9 * 60")) == {"done": 1, "due": 2, "prevDone": 2, "prevDue": 2, "delta": -1}
    assert home(body.replace("MINUTES", "10 * 60"))["due"] == 3, "урок четверга закончился — уже считается"


def test_home_mark_streak():
    """Серия: учебные дни подряд, где отмечено всё; выходные не прерывают; сегодня не обрывает."""
    body = """
      const entries = [E(1, 1, 1, "08:00", "08:45"), E(2, 1, 3, "08:00", "08:45"), E(3, 1, 5, "08:00", "08:45")];
      const lessons = [MARKED].map((d, i) => L(i + 1, 1, d));
      return markStreak(occ(entries, lessons, "2026-11-25"), "2026-11-25");"""
    week = '"2026-11-23", "2026-11-20", "2026-11-18"'
    assert home(body.replace("MARKED", week)) == 3, "среда ещё идёт — не обрывает; 16.11 не отмечен — обрыв"
    assert home(body.replace("MARKED", week + ', "2026-11-25"')) == 4, "сегодня отмечено всё — засчитан"
    assert home(body.replace("MARKED", '"2026-11-23", "2026-11-18"')) == 1, "пятница 20.11 не отмечена"
    assert home(body.replace("MARKED", "")) == 0


def test_home_activity_grid():
    """Колонки — недели с понедельника; подпись месяца у недели с 1-м числом, в том числе через год;
    будущие дни; общий урок — один; ступени от самого насыщенного дня."""
    grid = home("""
      const lessons = [L(10, 1, "2027-01-05", {group: 10}), L(11, 2, "2027-01-05", {group: 10}),
                       L(12, 1, "2027-01-05"), L(13, 1, "2026-12-01"), L(14, 1, "2026-11-29"), L(15, 1, "2027-01-08")];
      const g = activityGrid(lessons, "2027-01-06", 6);
      const day = (iso) => g.columns.flatMap((c) => c.days).find((d) => d.date === iso);
      return {mondays: g.columns.map((c) => c.monday), months: g.columns.map((c) => c.month),
              future: g.columns[5].days.map((d) => d.future), jan5: day("2027-01-05"), dec1: day("2026-12-01"),
              jan8: day("2027-01-08"), total: g.total, max: g.max};""")
    assert grid["mondays"] == ["2026-11-30", "2026-12-07", "2026-12-14", "2026-12-21", "2026-12-28", "2027-01-04"]
    assert grid["months"] == ["2026-12", None, None, None, "2027-01", None]
    assert grid["future"] == [False, False, False, True, True, True, True]
    assert (grid["jan5"]["count"], grid["jan5"]["level"]) == (2, 4), "общий урок двух классов — один урок"
    assert (grid["dec1"]["count"], grid["dec1"]["level"]) == (1, 2)
    assert grid["jan8"]["count"] == 0, "будущий день пустой"
    assert (grid["total"], grid["max"]) == (3, 2), "29.11 — до начала сетки"


def test_next_school_day():
    assert home('return [nextSchoolDay("2026-11-27", 5), nextSchoolDay("2026-11-27", 6), '
                'nextSchoolDay("2026-11-28", 6), nextSchoolDay("2026-11-25", 5), nextSchoolDay("2026-11-27")];') == \
        ["2026-11-30", "2026-11-28", "2026-11-30", "2026-11-26", "2026-11-30"]


def test_popups_start_from_top_on_wide_screens():
    """Меню разделов на широком экране — колонка слева во всю высоту. Её нижний край — низ экрана:
    если принять его за «верх», окошки клеток расписания и меню «⋯» уезжают за экран."""
    script = (
        "const vm = require('vm'), fs = require('fs');"
        "const stub = new Proxy(function () { return stub; }, { get: () => stub, apply: () => stub });"
        "const side = { getBoundingClientRect: () => ({ bottom: 763 }) };"
        "const edge = (phone) => {"
        "  const doc = new Proxy({ getElementById: (id) => (id === 'side' ? side : stub) }, { get: (t, k) => (k in t ? t[k] : stub) });"
        "  const win = new Proxy({ APP_BASE: '', matchMedia: () => ({ matches: phone }) }, { get: (t, k) => (k in t ? t[k] : stub) });"
        "  const ctx = vm.createContext({ window: win, document: doc, location: {}, sessionStorage: stub, history: stub,"
        "    setInterval: () => 0, setTimeout: () => 0, URLSearchParams, console, fetch: () => Promise.resolve(stub) });"
        f"  for (const f of [{json.dumps(str(JS / 'common.js'))}, {json.dumps(str(JS / 'teacher.js'))}])"
        "    vm.runInContext(fs.readFileSync(f, 'utf8'), ctx);"
        "  return vm.runInContext('popTopEdge()', ctx);"
        "};"
        "console.log(JSON.stringify([edge(false), edge(true)]));"
    )
    r = run_node(script=script)
    assert r.returncode == 0, r.stderr
    assert json.loads(r.stdout) == [0, 763], "широкий экран — от верха окна; телефон — под строкой с названием"


# ── «Обзор» администратора: табель за месяц (static/js/overview.js) ───────────

OVERVIEW = ("schedule.js", "checkin.js", "bell.js", "overview.js")
OV_BASE = """
const users = [
  {id: 2, name: "Усмонов Жахонгир", role: "teacher", checkin_tracked: true, posts: {"1": ["teacher"], "2": ["teacher"]}},
  {id: 3, name: "Бобур", role: "teacher", checkin_tracked: false, posts: {"1": ["teacher"]}},
  {id: 4, name: "Директор", role: "school_admin", checkin_tracked: false, posts: {"1": ["director"]}},
  {id: 1, name: "Администратор", role: "superadmin", posts: {}},
];
const schools = [{id: 1, name: "Hello Kids"}, {id: 2, name: "Mezon School"}];
const classes = [{id: 10, school_id: 1, name: "5-А"}, {id: 11, school_id: 1, name: "5-Б"}, {id: 20, school_id: 2, name: "6-А"}];
const L = (date, user_id, school_id, state, hours, extra = {}) => ({date, user_id, school_id, state, hours,
  school: schools.find((s) => s.id === school_id).name, class: "5-А", start: "09:00", end: "09:45",
  duration_minutes: 45, teacher: "", original_teacher: "", ...extra});
const sheet = (o) => timesheet({users, schools, classes, schedule: [], lessons: [], month: "2026-11", today: "2026-11-18", ...o});
const row = (t, id) => t.rows.find((r) => r.user_id === id);
"""


def ov(expression: str):
    return eval_common(f"(() => {{ {OV_BASE} return {expression}; }})()", OVERVIEW)


def test_month_days():
    days = eval_common("monthDays('2026-11')", OVERVIEW)
    assert len(days) == 30 and days[0] == {"iso": "2026-11-01", "d": 1, "wd": 7} and days[1]["wd"] == 1
    assert len(eval_common("monthDays('2028-02')", OVERVIEW)) == 29


def test_timesheet_rows_are_teachers_only():
    names = ov("sheet({}).rows.map((r) => r.name)")
    assert names == ["Бобур", "Усмонов Жахонгир"], "директор без уроков и администратор в табель не попадают"


def test_timesheet_counts_lessons_from_checkins():
    """Засчитанный урок — его часы; без отметки — «плохая» клетка; сегодня впереди — план; отменённый не считается;
    дни после сегодняшнего пустые — этих часов ещё нет."""
    result = ov("""(() => { const t = sheet({lessons: [
        L("2026-11-16", 2, 1, "ok", 1), L("2026-11-16", 2, 1, "late", 1), L("2026-11-16", 2, 2, "ok", 1),
        L("2026-11-17", 2, 1, "missing", 0), L("2026-11-17", 2, 1, "cancelled", 0),
        L("2026-11-19", 2, 1, "ahead", 0), L("2026-11-18", 2, 1, "now", 0)]});
      const r = row(t, 2);
      return {d16: [r.cells[15].done, ovCellKind(r.cells[15])], d17: [r.cells[16].bad, ovCellKind(r.cells[16])],
              d18: ovCellKind(r.cells[17]), d19: [r.cells[18].ahead, ovCellKind(r.cells[18])],
              total: r.total, schools: r.schools.map((s) => [s.name, s.total.done]), grand: t.grand.done,
              dayTotal: t.totals[15].done}; })()""")
    assert result["d16"] == [3, "done"] and result["d17"] == [1, "bad"]
    assert result["d18"] == "ahead" and result["d19"] == [0, ""], "завтра — пусто"
    assert result["total"] == {"done": 3, "ahead": 1, "bad": 1, "soft": 0}
    assert result["schools"] == [["Hello Kids", 2], ["Mezon School", 1]], "строки по школам"
    assert result["grand"] == 3 and result["dayTotal"] == 3


def test_timesheet_substitution_is_a_separate_row():
    result = ov("""(() => { const t = sheet({lessons: [
        L("2026-11-16", 2, 1, "ok", 1), L("2026-11-16", 2, 2, "ok", 1, {original_teacher: "Спартак"})]});
      const r = row(t, 2);
      return {total: r.total.done, schools: r.schools.map((s) => [s.name, s.total.done]), subs: r.subs.total.done}; })()""")
    assert result == {"total": 2, "schools": [["Hello Kids", 1], ["Mezon School", 0]], "subs": 1}, \
        "замена — своей строкой, не в школе; школа без уроков — строкой с 0"


def test_timesheet_manual_hours_and_duration_mode():
    result = ov("""(() => {
      const manual = row(sheet({lessons: [L("2026-11-16", 2, 1, "missing", 1.5)]}), 2).cells[15];
      const byMinutes = row(sheet({asHour: false, lessons: [L("2026-11-18", 2, 1, "ahead", 0)]}), 2).cells[17];
      return [manual.done, ovCellKind(manual), byMinutes.ahead]; })()""")
    assert result == [1.5, "done", 0.75], "ручные часы засчитаны; без правила «урок = час» — по длительности"


def test_timesheet_schedule_lessons_from_report():
    """Уроки по расписанию приходят в отчёте (source = "schedule"): прошедшие засчитаны, будущие — впереди;
    у урока — что нужно для «Передать» и «Убрать» (номер или занятия и дата). Ручные 0 ч — не «впереди»."""
    result = ov("""(() => {
      const S = (date, state, hours) => L(date, 3, 1, state, hours, {id: null, source: "schedule", entry_ids: [1, 2],
                                                                    status_label: "по расписанию"});
      const t = sheet({lessons: [S("2026-11-02", "ok", 1), S("2026-11-09", "ok", 1), S("2026-11-18", "ahead", 0),
                                 S("2026-11-23", "ahead", 0),
                                 L("2026-11-16", 2, 1, "ok", 0, {id: 7, hours_override: 0})]});
      const b = row(t, 3);
      return {done: b.total.done, ahead: b.total.ahead, kind: ovCellKind(b.cells[1]),
              info: (({id, entry_ids, date, source, user_id}) => ({id, entry_ids, date, source, user_id}))(b.cells[1].lessons[0]),
              zero: ovCellKind(row(t, 2).cells[15]), hours: ovMonthHours(b)}; })()""")
    assert result["done"] == 2 and result["ahead"] == 1 and result["kind"] == "done"
    assert result["info"] == {"id": None, "entry_ids": [1, 2], "date": "2026-11-02", "source": "schedule", "user_id": 3}
    assert result["zero"] == "", "ручные 0 ч — пустая клетка"
    assert result["hours"] == {"hours": 2, "soft": False}


def test_timesheet_numbers():
    assert eval_common("[ovNum(5), ovNum(3.75), ovNum(0), ovNum(1.5)]", OVERVIEW) == ["5", "3,75", "0", "1,5"]


def test_tel_href():
    """Ссылка для звонка — цифры и ведущий «+»; текст телефона остаётся как ввели."""
    assert eval_common('[telHref("+998 (90) 123-45-67"), telHref("90 123 45 67"), telHref(""), telHref("доб.")]') == \
        ["tel:+998901234567", "tel:901234567", "", ""]
    link = eval_common('phoneLink("+998 90 <b>1</b>", "x")')
    assert link.startswith('<a class="x" href="tel:+998901">') and "<b>" not in link, "текст экранируется"


# ── Посещаемость (static/js/attendance.js) ───────────────────────────────────

ATT = ("attendance.js",)


def test_mark_draft_drops_stars_for_absent_and_excused():
    """Н и У снимают звёзды ученика из черновика урока, О — нет; повторное нажатие снимает отметку."""
    step = eval_common("""(() => {
      let s = { draft: {101: 3, 102: 2, 103: 1}, marks: {} };
      const out = [];
      s = toggleMark(s.draft, s.marks, 101, "absent"); out.push(s);
      s = toggleMark(s.draft, s.marks, 102, "late"); out.push(s);
      s = toggleMark(s.draft, s.marks, 103, "excused"); out.push(s);
      s = toggleMark(s.draft, s.marks, 102, "late"); out.push(s);
      s = toggleMark(s.draft, s.marks, 101, "late"); out.push(s);
      return out;
    })()""", ATT)
    assert step[0] == {"draft": {"102": 2, "103": 1}, "marks": {"101": "absent"}}
    assert step[1]["draft"] == {"102": 2, "103": 1}, "опоздавшему звёзды можно"
    assert step[2] == {"draft": {"102": 2}, "marks": {"101": "absent", "102": "late", "103": "excused"}}
    assert step[3]["marks"] == {"101": "absent", "103": "excused"}, "повторное нажатие — снять"
    assert step[4]["marks"]["101"] == "late", "другая отметка заменяет прежнюю"


def test_marks_counts_and_text():
    marks = '{101: "absent", 102: "absent", 103: "late", 104: "excused"}'
    assert eval_common(f"countMarks({marks})", ATT) == {"absent": 2, "late": 1, "excused": 1}
    assert eval_common(f"countMarks({marks}, [101, 103])", ATT) == {"absent": 1, "late": 1, "excused": 0}
    assert eval_common(f"marksText(countMarks({marks}))", ATT) == "не было 2 · опоздал 1 · уважительная 1"
    assert eval_common("marksText(countMarks({}))", ATT) == ""


def test_student_attendance_like_server():
    lessons = ('[{class_id: 1, date: "2026-11-02", attendance: {101: "absent"}},'
               ' {class_id: 1, date: "2026-11-09", attendance: {101: "late", 102: "excused"}},'
               ' {class_id: 1, date: "2026-11-16", attendance: {}},'
               ' {class_id: 2, date: "2026-11-16", attendance: {101: "absent"}}]')
    got = eval_common(f"studentAttendance({lessons}, {{id: 101, class_id: 1}})", ATT)
    assert got == {"lessons": 3, "absent": 1, "late": 1, "excused": 0, "missed": 1, "rate": 67}
    within = eval_common(f'studentAttendance({lessons}, {{id: 101, class_id: 1}}, "2026-11-09", "2026-11-16")', ATT)
    assert (within["lessons"], within["rate"]) == (2, 100)
    assert eval_common(f'studentAttendance({lessons}, {{id: 101, class_id: 1}}, "2026-12-01").rate', ATT) is None
    # Средняя по урокам: 2 урока в классе из 4 учеников — 8 мест, не было 2 (Н и У), опоздание — был
    rate = eval_common(f"averageAttendance({lessons}.slice(0, 2), {{1: 4}})", ATT)
    assert rate == 75
    assert eval_common("averageAttendance([], {1: 4})", ATT) is None


def test_mark_buttons_escape_name():
    html = eval_common('markButtons(7, "late", "setLessonMark", "<b>Иван</b>", "12, ")', ATT)
    assert "<b>" not in html and 'onclick="setLessonMark(12, 7, \'absent\')"' in html
    assert html.count('aria-pressed="true"') == 1


# ── «Задачи» (static/js/desk.js) ─────────────────────────────────────────────

DESK = ("desk.js",)


@pytest.mark.parametrize("due,now,text,late", [
    (None, "2026-11-26T11:00", "без срока", False),
    ("2026-11-26T15:00", "2026-11-26T11:00", "сегодня до 15:00", False),
    ("2026-11-26T23:59", "2026-11-26T11:00", "сегодня", False),
    ("2026-11-27T09:00", "2026-11-26T11:00", "завтра до 09:00", False),
    ("2026-11-30T15:00", "2026-11-26T11:00", "до 30.11, 15:00", False),
    ("2026-12-01T23:59", "2026-11-26T11:00", "до 01.12", False),
    ("2027-01-05T10:00", "2026-11-26T11:00", "до 05.01.2027, 10:00", False),
    ("2026-11-26T10:30", "2026-11-26T11:00", "просрочено с 10:30", True),
    ("2026-11-26T11:00", "2026-11-26T11:00", "просрочено с 11:00", True),
    ("2026-11-24T15:00", "2026-11-26T11:00", "просрочено на 2 дня", True),
    ("2026-11-21T15:00", "2026-11-26T11:00", "просрочено на 5 дней", True),
    ("2026-11-25T23:59", "2026-11-26T00:10", "просрочено на 1 день", True),
])
def test_desk_due_text(due, now, text, late):
    y, mo, d, h, mi = (int(x) for x in now.replace("T", "-").replace(":", "-").split("-"))
    got = eval_common(f"deskDueText({json.dumps(due)}, new Date({y}, {mo - 1}, {d}, {h}, {mi}))", DESK)
    assert got == {"text": text, "late": late}


def test_desk_rights_and_words():
    assert eval_common('canDesk({role: "superadmin", posts: {}})', DESK) is True
    assert eval_common('canDesk({role: "teacher", posts: {"1": ["director"], "2": ["teacher"]}})', DESK) is True
    assert eval_common('canDesk({role: "teacher", posts: {"1": ["director", "head_primary"]}})', DESK) is False, \
        "администрация школы без уроков раздела не видит"
    assert eval_common("canDesk(null)", DESK) is False
    task = '{kind: "task", status: "open", author_name: "Администратор", assignee_name: "Петрова Анна",' \
           ' school_name: "Школа № 1", class_name: "5-Б", student_name: ""}'
    assert eval_common(f"deskWho({task}, true)", DESK) == "исполнитель: Петрова Анна"
    assert eval_common(f"deskWho({task}, false)", DESK) == "от Администратор"
    assert eval_common(f"deskLinksText({task})", DESK) == "Школа № 1 · 5-Б"
    assert eval_common(f"deskStatusText({task})", DESK) == "в работе"
    request = '{kind: "request", status: "declined", author_name: "Учитель"}'
    assert eval_common(f"deskWho({request}, true)", DESK) == "от Учитель"
    assert eval_common(f"deskWho({request}, false)", DESK) == "руководству центра"
    assert eval_common(f"deskStatusText({request})", DESK) == "отклонена"
    users = ('[{id: 1, name: "Админ", role: "superadmin", posts: {}}, {id: 3, name: "Яковлев", posts: {"1": ["teacher"]}},'
             ' {id: 4, name: "Директор", posts: {"1": ["director"]}}, {id: 2, name: "Алиева", posts: {"2": ["teacher"]}}]')
    assert eval_common(f"deskTeachers({users}).map((u) => u.id)", DESK) == [2, 3], "только учителя, по имени"
    assert eval_common('deskDueValue("2026-11-30", "")', DESK) == "2026-11-30"
    assert eval_common('deskDueValue("2026-11-30", "15:00")', DESK) == "2026-11-30T15:00"
    assert eval_common('deskDueValue("", "15:00")', DESK) is None


# ── План занятий (static/js/plans.js) ────────────────────────────────────────

PLANS = ("plans.js",)


def plan_js(status, date_from="2026-11-02", date_to="2026-12-27"):
    return json.dumps({"date_from": date_from, "date_to": date_to, "status": status})


def test_plan_dates_and_state():
    assert eval_common('planDates("2026-09-01", "2026-10-31")', PLANS) == "01.09 – 31.10.2026"
    assert eval_common('planDates("2026-12-01", "2027-01-31")', PLANS) == "01.12.2026 – 31.01.2027"
    assert eval_common('planStateLabel({state: "full", diff: 0})', PLANS) == {"text": "Полный", "cls": "tag-ok"}
    assert eval_common('planStateLabel({state: "short", diff: 3})', PLANS)["text"] == "Не хватает 3 в расписании"
    assert eval_common('planStateLabel({state: "over", diff: 2})', PLANS)["text"] == "Больше расписания на 2"


@pytest.mark.parametrize("status,today,text,late", [
    ({"planned": 16, "scheduled": 16, "held": 9, "ahead": 7, "on_track": True, "behind": 0}, "2026-11-28",
     "До конца периода ещё 7 уроков — успеваем", False),
    ({"planned": 16, "scheduled": 14, "held": 9, "ahead": 5, "on_track": False, "behind": 2}, "2026-11-28",
     "До конца периода ещё 5 уроков — не успеваем на 2", True),
    ({"planned": 16, "scheduled": 16, "held": 16, "ahead": 2, "on_track": True, "behind": 0}, "2026-11-28",
     "План выполнен", False),
    ({"planned": 16, "scheduled": 16, "held": 0, "ahead": 16, "on_track": True, "behind": 0}, "2026-10-30",
     "Начнётся 02.11 · по расписанию выйдет 16 уроков", False),
    ({"planned": 16, "scheduled": 16, "held": 14, "ahead": 0, "on_track": False, "behind": 2}, "2026-12-28",
     "Период закончился — проведено 14 из 16, на 2 урока меньше плана", True),
    ({"planned": 16, "scheduled": 16, "held": 16, "ahead": 0, "on_track": True, "behind": 0}, "2026-12-28",
     "Период закончился — проведено 16 из 16", False),
])
def test_plan_progress_text(status, today, text, late):
    assert eval_common(f'planProgressText({plan_js(status)}, "{today}")', PLANS) == {"text": text, "late": late}


def test_plan_summary_and_groups():
    plans = json.dumps([
        {"id": 1, "class_id": 1, "date_from": "2026-11-02", "date_to": "2026-12-27", "teachers": [7, 8],
         "status": {"planned": 16, "held": 9, "on_track": True}},
        {"id": 2, "class_id": 2, "date_from": "2026-11-02", "date_to": "2026-12-27", "teachers": [],
         "status": {"planned": 10, "held": 12, "on_track": True}},
        {"id": 3, "class_id": 3, "date_from": "2026-11-02", "date_to": "2026-12-27", "teachers": [8],
         "status": {"planned": 12, "held": 2, "on_track": False}},
        {"id": 4, "class_id": 1, "date_from": "2026-09-01", "date_to": "2026-10-31", "teachers": [7],
         "status": {"planned": 16, "held": 3, "on_track": False}},
    ])
    got = eval_common(f'(() => {{ const s = planSummary({plans}, "2026-11-28"); '
                      f'return [s.held, s.planned, s.count, s.behind.map((p) => p.id)]; }})()', PLANS)
    assert got == [9 + 10 + 2, 16 + 10 + 12, 3, [3]], "прошедший план — не в сводке; сверх плана не считается"
    groups = eval_common(f"planGroupsByTeacher({plans}).map((g) => [g.teacher, g.plans.map((p) => p.id)])", PLANS)
    assert groups == [[7, [1, 4]], [8, [1, 3]], [None, [2]]], "план — у каждого учителя класса, без учителя — в конце"


# ── «Сообщения» (static/js/chats.js) ─────────────────────────────────────────

CHATS = ("chats.js",)


def chat_msg(**kw):
    base = {"id": 7, "chat_id": 1, "author_id": 2, "author_name": "Петрова Анна", "body": "Привет",
            "image": None, "created_at": 1795000000, "deleted": False, "can_delete": False}
    return json.dumps({**base, **kw})


def test_chat_message_does_not_run_html():
    evil = '<img src=x onerror="alert(1)"><script>alert(2)</script> https://example.com'
    html = eval_common(f"chatMessageHtml({chat_msg(body=evil, author_name='<b>Злой</b>')}, 1, {{group: true}})", CHATS)
    assert "<img src=x" not in html and "<script>" not in html and "<b>Злой</b>" not in html
    assert "&lt;img src=x onerror=&quot;alert(1)&quot;&gt;&lt;script&gt;" in html and "&lt;b&gt;Злой&lt;/b&gt;" in html
    assert "<a " not in html, "ссылки из текста в HTML не превращаются"
    picture = eval_common(f"chatMessageHtml({chat_msg(body='', image='/static/uploads/chat/chat-1.webp')}, 1)", CHATS)
    assert 'src="/stars/static/uploads/chat/chat-1.webp"' in picture and "chat-text" not in picture


def test_chat_message_states():
    mine = eval_common(f"chatMessageHtml({chat_msg(author_id=1, can_delete=True)}, 1, {{group: true}})", CHATS)
    assert 'class="chat-msg mine"' in mine and "chat-author" not in mine and "deleteChatMessage(7)" in mine
    other = eval_common(f"chatMessageHtml({chat_msg()}, 1, {{group: true}})", CHATS)
    assert "Петрова Анна" in other and "deleteChatMessage" not in other
    assert "chat-author" not in eval_common(f"chatMessageHtml({chat_msg()}, 1, {{group: false}})", CHATS), "в личном — без имени"
    gone = eval_common(f"chatMessageHtml({chat_msg(deleted=True, body='', can_delete=True)}, 1)", CHATS)
    assert "Сообщение удалено" in gone and "deleteChatMessage" not in gone


def test_chat_day_labels_and_preview():
    now = "new Date(2026, 10, 28, 15, 0)"
    at = lambda y, mo, d, h=10: f"Math.floor(new Date({y}, {mo - 1}, {d}, {h}, 0) / 1000)"  # noqa: E731
    assert eval_common(f"chatDayLabel({at(2026, 11, 28)}, {now})", CHATS) == "Сегодня"
    assert eval_common(f"chatDayLabel({at(2026, 11, 27, 23)}, {now})", CHATS) == "Вчера"
    assert eval_common(f"chatDayLabel({at(2026, 11, 3)}, {now})", CHATS) == "3 ноября"
    assert eval_common(f"chatDayLabel({at(2025, 12, 30)}, {now})", CHATS) == "30 декабря 2025"
    assert eval_common(f"chatTime({at(2026, 11, 28, 9)})", CHATS) == "09:00"
    assert eval_common(f"chatPreview({chat_msg(author_id=1, body=chr(10).join(['Добрый', '  день']))}, 1)", CHATS) == "Вы: Добрый день"
    assert eval_common(f"chatPreview({chat_msg(body='', image='x.webp')}, 1)", CHATS) == "Петрова Анна: Картинка"
    assert eval_common(f"chatPreview({chat_msg(deleted=True, body='')}, 1)", CHATS) == "Петрова Анна: Сообщение удалено"


def test_chat_filter_and_feed():
    chats = json.dumps([{"id": 1, "kind": "all", "title": "Все преподаватели", "unread": 0},
                        {"id": 2, "kind": "school", "title": "Школа № 1", "unread": 3},
                        {"id": 3, "kind": "direct", "title": "Петрова Анна", "unread": 1}])
    ids = lambda tab, q="": eval_common(f'chatFilter({chats}, "{tab}", "{q}").map((c) => c.id)', CHATS)  # noqa: E731
    assert (ids("all"), ids("unread"), ids("direct"), ids("groups")) == ([1, 2, 3], [2, 3], [3], [1, 2])
    assert ids("all", "петров") == [3]
    feed = eval_common(f"chatFeedHtml([{chat_msg(id=1)}, {chat_msg(id=2, created_at=1795000060)}, "
                       f"{chat_msg(id=3, created_at=1795000060 + 86400)}], 1, true, new Date(1795000060 * 1000 + 86400000))", CHATS)
    assert feed.count("chat-day") == 2 and feed.count("chat-author") == 2, "подряд одного автора — имя один раз; новый день — снова"

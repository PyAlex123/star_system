"""Отметки преподавателей, этап 2: доменная логика — чистые функции, без баз и Telegram.

Даты: 23 ноября 2026 — понедельник. Время уроков — по Ташкенту (UTC+5).
"""
from datetime import date, datetime, timedelta, timezone

import pytest

from backend.checkin import clock, domain as d, store

MON = date(2026, 11, 23)
TUE = MON + timedelta(days=1)
NEXT_MON = MON + timedelta(days=7)
SETTINGS = {key: spec["default"] for key, spec in store.SETTINGS.items()}

SCHOOL_A = {"id": 1, "name": "Школа №1", "lat": 41.311, "lon": 69.279, "radius_m": 150}
SCHOOL_B = {"id": 2, "name": "Школа №2", "lat": 41.350, "lon": 69.200, "radius_m": 150}
SCHOOL_C = {"id": 3, "name": "Школа без координат", "lat": None, "lon": None, "radius_m": 150}
SCHOOLS = {s["id"]: s for s in (SCHOOL_A, SCHOOL_B, SCHOOL_C)}
METRE = 1 / 111_195        # градус широты ≈ 111,2 км


def at(day: date, hhmm: str) -> datetime:
    return clock.at(day, hhmm)


def entry(entry_id, class_id=1, weekday=1, start="09:00", end="09:45", user_id=2, **extra):
    return dict({"id": entry_id, "class_id": class_id, "weekday": weekday, "start": start, "end": end,
                 "room": "12", "user_id": user_id, "created_at": "2026-11-01",
                 "valid_from": None, "valid_to": None}, **extra)


def database(*schedule):
    return {
        "schools": [SCHOOL_A, SCHOOL_B, SCHOOL_C],
        "classes": [{"id": 1, "school_id": 1, "name": "5-А"}, {"id": 2, "school_id": 2, "name": "7-Б"},
                    {"id": 3, "school_id": 3, "name": "3-В"}],
        "users": [
            {"id": 1, "name": "Администратор", "role": "superadmin", "checkin_tracked": False},
            {"id": 2, "name": "Каримова Д.", "role": "teacher", "checkin_tracked": True, "hourly_rate": 90000},
            {"id": 3, "name": "Юсупов Б.", "role": "teacher", "checkin_tracked": True},
            {"id": 4, "name": "Петров А.", "role": "teacher", "checkin_tracked": False},
        ],
        "schedule": list(schedule),
        "lessons": [],
    }


def exception(exc_id, kind, date_from, date_to=None, **extra):
    return dict({"id": exc_id, "kind": kind, "date_from": date_from.isoformat(),
                 "date_to": (date_to or date_from).isoformat(), "school_id": None, "entry_id": None,
                 "user_id": None, "substitute_user_id": None, "reason": ""}, **extra)


def materialize(lessons, start_id=1):
    """Ожидаемые уроки → строки planned_lessons."""
    return [dict(l, id=i, checkin_id=None, late_minutes=None, hours_override=None, flag="")
            for i, l in enumerate(lessons, start_id)]


def lesson(lesson_id, day, start, end, school_id=1, user_id=2, status=d.PLANNED, **extra):
    return dict({"id": lesson_id, "entry_id": lesson_id, "date": day.isoformat(), "user_id": user_id,
                 "school_id": school_id, "class_id": school_id, "school_name": SCHOOLS[school_id]["name"],
                 "teacher_name": "Каримова Д.", "starts_at": clock.iso(at(day, start)),
                 "ends_at": clock.iso(at(day, end)), "status": status, "late_minutes": None,
                 "hours_override": None, "cancel_source": "", "flag": ""}, **extra)


def test_base_date_is_monday():
    assert MON.isoweekday() == 1


# ── Расстояние ────────────────────────────────────────────────────────────────

def test_distance_one_degree_of_latitude():
    assert d.distance_m(41, 69, 42, 69) == pytest.approx(111_195, abs=50)
    assert d.distance_m(41.311, 69.279, 41.311, 69.279) == 0


def test_geo_verdict_radius_boundary():
    lat, lon = SCHOOL_A["lat"], SCHOOL_A["lon"]
    assert d.geo_verdict(SCHOOL_A, lat + 100 * METRE, lon) == ("ok", 100)
    assert d.geo_verdict(SCHOOL_A, lat + 149 * METRE, lon)[0] == "ok"
    assert d.geo_verdict(SCHOOL_A, lat + 151 * METRE, lon)[0] == "far"
    assert d.geo_verdict(SCHOOL_C, lat, lon) == ("no_coords", None)
    no_radius = dict(SCHOOL_A, radius_m=None)
    assert d.geo_verdict(no_radius, lat + 140 * METRE, lon)[0] == "ok", "радиус по умолчанию — 150 м"


# ── Срок действия занятия ─────────────────────────────────────────────────────

def test_entry_active_on():
    e = entry(1, created_at="2026-11-10")
    assert not d.entry_active_on(e, date(2026, 11, 9)), "до того дня, как внесли, — нет"
    assert d.entry_active_on(e, date(2026, 11, 10))
    e = entry(1, created_at="2026-11-10", valid_from="2026-11-01", valid_to="2026-11-30")
    assert d.entry_active_on(e, date(2026, 11, 1)), "явный valid_from главнее даты внесения"
    assert d.entry_active_on(e, date(2026, 11, 30))
    assert not d.entry_active_on(e, date(2026, 12, 1))
    assert d.entry_active_on({"weekday": 1}, MON), "без дат — всегда"


# ── Расписание → уроки ────────────────────────────────────────────────────────

def test_weekly_lessons_in_tashkent_time():
    lessons = d.expected_lessons(database(entry(1)), MON, NEXT_MON + timedelta(days=6), [])
    assert [l["date"] for l in lessons] == ["2026-11-23", "2026-11-30"]
    first = lessons[0]
    assert first["starts_at"] == "2026-11-23T04:00:00+00:00" and first["ends_at"] == "2026-11-23T04:45:00+00:00"
    assert first["status"] == "planned" and first["user_id"] == 2 and first["original_user_id"] is None
    assert (first["teacher_name"], first["school_name"], first["class_name"], first["room"]) == \
        ("Каримова Д.", "Школа №1", "5-А", "12")


def test_only_tracked_teachers_get_lessons():
    """Учитель занятия по умолчанию — тот, кто его внёс; без флажка он не отмечается."""
    db = database(entry(1, user_id=1), entry(2, user_id=4), entry(3, user_id=None), entry(4, user_id=99))
    assert d.expected_lessons(db, MON, MON, []) == []


def test_lessons_respect_created_at_and_validity():
    db = database(entry(1, created_at="2026-11-25"))
    assert d.expected_lessons(db, MON, NEXT_MON, [])[0]["date"] == "2026-11-30"


def test_schedule_change_from_date():
    """Смена расписания с даты: старое занятие закрыто, новое действует с понедельника."""
    db = database(entry(1, valid_to="2026-11-29"), entry(2, start="10:00", end="10:45", valid_from="2026-11-30"))
    lessons = d.expected_lessons(db, MON, NEXT_MON, [])
    assert [(l["entry_id"], l["date"]) for l in lessons] == [(1, "2026-11-23"), (2, "2026-11-30")]


def test_broken_entries_are_skipped():
    db = database(entry(1, start="10:00", end="09:00"), entry(2, class_id=99), entry(3, weekday=9),
                  entry(4, start="25:00"))
    assert d.expected_lessons(db, MON, MON, []) == []


def test_lesson_after_midnight_belongs_to_tashkent_date():
    """Урок во вторник в 00:30 по Ташкенту — это понедельник 19:30 UTC, но дата урока — вторник."""
    lessons = d.expected_lessons(database(entry(1, weekday=2, start="00:30", end="01:15")), MON, TUE, [])
    assert len(lessons) == 1
    assert lessons[0]["date"] == "2026-11-24"
    assert lessons[0]["starts_at"] == "2026-11-23T19:30:00+00:00"


def test_holiday_for_all_schools_over_a_range():
    db = database(entry(1), entry(2, class_id=2))
    calendar = [exception(1, "holiday", MON, MON + timedelta(days=3), reason="Каникулы")]
    lessons = d.expected_lessons(db, MON, NEXT_MON, calendar)
    this_week = [l for l in lessons if l["date"] == "2026-11-23"]
    assert len(this_week) == 2
    assert all(l["status"] == "cancelled" and l["cancel_source"] == "exception" for l in this_week)
    assert this_week[0]["note"] == "Каникулы"
    assert all(l["status"] == "planned" for l in lessons if l["date"] == "2026-11-30")


def test_holiday_for_one_school():
    db = database(entry(1), entry(2, class_id=2))
    calendar = [exception(1, "holiday", MON, school_id=2)]
    by_school = {l["school_id"]: l["status"] for l in d.expected_lessons(db, MON, MON, calendar)}
    assert by_school == {1: "planned", 2: "cancelled"}


def test_cancel_one_entry_or_one_teacher():
    db = database(entry(1), entry(2, start="11:00", end="11:45"), entry(3, class_id=2, user_id=3))
    by_entry = [exception(1, "cancel", MON, entry_id=2)]
    statuses = {l["entry_id"]: l["status"] for l in d.expected_lessons(db, MON, MON, by_entry)}
    assert statuses == {1: "planned", 2: "cancelled", 3: "planned"}

    sick = [exception(1, "cancel", MON, MON + timedelta(days=2), user_id=2, reason="Болеет")]
    statuses = {l["entry_id"]: l["status"] for l in d.expected_lessons(db, MON, MON, sick)}
    assert statuses == {1: "cancelled", 2: "cancelled", 3: "planned"}


def test_substitute_teacher():
    db = database(entry(1))
    calendar = [exception(1, "substitute", MON, entry_id=1, substitute_user_id=3, reason="Замена")]
    lessons = d.expected_lessons(db, MON, NEXT_MON, calendar)
    today, next_week = lessons
    assert (today["user_id"], today["original_user_id"], today["teacher_name"]) == (3, 2, "Юсупов Б.")
    assert today["note"] == "Замена"
    assert (next_week["user_id"], next_week["original_user_id"]) == (2, None), "замена только на свою дату"


def test_latest_substitute_wins_and_untracked_substitute_drops_the_lesson():
    db = database(entry(1))
    calendar = [exception(1, "substitute", MON, entry_id=1, substitute_user_id=4),
                exception(2, "substitute", MON, user_id=2, substitute_user_id=3)]
    assert d.expected_lessons(db, MON, MON, calendar)[0]["user_id"] == 3
    only_untracked = calendar[:1]
    assert d.expected_lessons(db, MON, MON, only_untracked) == [], "заменяющий без флажка не отмечается"


def test_cancel_beats_substitute():
    db = database(entry(1))
    calendar = [exception(1, "substitute", MON, entry_id=1, substitute_user_id=3),
                exception(2, "cancel", MON, user_id=3, reason="Заменяющий тоже заболел")]
    only = d.expected_lessons(db, MON, MON, calendar)[0]
    assert only["status"] == "cancelled" and only["user_id"] == 3


# ── Сверка с уже разложенными уроками ─────────────────────────────────────────

def _plan(db, existing, now, calendar=()):
    expected = d.expected_lessons(db, clock.today(now), clock.today(now) + timedelta(days=13), calendar)
    tracked = {u["id"] for u in db["users"] if u.get("checkin_tracked")}
    return d.plan_changes(expected, existing, now, tracked)


def _apply(existing, changes, next_id=100):
    rows = {l["id"]: dict(l) for l in existing}
    for item in changes["update"]:
        rows[item["id"]].update(item["set"])
    for item in changes["delete"]:
        rows.pop(item["id"])
    for i, item in enumerate(changes["insert"], next_id):
        new = dict(item, id=i, checkin_id=None, late_minutes=None, hours_override=None, flag="")
        new.pop("reason")
        rows[i] = new
    return list(rows.values())


def _joint_db(*schedule):
    """Школа №1 с двумя классами: объединённый урок — по занятию у каждого класса."""
    db = database(*schedule)
    db["classes"].append({"id": 4, "school_id": 1, "name": "5-Б"})
    return db


def test_combined_classes_make_one_lesson():
    """Объединённые классы в таблице — два занятия с общим учителем и временем,
    но урок у преподавателя один: одна отметка и одни часы."""
    db = _joint_db(entry(1, room=""), entry(2, class_id=4, room="14"), entry(3, start="10:00", end="10:45"))
    lessons = d.expected_lessons(db, MON, MON, [])
    assert [(l["entry_id"], l["class_name"], l["room"]) for l in lessons] == [(1, "5-А, 5-Б", "14"), (3, "5-А", "12")]
    rows = materialize(lessons)
    for row in rows:
        row["status"] = d.CHECKED_IN
    assert d.report(rows, db["users"], MON, MON, at(TUE, "08:00"), 5)["totals"]["hours"] == 1.5


def test_combined_classes_split_by_teacher_or_cancel():
    """Разные учителя или отмена одного класса — уже не общий урок."""
    db = _joint_db(entry(1), entry(2, class_id=4, user_id=3))
    assert len(d.expected_lessons(db, MON, MON, [])) == 2
    db = _joint_db(entry(1), entry(2, class_id=4))
    calendar = [exception(1, d.CANCEL, MON, entry_id=2)]
    lessons = d.expected_lessons(db, MON, MON, calendar)
    assert sorted((l["entry_id"], l["status"]) for l in lessons) == [(1, d.PLANNED), (2, d.CANCELLED)]


def test_combined_lesson_change_today_keeps_one_lesson():
    """Сегодня до урока из объединённого урока убрали первый класс: урок держится за оставшееся
    занятие — и сегодня, и дальше; двух уроков на одно время не бывает."""
    now = at(MON, "08:00")
    rows = _apply([], _plan(_joint_db(entry(1), entry(2, class_id=4)), [], now))
    assert len(rows) == 2, "сегодня и через неделю"
    changes = _plan(_joint_db(entry(2, class_id=4)), rows, now)
    assert sorted((l["entry_id"], l["date"]) for l in changes["insert"]) == [(2, "2026-11-23"), (2, "2026-11-30")]
    assert sorted(x["lesson"]["date"] for x in changes["delete"]) == ["2026-11-23", "2026-11-30"]
    rows = _apply(rows, changes, next_id=200)
    assert sorted((l["entry_id"], l["date"]) for l in rows) == [(2, "2026-11-23"), (2, "2026-11-30")]


def test_first_run_inserts_only_lessons_not_started():
    db = database(entry(1, start="07:00", end="07:45"), entry(2))
    changes = _plan(db, [], at(MON, "08:00"))
    keys = sorted((l["entry_id"], l["date"]) for l in changes["insert"])
    assert keys == [(1, "2026-11-30"), (2, "2026-11-23"), (2, "2026-11-30")], "07:00 сегодня уже прошёл"
    assert not changes["update"] and not changes["delete"]


def test_reconcile_is_idempotent():
    db = database(entry(1), entry(2, class_id=2, user_id=3))
    now = at(MON, "08:00")
    rows = _apply([], _plan(db, [], now))
    assert _plan(db, rows, now) == {"insert": [], "update": [], "delete": []}


def test_schedule_edit_moves_today_lesson_before_it_starts():
    """Время занятия сдвинули утром в день урока — сегодняшний урок тоже на новом времени
    («Обзор» и бот видят его сразу); урок, на который как раз отмечаются, не двигается."""
    now = at(MON, "08:00")
    rows = _apply([], _plan(database(entry(1)), [], now))
    changes = _plan(database(entry(1, start="10:00", end="10:45")), rows, now)
    moved = {next(l for l in rows if l["id"] == u["id"])["date"]: u for u in changes["update"]}
    assert set(moved) == {"2026-11-23", "2026-11-30"}
    assert moved["2026-11-23"]["set"]["starts_at"] == "2026-11-23T05:00:00+00:00" and moved["2026-11-23"]["reason"] == "schedule"
    assert moved["2026-11-23"]["before"]["starts_at"] == "2026-11-23T04:00:00+00:00"
    today_id = next(l for l in rows if l["date"] == "2026-11-23")["id"]
    held = d.plan_changes(d.expected_lessons(database(entry(1, start="10:00", end="10:45")), MON, NEXT_MON, []),
                          rows, now, {2, 3}, locked=[today_id])
    assert [u["id"] for u in held["update"]] != [] and today_id not in {u["id"] for u in held["update"]}
    late = _plan(database(entry(1, start="07:00", end="07:45")), rows, now)
    assert {next(l for l in rows if l["id"] == u["id"])["date"] for u in late["update"]} == {"2026-11-30"}, \
        "новое время сегодня уже прошло — сегодняшний урок прежний"


def test_deleted_entry_removes_lessons_not_started_today_too():
    now = at(MON, "08:00")
    rows = _apply([], _plan(database(entry(1)), [], now))
    changes = _plan(database(), rows, now)
    assert sorted(x["lesson"]["date"] for x in changes["delete"]) == ["2026-11-23", "2026-11-30"]
    assert changes["delete"][0]["reason"] == "schedule"
    started = _plan(database(), rows, at(MON, "09:10"))
    assert [x["lesson"]["date"] for x in started["delete"]] == ["2026-11-30"], "начавшийся урок не трогаем"


def test_holiday_added_today_cancels_today_and_removing_it_brings_lesson_back():
    now = at(MON, "08:00")
    db = database(entry(1))
    rows = _apply([], _plan(db, [], now))
    holiday = [exception(1, "holiday", MON, reason="Школа закрыта")]
    changes = _plan(db, rows, now, holiday)
    assert len(changes["update"]) == 1 and changes["update"][0]["reason"] == "calendar"
    assert changes["update"][0]["set"]["status"] == "cancelled"
    rows = _apply(rows, changes)
    revived = _plan(db, rows, now)
    assert revived["update"][0]["set"] == {"status": "planned", "cancel_source": "", "note": ""}


def test_substitute_applies_to_todays_lesson_before_it_starts():
    now = at(MON, "08:00")
    db = database(entry(1))
    rows = _apply([], _plan(db, [], now))
    changes = _plan(db, rows, now, [exception(1, "substitute", MON, entry_id=1, substitute_user_id=3)])
    assert changes["update"][0]["set"]["user_id"] == 3
    started = _plan(db, rows, at(MON, "09:01"), [exception(1, "substitute", MON, entry_id=1, substitute_user_id=3)])
    assert started["update"] == [], "начавшийся урок не переназначается"


def test_untracked_teacher_loses_not_started_lessons_including_today():
    now = at(MON, "08:00")
    db = database(entry(1))
    rows = _apply([], _plan(db, [], now))
    db["users"][1]["checkin_tracked"] = False
    changes = _plan(db, rows, now)
    assert sorted(x["lesson"]["date"] for x in changes["delete"]) == ["2026-11-23", "2026-11-30"]
    assert {x["reason"] for x in changes["delete"]} == {"untracked"}


def test_reconcile_never_touches_decided_started_or_one_off_lessons():
    now = at(MON, "08:00")
    db = database(entry(1), entry(2, start="11:00", end="11:45"))
    rows = _apply([], _plan(db, [], now))
    today_1 = next(l for l in rows if l["entry_id"] == 1 and l["date"] == "2026-11-23")
    today_2 = next(l for l in rows if l["entry_id"] == 2 and l["date"] == "2026-11-23")
    today_1["status"] = "checked_in"
    today_2.update(status="cancelled", cancel_source="admin")
    one_off = dict(today_1, id=500, entry_id=None, status="planned")
    rows.append(one_off)
    holiday = [exception(1, "holiday", MON, MON + timedelta(days=13))]
    changes = _plan(db, rows, now, holiday)
    touched = {u["id"] for u in changes["update"]} | {x["id"] for x in changes["delete"]}
    assert today_1["id"] not in touched and today_2["id"] not in touched and 500 not in touched
    assert len(changes["update"]) == 2, "праздник отменил только уроки следующей недели"

    later = _plan(database(), rows, at(MON, "09:30"))
    assert today_1["id"] not in {x["id"] for x in later["delete"]}


# ── Блоки ─────────────────────────────────────────────────────────────────────

def test_two_lessons_in_a_row_make_one_block():
    first = lesson(1, MON, "09:00", "09:45")
    assert len(d.blocks([first, lesson(2, MON, "10:15", "11:00")], 30)) == 1, "перерыв 30 минут — один блок"
    assert len(d.blocks([first, lesson(2, MON, "10:16", "11:00")], 30)) == 2, "31 минута — два"


def test_blocks_split_by_school_and_teacher():
    lessons = [lesson(1, MON, "09:00", "09:45", school_id=1), lesson(2, MON, "09:50", "10:35", school_id=2),
               lesson(3, MON, "10:40", "11:25", school_id=1)]
    assert [[l["id"] for l in b] for b in d.blocks(lessons, 30)] == [[1], [2], [3]], "A-B-A — три блока"
    assert [[l["id"] for l in b] for b in d.blocks(lessons, 30, whole_day=True)] == [[1], [2], [3]], \
        "и при отметке на весь день: между уроками A был урок в B"
    other = lesson(4, MON, "09:50", "10:35", user_id=3)
    assert len(d.blocks([lessons[0], other], 30)) == 2, "у разных преподавателей — разные блоки"


def test_whole_day_block_ignores_breaks():
    """Тимур 30.11: уроки 09:40, 11:25, 12:15, 13:40, 15:05 в одной школе. Перерывы 40–60 минут
    разбивали день на 4 блока (4 отметки и 4 напоминания) — теперь это один блок."""
    day = [lesson(1, MON, "09:40", "10:25"), lesson(2, MON, "11:25", "12:10"), lesson(3, MON, "12:15", "13:00"),
           lesson(4, MON, "13:40", "14:25"), lesson(5, MON, "15:05", "15:50")]
    assert [[l["id"] for l in b] for b in d.blocks(day, 30)] == [[1], [2, 3], [4], [5]]
    assert [[l["id"] for l in b] for b in d.blocks(day, 30, whole_day=True)] == [[1, 2, 3, 4, 5]]
    assert [l["id"] for l in d.block_of(day[3], day, 30, whole_day=True)] == [1, 2, 3, 4, 5]
    assert [l["id"] for l in d.block_of(day[3], day, 30)] == [4]
    next_day = lesson(6, TUE, "09:00", "09:45")
    assert len(d.blocks(day + [next_day], 30, whole_day=True)) == 2, "другой день — другой блок"


def test_one_late_reminder_per_block():
    """«Урок идёт, а отметки нет» — одно на блок: по второму уроку блока уже не пишем."""
    day = [lesson(1, MON, "09:40", "10:25"), lesson(2, MON, "11:25", "12:10")]
    assert d.first_missed_in_block(day[0], day, set())
    assert not d.first_missed_in_block(day[1], day, {1}), "по первому уроку блока уже напомнили"
    assert d.first_missed_in_block(day[1], day, {2}), "повтор по тому же уроку решает очередь (UNIQUE)"


def test_repeat_checkin_without_video_keeps_accepted_one():
    """Суннат 30.11: отметился с кругляшком, потом прислал точку ещё раз и не успел кругляшок —
    уроки, закрытые первой отметкой, не портятся. Новая отметка с кругляшком — ложится как обычно."""
    assert not d.checkin_applies("accepted", video_ok=False)
    assert d.checkin_applies("accepted", video_ok=True)
    assert d.checkin_applies("no_video", video_ok=False)
    assert d.checkin_applies(None, video_ok=False)


def test_schedule_lessons_of_all_teachers_with_calendar():
    """Часы без отметок: уроки по расписанию всех учителей, отмены и замены календаря учтены,
    срок занятия — только явный (весь месяц, даже если занятие внесли позже)."""
    db_ = database(entry(1, user_id=4, created_at="2026-11-28"), entry(2, class_id=2, weekday=2, user_id=2),
                   entry(3, class_id=1, weekday=1, start="09:00", end="09:45", user_id=4))
    db_["schedule"][2]["class_id"] = 1
    calendar = [exception(1, d.CANCEL, MON + timedelta(days=7), entry_id=1),
                exception(2, d.SUBSTITUTE, TUE, entry_id=2, substitute_user_id=4)]
    lessons = d.schedule_lessons(db_, MON, MON + timedelta(days=8), calendar)
    mon = [l for l in lessons if l["date"] == MON.isoformat()]
    assert len(mon) == 1 and mon[0]["entry_ids"] == [1, 3] and mon[0]["user_id"] == 4, \
        "неотмечающийся Петров тоже; два занятия одного времени — один урок, оба номера"
    assert mon[0]["id"] is None and mon[0]["source"] == "schedule"
    tue = next(l for l in lessons if l["date"] == TUE.isoformat())
    assert (tue["user_id"], tue["original_user_id"]) == (4, 2), "замена — заменяющему"
    assert next(l for l in lessons if l["date"] == NEXT_MON.isoformat())["status"] == d.CANCELLED


def test_month_lessons_by_schedule_before_date_then_by_checkins():
    db_ = database(entry(1, user_id=2), entry(2, class_id=2, weekday=2, user_id=4))
    scheduled = d.schedule_lessons(db_, MON - timedelta(days=7), NEXT_MON + timedelta(days=1), [])
    test_mark = materialize([lesson(9, MON - timedelta(days=7), "09:00", "09:45", status=d.CHECKED_IN)])
    own = materialize([lesson(1, NEXT_MON, "09:00", "09:45", status=d.LATE)], start_id=20)
    now = at(NEXT_MON + timedelta(days=1), "12:00")
    picked = d.month_lessons(test_mark + own, scheduled, db_["users"], NEXT_MON, now)
    by = {(l["user_id"], l["date"]): l["status"] for l in picked}
    assert by[(2, (MON - timedelta(days=7)).isoformat())] == d.BY_SCHEDULE, "до даты — по расписанию"
    assert 9 not in {l.get("id") for l in picked}, "отметка до даты не учитывается"
    assert by[(2, MON.isoformat())] == d.BY_SCHEDULE
    assert by[(2, NEXT_MON.isoformat())] == d.LATE, "с даты — по отметкам, без удвоения"
    assert by[(4, (NEXT_MON + timedelta(days=1)).isoformat())] == d.BY_SCHEDULE, "кто не отмечается — по расписанию"
    later = d.month_lessons([], scheduled, db_["users"], NEXT_MON, at(MON - timedelta(days=8), "12:00"))
    assert all(l["status"] == d.PLANNED for l in later), "будущее — впереди"
    plain = d.month_lessons(own, scheduled, db_["users"], None, now)
    assert {l["user_id"] for l in plain if l["status"] == d.BY_SCHEDULE} == {4}, "без даты — только неотмечающиеся"
    hours = d.report(picked, db_["users"], MON - timedelta(days=7), NEXT_MON + timedelta(days=1), now, 5, True)
    assert {r["user_id"]: r["hours"] for r in hours["teachers"]} == {2: 3.0, 4: 3.0}


def test_schedule_projected_back_before_checkins_and_no_admin():
    """Расписание, внесённое в конце месяца («действует с 30.11»), до начала отметок даёт часы за весь
    месяц — если в то время у класса не стояло другое занятие. Занятия на администраторе не считаются."""
    since = NEXT_MON
    db_ = database(entry(1, user_id=2, valid_from=since.isoformat()),                    # новое — с 30.11
                   entry(2, class_id=2, user_id=3, valid_from=since.isoformat()),         # новое — с 30.11
                   entry(3, class_id=2, user_id=3, valid_to=(since - timedelta(days=1)).isoformat()),  # старое
                   entry(4, class_id=3, user_id=1))                                       # на администраторе
    lessons = d.schedule_lessons(db_, MON, since, [], backfill_before=since)
    by = sorted((l["date"], l["entry_id"], l["user_id"]) for l in lessons)
    assert (MON.isoformat(), 1, 2) in by, "новое занятие перенесено на 23.11"
    assert (MON.isoformat(), 2, 3) not in by and (MON.isoformat(), 3, 3) in by, "в то время стояло старое — оно главнее"
    assert all(user != 1 for _, _, user in by), "администратор уроков не ведёт"
    assert not d.schedule_lessons(db_, MON, MON, [], backfill_before=None) or \
        all(l["entry_id"] == 3 for l in d.schedule_lessons(db_, MON, MON, [])), "без даты — только по сроку"


def test_soon_reminders_one_per_school_block():
    """Две школы в день: напоминание перед первым уроком каждой школы, пока там нет отметки."""
    day = [lesson(1, TUE, "09:00", "09:45", school_id=1), lesson(2, TUE, "09:50", "10:35", school_id=1),
           lesson(3, TUE, "13:00", "13:45", school_id=2), lesson(4, TUE, "13:50", "14:35", school_id=2)]
    ids = lambda now: [l["id"] for l in d.soon_reminders(day, now, 10, 30)]
    assert ids(at(TUE, "08:52")) == [1], "за 8 минут до первого урока в школе A"
    assert ids(at(TUE, "08:40")) == [], "рано — 20 минут до урока"
    assert ids(at(TUE, "09:45")) == [], "второй урок школы A — продолжение блока, не напоминаем"
    assert ids(at(TUE, "12:51")) == [3], "вторая школа — своё напоминание"
    assert ids(at(TUE, "13:00")) == [], "урок начался — дальше напоминание «уже идёт»"
    assert d.soon_reminders(day, at(TUE, "12:51"), 0, 30) == [], "0 — не напоминать"


def test_soon_reminder_once_a_day_per_school():
    """Отметка на весь день: «скоро урок» — только перед первым уроком дня в школе."""
    day = [lesson(1, TUE, "09:40", "10:25"), lesson(2, TUE, "11:25", "12:10", status=d.PLANNED)]
    assert [l["id"] for l in d.soon_reminders(day, at(TUE, "11:16"), 10, 30)] == [2], "по перерыву — новый блок"
    assert d.soon_reminders(day, at(TUE, "11:16"), 10, 30, whole_day=True) == [], "весь день — один блок"
    assert [l["id"] for l in d.soon_reminders(day, at(TUE, "09:31"), 10, 30, whole_day=True)] == [1]


def test_soon_reminders_skip_checked_and_cancelled():
    checked = [lesson(1, TUE, "13:00", "13:45", status=d.CHECKED_IN), lesson(2, TUE, "13:50", "14:35")]
    assert d.soon_reminders(checked, at(TUE, "12:55"), 10, 30) == [], "в блоке уже отметился"
    cancelled = [lesson(1, TUE, "13:00", "13:45", status=d.CANCELLED), lesson(2, TUE, "13:50", "14:35")]
    assert [l["id"] for l in d.soon_reminders(cancelled, at(TUE, "13:45"), 10, 30)] == [2], \
        "первый урок отменён — напоминаем перед следующим"


def test_block_across_midnight():
    late_evening = lesson(1, MON, "23:00", "23:45")
    after_midnight = lesson(2, TUE, "00:15", "01:00")
    assert len(d.blocks([after_midnight, late_evening], 30)) == 1


# ── Выбор урока для отметки ───────────────────────────────────────────────────

A_LAT, A_LON = SCHOOL_A["lat"], SCHOOL_A["lon"]
B_LAT, B_LON = SCHOOL_B["lat"], SCHOOL_B["lon"]


def test_window_opens_60_minutes_before():
    """Окно — за 60 минут; раньше — только если учитель уже у школы (ранний приход)."""
    lessons = [lesson(1, MON, "09:00", "09:45")]
    far_lat = A_LAT + 2000 * METRE
    assert d.pick_block(lessons, at(MON, "07:59"), far_lat, A_LON, SCHOOLS, SETTINGS) == {
        "result": "no_lesson", "next": {"starts_at": lessons[0]["starts_at"], "school_id": 1,
                                        "opens_at": clock.iso(at(MON, "08:00"))}}
    picked = d.pick_block(lessons, at(MON, "08:00"), A_LAT, A_LON, SCHOOLS, SETTINGS)
    assert picked["result"] == "ok" and [l["id"] for l in picked["open"]] == [1]
    assert picked["geo"] == "ok" and picked["distance_m"] == 0 and picked["school_id"] == 1


def test_early_arrival_at_school_is_accepted():
    """Спартак 30.11: в 07:50 уже в школе, первый урок в 09:45 — отметка на уроки дня, а не «нет урока».
    Далеко от школы или у школы нет точки — как раньше: «нет урока», с ближайшим уроком."""
    day = [lesson(1, MON, "09:45", "10:25"), lesson(2, MON, "12:45", "13:25"), lesson(3, MON, "15:00", "15:40")]
    picked = d.pick_block(day, at(MON, "07:50"), A_LAT + 50 * METRE, A_LON, SCHOOLS, SETTINGS)
    assert picked["result"] == "ok" and picked["early"] is True and picked["geo"] == "ok"
    assert [l["id"] for l in picked["open"]] == [1, 2, 3], "отметка на весь день в школе"
    outcomes = [d.lesson_outcome(l, at(MON, "07:50"), "ok", True, SETTINGS)["status"] for l in picked["open"]]
    assert outcomes == ["checked_in"] * 3
    no_point = [lesson(1, MON, "09:45", "10:25", school_id=3)]
    assert d.pick_block(no_point, at(MON, "07:50"), A_LAT, A_LON, SCHOOLS, SETTINGS)["result"] == "no_lesson"
    tomorrow = [lesson(1, TUE, "09:00", "09:45")]
    assert d.pick_block(tomorrow, at(MON, "18:00"), A_LAT, A_LON, SCHOOLS, SETTINGS) == {
        "result": "no_lesson", "next": None}, "уроки завтра — не сегодня"


def test_early_arrival_picks_the_school_where_the_teacher_is():
    """Утром у школы B, а первый урок дня — в A: отметка на уроки B."""
    day = [lesson(1, MON, "09:00", "09:45", school_id=1), lesson(2, MON, "11:00", "11:45", school_id=2)]
    picked = d.pick_block(day, at(MON, "07:30"), B_LAT, B_LON, SCHOOLS, SETTINGS)
    assert picked["result"] == "ok" and picked["school_id"] == 2 and [l["id"] for l in picked["open"]] == [2]


def test_recheck_far_after_school_point_fixed():
    """ForKids: точка школы стояла в 915 м от здания — отметка «далеко». Точку поправили — урок засчитан;
    поправили, но всё ещё далеко — новое расстояние; ничего не поменялось — None."""
    far = lesson(1, MON, "09:00", "09:45", status=d.NEEDS_REVIEW, flag="far", late_minutes=0)
    point = {"lat": A_LAT, "lon": A_LON, "distance_m": 915}
    assert d.recheck_geo(far, point, SCHOOL_A, 5) == {"status": "checked_in", "flag": "", "geo": "ok", "distance_m": 0}
    moved = dict(SCHOOL_A, lat=A_LAT + 500 * METRE)
    assert d.recheck_geo(far, point, moved, 5) == {"status": "needs_review", "flag": "far", "geo": "far", "distance_m": 500}
    assert d.recheck_geo(far, dict(point, distance_m=500), moved, 5) is None
    no_video = dict(far, flag="no_video,far")
    assert d.recheck_geo(no_video, point, SCHOOL_A, 5)["flag"] == "no_video", "другие причины остаются"


def test_window_closes_at_end_of_last_lesson():
    lessons = [lesson(1, MON, "09:00", "09:45"), lesson(2, MON, "09:55", "10:40")]
    assert d.pick_block(lessons, at(MON, "10:39"), A_LAT, A_LON, SCHOOLS, SETTINGS)["result"] == "ok"
    assert d.pick_block(lessons, at(MON, "10:40"), A_LAT, A_LON, SCHOOLS, SETTINGS)["result"] == "no_lesson"


def test_two_schools_in_one_day_pick_the_nearest():
    lessons = [lesson(1, MON, "09:00", "09:45", school_id=1), lesson(2, MON, "10:30", "11:15", school_id=2)]
    from_b = d.pick_block(lessons, at(MON, "09:40"), B_LAT, B_LON, SCHOOLS, SETTINGS)
    assert from_b["school_id"] == 2 and from_b["geo"] == "ok"
    from_a = d.pick_block(lessons, at(MON, "09:40"), A_LAT, A_LON, SCHOOLS, SETTINGS)
    assert from_a["school_id"] == 1


def test_far_from_school_and_school_without_coords():
    lessons = [lesson(1, MON, "09:00", "09:45")]
    far = d.pick_block(lessons, at(MON, "08:55"), A_LAT + 2000 * METRE, A_LON, SCHOOLS, SETTINGS)
    assert far["result"] == "ok" and far["geo"] == "far" and far["distance_m"] == 2000
    no_coords = d.pick_block([lesson(1, MON, "09:00", "09:45", school_id=3)], at(MON, "08:55"),
                             A_LAT, A_LON, SCHOOLS, SETTINGS)
    assert no_coords["geo"] == "no_coords" and no_coords["distance_m"] is None


def test_already_checked_in_and_cancelled():
    done = [lesson(1, MON, "09:00", "09:45", status="checked_in")]
    assert d.pick_block(done, at(MON, "09:10"), A_LAT, A_LON, SCHOOLS, SETTINGS)["result"] == "already"
    cancelled = [lesson(1, MON, "09:00", "09:45", status="cancelled")]
    assert d.pick_block(cancelled, at(MON, "09:10"), A_LAT, A_LON, SCHOOLS, SETTINGS)["result"] == "no_lesson"


def test_done_school_nearby_beats_open_school_far_away():
    """Отметился в школе A и прислал точку ещё раз, а у школы B уже открылось окно:
    отвечаем «уже отмечено», а не записываем B «далеко от школы»."""
    lessons = [lesson(1, MON, "09:00", "09:45", school_id=1, status="checked_in"),
               lesson(2, MON, "10:30", "11:15", school_id=2)]
    assert d.pick_block(lessons, at(MON, "09:40"), A_LAT, A_LON, SCHOOLS, SETTINGS)["result"] == "already"


def test_block_partly_done_gives_only_open_lessons():
    lessons = [lesson(1, MON, "09:00", "09:45", status="checked_in"), lesson(2, MON, "09:55", "10:40")]
    picked = d.pick_block(lessons, at(MON, "09:50"), A_LAT, A_LON, SCHOOLS, SETTINGS)
    assert [l["id"] for l in picked["open"]] == [2] and len(picked["block"]) == 2


def test_midnight_checkin_in_utc_and_tashkent():
    """Урок вторника в 00:30: точка в 23:45 понедельника (18:45 UTC) и в 00:40 (19:40 UTC)."""
    lessons = [lesson(1, TUE, "00:30", "01:15")]
    evening = datetime(2026, 11, 23, 18, 45, tzinfo=timezone.utc)
    picked = d.pick_block(lessons, evening, A_LAT, A_LON, SCHOOLS, SETTINGS)
    assert picked["result"] == "ok"
    assert d.lesson_outcome(picked["open"][0], evening, "ok", True, SETTINGS)["status"] == "checked_in"
    after = datetime(2026, 11, 23, 19, 40, tzinfo=timezone.utc)
    outcome = d.lesson_outcome(lessons[0], after, "ok", True, SETTINGS)
    assert outcome == {"status": "late", "late_minutes": 10, "flag": ""}


# ── Исход отметки ─────────────────────────────────────────────────────────────

@pytest.mark.parametrize("hhmm,status,late", [
    ("08:30", "checked_in", 0), ("09:00", "checked_in", 0), ("09:05", "checked_in", 5),
    ("09:06", "late", 6), ("09:44", "late", 44),
])
def test_lateness_and_grace(hhmm, status, late):
    outcome = d.lesson_outcome(lesson(1, MON, "09:00", "09:45"), at(MON, hhmm), "ok", True, SETTINGS)
    assert (outcome["status"], outcome["late_minutes"], outcome["flag"]) == (status, late, "")


def test_checkin_after_lesson_ended_goes_to_review():
    outcome = d.lesson_outcome(lesson(1, MON, "09:00", "09:45"), at(MON, "09:45"), "ok", True, SETTINGS)
    assert outcome == {"status": "needs_review", "late_minutes": 45, "flag": "ended"}


@pytest.mark.parametrize("geo,video_ok,flag", [
    ("far", True, "far"), ("no_coords", True, "no_coords"), ("ok", False, "no_video"), ("far", False, "no_video,far"),
])
def test_disputed_checkins_go_to_review_with_lateness_kept(geo, video_ok, flag):
    outcome = d.lesson_outcome(lesson(1, MON, "09:00", "09:45"), at(MON, "09:12"), geo, video_ok, SETTINGS)
    assert outcome == {"status": "needs_review", "late_minutes": 12, "flag": flag}


def test_checkin_after_no_checkin_is_late_and_after_reject_is_review():
    no_checkin = lesson(1, MON, "09:00", "09:45", status="no_checkin")
    assert d.lesson_outcome(no_checkin, at(MON, "09:20"), "ok", True, SETTINGS)["status"] == "late"
    rejected = lesson(1, MON, "09:00", "09:45", status="rejected")
    outcome = d.lesson_outcome(rejected, at(MON, "09:20"), "ok", True, SETTINGS)
    assert outcome["status"] == "needs_review" and outcome["flag"] == "after_reject"


def test_one_checkin_closes_the_whole_block():
    block = [lesson(1, MON, "09:00", "09:45"), lesson(2, MON, "09:55", "10:40")]
    moment = at(MON, "09:20")
    picked = d.pick_block(block, moment, A_LAT, A_LON, SCHOOLS, SETTINGS)
    outcomes = [d.lesson_outcome(l, moment, picked["geo"], True, SETTINGS) for l in picked["open"]]
    assert [(o["status"], o["late_minutes"]) for o in outcomes] == [("late", 20), ("checked_in", 0)]


def test_grace_comes_from_settings():
    outcome = d.lesson_outcome(lesson(1, MON, "09:00", "09:45"), at(MON, "09:08"), "ok", True,
                               dict(SETTINGS, grace_minutes=10))
    assert outcome["status"] == "checked_in"


# ── Нет отметки → очередь ─────────────────────────────────────────────────────

def test_due_for_review():
    planned = lesson(1, MON, "09:00", "09:45")
    assert not d.due_for_review(planned, at(MON, "09:14"), 15)
    assert d.due_for_review(planned, at(MON, "09:15"), 15)
    assert not d.due_for_review(planned, at(MON, "09:15"), 15, pending=True), "ждём кругляшок — не торопимся"
    assert not d.due_for_review(dict(planned, status="late"), at(MON, "10:00"), 15)
    assert not d.due_for_review(dict(planned, status="cancelled"), at(MON, "10:00"), 15)


# ── Нагрузка в учебную неделю ─────────────────────────────────────────────────

def test_weekly_load_by_schedule():
    """Часы в учебную неделю по расписанию — по ним считается зарплата: урок = час, по школам;
    объединённые классы — один урок; урок вдвоём — у каждого учителя свой."""
    assert d.load_week(date(2026, 12, 2)) == (date(2026, 11, 30), date(2026, 12, 6))
    db_ = database(entry(1, user_id=2), entry(2, class_id=2, weekday=2, user_id=2, start="10:00", end="10:30"),
                   entry(3, class_id=1, weekday=3, user_id=3), entry(4, class_id=1, weekday=3, user_id=2),
                   entry(5, class_id=2, weekday=4, user_id=1))
    db_["schedule"].append(dict(entry(6, class_id=3, weekday=1, user_id=2), start="09:00", end="09:45"))
    week = d.schedule_lessons(db_, NEXT_MON, NEXT_MON + timedelta(days=6), [])
    load = d.weekly_load(week, lesson_as_hour=True)
    assert load[2] == {"hours": 4.0, "schools": {1: 2.0, 2: 1.0, 3: 1.0}}
    assert load[3] == {"hours": 1.0, "schools": {1: 1.0}}
    assert 1 not in load, "администратор уроков не ведёт"
    assert d.weekly_load(week, lesson_as_hour=False)[2]["hours"] == 2.75, "без «урок = час» — по длительности"


# ── Фото кабинета ─────────────────────────────────────────────────────────────

def test_closing_due_before_end_of_last_lesson():
    """За 5 минут до конца последнего урока дня в школе — фото кабинета; срок — 60 минут после конца.
    Перерыв между уроками — не конец дня: будущие уроки в счёт (ошибка 01.12.2026 — «уроки закончились»
    в 11:11 при уроках до 15:40). Без отметки (учителя не было) не просим; две школы — два запроса;
    отменённый урок не в счёт."""
    day = [lesson(1, MON, "09:00", "09:45", checkin_id=7, status=d.CHECKED_IN),
           lesson(2, MON, "11:00", "11:45", checkin_id=7, status=d.CHECKED_IN),
           lesson(3, MON, "12:30", "13:15", school_id=2, checkin_id=8, status=d.LATE),
           lesson(4, MON, "13:30", "14:15", school_id=2, status=d.CANCELLED)]
    due = lambda hhmm: [l["id"] for l in d.closing_due(day, at(MON, hhmm), 5, 60, 30, whole_day=True)]
    assert due("09:46") == [], "перерыв: последний урок в A ещё впереди"
    assert due("11:39") == [] and due("11:40") == [2], "за 5 минут до конца последнего урока в A"
    assert due("12:45") == [], "срок вышел"
    assert due("13:10") == [3], "в B последний — 12:30 (13:30 отменён)"
    assert due("11:45") == [2] and [l["id"] for l in d.closing_due(day, at(MON, "11:45"), 0, 60, 30, True)] == [2], \
        "0 — ровно в конце урока"
    absent = [lesson(1, MON, "09:00", "09:45", status=d.NO_CHECKIN)]
    assert d.closing_due(absent, at(MON, "09:41"), 5, 60, 30, True) == [], "учитель не отмечался — не просим"
    assert d.closing_misplaced(day[0], day[:2]) and not d.closing_misplaced(day[1], day[:2])


def test_closing_for_photo_states():
    day = [lesson(1, MON, "09:00", "09:45", checkin_id=7, status=d.CHECKED_IN),
           lesson(2, MON, "11:00", "11:45", checkin_id=7, status=d.CHECKED_IN)]
    state = lambda hhmm: d.closing_for_photo(day, at(MON, hhmm), 5, 60, 30, whole_day=True)
    assert state("11:40") == ("due", day[1]) and state("11:45") == ("due", day[1]), "с 5 минут до конца — принимаем"
    assert state("10:00") == ("early", day[1]) and state("11:39") == ("early", day[1]), "уроки ещё идут"
    assert state("13:00") == ("none", None)
    assert state("07:00") == ("none", None)


# ── Проверка сообщений ────────────────────────────────────────────────────────

def test_location_problems():
    assert d.location_problem(False, False, None) is None
    assert d.location_problem(True, False, None) == "forwarded"
    assert d.location_problem(False, True, None) == "venue"
    assert d.location_problem(False, False, 900) == "live"


def test_video_problems():
    pending = {"created_at": clock.iso(at(MON, "08:55"))}
    ok = at(MON, "08:57")
    assert d.video_problem("video_note", False, ok, pending, 120, False) is None
    assert d.video_problem("video_note", False, ok, None, 120, False) == "no_pending"
    assert d.video_problem("video", False, ok, pending, 120, False) == "not_video_note"
    assert d.video_problem("video_note", True, ok, pending, 120, False) == "forwarded"
    assert d.video_problem("video_note", False, ok, pending, 120, True) == "duplicate"
    assert d.video_problem("video_note", False, at(MON, "08:58"), pending, 120, False) == "late", "через 3 минуты"


# ── Часы и деньги ─────────────────────────────────────────────────────────────

def test_counted_minutes_and_hours():
    assert d.counted_minutes(lesson(1, MON, "09:00", "09:45", status="checked_in")) == 45
    assert d.hours(45) == 0.75
    fifty = lesson(1, MON, "09:00", "09:50", status="late")
    assert d.counted_minutes(fifty) == 50 and d.hours(50) == 0.83, "опоздание часы не уменьшает"
    assert d.counted_minutes(lesson(1, MON, "09:00", "09:45", status="approved")) == 45
    for status in ("planned", "no_checkin", "needs_review", "rejected", "cancelled"):
        assert d.counted_minutes(lesson(1, MON, "09:00", "09:45", status=status)) == 0, status
    override = lesson(1, MON, "09:00", "09:45", status="rejected", hours_override=1.5)
    assert d.counted_minutes(override) == 90, "ручная правка главнее статуса"
    # Правило «урок = час»: засчитанный урок — 60 минут; незасчитанный — 0; правка — как задана
    assert d.counted_minutes(fifty, lesson_as_hour=True) == 60
    assert d.counted_minutes(lesson(1, MON, "09:00", "09:30", status="approved"), lesson_as_hour=True) == 60
    assert d.counted_minutes(lesson(1, MON, "09:00", "09:45", status="rejected"), lesson_as_hour=True) == 0
    assert d.counted_minutes(override, lesson_as_hour=True) == 90


def test_money():
    assert d.money(50, 90000) == 75000
    assert d.money(45, None) is None
    assert d.money(1, 100) == 2, "1,67 сума — округление до целых"
    assert d.money(0, 90000) == 0


# ── Отчёт ─────────────────────────────────────────────────────────────────────

def test_monthly_report_by_teacher_and_school():
    users = database()["users"]
    lessons = [
        lesson(1, MON, "09:00", "09:45", status="checked_in", late_minutes=2),
        lesson(2, MON, "10:00", "10:50", status="late", late_minutes=12),
        lesson(3, TUE, "09:00", "09:45", status="approved", late_minutes=30),
        lesson(4, TUE, "10:00", "10:45", status="rejected"),
        lesson(5, date(2026, 11, 25), "09:00", "09:45", status="no_checkin"),
        lesson(6, date(2026, 11, 26), "09:00", "09:45", status="cancelled"),
        lesson(7, date(2026, 11, 27), "09:00", "09:45"),
        lesson(8, MON, "12:00", "12:45", school_id=2, user_id=3, teacher_name="Юсупов Б.", status="checked_in"),
        lesson(9, date(2026, 12, 1), "09:00", "09:45", status="checked_in"),    # уже декабрь
    ]
    now = at(date(2026, 11, 26), "12:00")
    rep = d.report(lessons, users, date(2026, 11, 1), date(2026, 11, 30), now, 5)
    karimova, yusupov = rep["teachers"]
    assert karimova["name"] == "Каримова Д." and yusupov["name"] == "Юсупов Б."
    assert {k: karimova[k] for k in ("planned", "confirmed", "late", "late_minutes", "rejected",
                                     "pending", "ahead", "cancelled")} == \
        {"planned": 6, "confirmed": 3, "late": 2, "late_minutes": 42, "rejected": 1,
         "pending": 1, "ahead": 1, "cancelled": 1}
    assert karimova["minutes"] == 45 + 50 + 45 and karimova["hours"] == 2.33
    assert karimova["amount"] == 210000, "140 минут × 90 000 в час"
    assert yusupov["amount"] is None and yusupov["hours"] == 0.75, "без ставки — только часы"

    school_1, school_2 = rep["schools"]
    assert (school_1["name"], school_1["lessons"], school_1["minutes"]) == ("Школа №1", 3, 140)
    assert school_2["teachers"] == [{"user_id": 3, "name": "Юсупов Б.", "minutes": 45, "hours": 0.75}]
    assert rep["totals"]["minutes"] == 185 and rep["totals"]["amount"] == 210000
    assert rep["totals"]["lessons"] == 7


def test_planned_lesson_already_started_counts_as_pending():
    rep = d.report([lesson(1, MON, "09:00", "09:45")], [], MON, MON, at(MON, "09:05"), 5)
    assert rep["teachers"][0]["pending"] == 1 and rep["teachers"][0]["ahead"] == 0


# ── Журнал звёзд ──────────────────────────────────────────────────────────────

def test_star_days_only_lessons_with_awards():
    db = database()
    db["lessons"] = [{"class_id": 1, "date": "2026-11-23", "awards": {"101": 3}},
                     {"class_id": 2, "date": "2026-11-23", "awards": {}},
                     {"class_id": 1, "date": "2026-11-24T10:00", "awards": {"102": 1}}]
    assert d.star_days(db) == {(1, "2026-11-23"), (1, "2026-11-24")}

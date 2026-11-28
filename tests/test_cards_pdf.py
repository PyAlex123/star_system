"""Все карточки учеников школы одним архивом: по PDF на класс (backend/cards_pdf.py, /api/schools/{id}/cards.zip)."""
import io
import re
import zipfile
from urllib.parse import unquote

from backend import cards_pdf, db
from backend.main import app
from conftest import TestClient, panel_client, TEACHER_LOGIN, TEACHER_PASSWORD


def director(teacher, school_id=1, login="direktor"):
    teacher.post("/api/users", json={"login": login, "name": "Директор", "password": "Direktor-2026",
                                     "posts": {str(school_id): ["director"]}})
    return panel_client(login, "Direktor-2026")


def pages(pdf: bytes) -> int:
    return len(re.findall(rb"/Type\s*/Page[^s]", pdf))


def unzip(response):
    archive = zipfile.ZipFile(io.BytesIO(response.content))
    return {name: archive.read(name) for name in archive.namelist()}


def test_superadmin_gets_pdf_per_class(teacher):
    r = teacher.get("/api/schools/1/cards.zip")
    assert r.status_code == 200 and r.headers["content-type"] == "application/zip"
    assert r.headers["cache-control"] == "no-store", "в архиве пароли"
    assert "Наша школа" in unquote(r.headers["content-disposition"])
    files = unzip(r)
    assert sorted(files) == ["5-А.pdf", "5-Б.pdf", "6-А.pdf"]
    assert all(data.startswith(b"%PDF") for data in files.values())
    assert pages(files["5-А.pdf"]) == 1


def test_pages_by_eight_and_empty_class_skipped(teacher):
    for i in range(7):
        teacher.post("/api/students", json={"class_id": 1, "name": f"Новиков Ученик{i}"})
    teacher.post("/api/classes", json={"school_id": 1, "name": "7-В"})          # без учеников
    files = unzip(teacher.get("/api/schools/1/cards.zip"))
    assert pages(files["5-А.pdf"]) == 2, "9 учеников — два листа по 8"
    assert "7-В.pdf" not in files


def test_director_of_school_may(teacher):
    files = unzip(director(teacher).get("/api/schools/1/cards.zip"))
    assert len(files) == 3


def test_who_may_not(teacher, client):
    plain = panel_client(TEACHER_LOGIN, TEACHER_PASSWORD)
    r = plain.get("/api/schools/1/cards.zip")
    assert r.status_code == 403 and "руководство школы" in r.json()["detail"]
    other = teacher.post("/api/schools", json={"name": "Другая"}).json()["school"]["id"]
    assert director(teacher, other, "direktor2").get("/api/schools/1/cards.zip").status_code == 404
    assert client.get("/api/schools/1/cards.zip").status_code == 401
    assert teacher.get("/api/schools/999/cards.zip").status_code == 404


def test_school_without_rewards_or_students(teacher):
    other = teacher.post("/api/schools", json={"name": "Пустая"}).json()["school"]["id"]
    teacher.post("/api/classes", json={"school_id": other, "name": "1-А"})
    r = teacher.get(f"/api/schools/{other}/cards.zip")
    assert r.status_code == 400 and "нет учеников" in r.json()["detail"]
    teacher.put("/api/schools/1/rewards", json={"rewards": False})
    assert teacher.get("/api/schools/1/cards.zip").status_code == 400


def test_card_text_and_password_rule():
    known = cards_pdf.card_lines({"name": "Иванов Артём", "token": "K7MPQ2XZ", "password_shown": "kvant3432",
                                  "school": "Genesis", "class": "5-А"})
    assert known["code"] == "K7MP Q2XZ" and known["password"] == "kvant3432" and known["school"] == "GENESIS"
    changed = cards_pdf.card_lines({"name": "Иванов Артём", "token": "K7MPQ2XZ", "password_shown": None})
    assert changed["password"] == "свой пароль" and not changed["password_known"], \
        "пароль, который ребёнок сменил сам, не печатается"


def test_long_name_and_both_variants_draw():
    base = {"school": "Школа № 2 · кружок робототехники", "class": "10-Б", "site": "stars.example.uz/enter",
            "token": "ABCD2345", "login": "abdurakhmonova-ibragimova.madina", "password_shown": None}
    cards = [dict(base, name="Абдурахмонова-Ибрагимова Мадина Шавкатовна", qr="https://t.me/bot?start=ABCD2345"),
             dict(base, name="Ли Ян", bot=False, qr="https://stars.example.uz/enter?login=li.yan")]
    page = cards_pdf.sheet(cards)
    assert page.size == (2480, 3508) and page.mode == "L"
    assert cards_pdf.text_width(cards[0]["name"], cards_pdf.pt(13), 700) > cards_pdf.mm(80), "длинное имя — меньше кеглем"
    pdf = cards_pdf.class_pdf(cards * 5)
    assert pdf.startswith(b"%PDF") and pages(pdf) == 2


def test_qr_is_at_least_30mm():
    qr = cards_pdf.qr_image("https://t.me/faraday_system_bot?start=K7MPQ2XZ", cards_pdf.mm(32))
    assert cards_pdf.mm(30) <= qr.width <= cards_pdf.mm(32)


def test_mixed_script_text_uses_both_fonts():
    runs = cards_pdf._runs("логин ivanov.artem", cards_pdf.UI, 40, 400)
    assert [part for part, _ in runs] == ["логин", " ivanov.artem"]


def test_safe_names_in_archive():
    data = cards_pdf.school_zip([("5/А", [{"name": "А", "token": "AAAA2222", "qr": "x"}]),
                                 ("5:А", [{"name": "Б", "token": "BBBB2222", "qr": "y"}]), ("6-А", [])])
    names = zipfile.ZipFile(io.BytesIO(data)).namelist()
    assert names == ["5_А.pdf", "5_А (2).pdf"]

"""Модели запросов и ответов.

Ограничения длины здесь не для красоты: без них в базу можно записать
мегабайтное имя, и оно разъедется по рейтингу, карточкам и выгрузке.
"""
from datetime import date
from typing import Annotated, Any, Dict, List, Literal, Optional

from pydantic import AfterValidator, BaseModel, Field, field_validator

MAX_NAME = 120          # ФИО, название школы, класса, приза
MAX_TEXT = 300          # описание приза, причина списания
MAX_IMPORT_ROWS = 500   # строк за один импорт из Excel

Name = Annotated[str, Field(max_length=MAX_NAME)]
Text = Annotated[str, Field(max_length=MAX_TEXT)]
Secret = Annotated[str, Field(max_length=128)]


def _iso_date(value: str) -> str:
    try:
        return date.fromisoformat(value.strip()).isoformat()
    except (ValueError, AttributeError):
        raise ValueError("Дата должна быть в формате ГГГГ-ММ-ДД")


IsoDate = Annotated[str, Field(max_length=10), AfterValidator(_iso_date)]


SchoolKind = Annotated[str, Field(pattern="^(school|kindergarten)$")]


class SchoolCreate(BaseModel):
    name: Name
    kind: SchoolKind = "school"


class SchoolUpdate(BaseModel):
    """Название и вид (школа или детский сад). Пустое поле — не менять."""
    name: Optional[Name] = None
    kind: Optional[SchoolKind] = None


Theme = Annotated[str, Field(pattern="^(notebook|quest|sky|clear|sticker)$")]


class SchoolTheme(BaseModel):
    """Тема оформления школы — одна из пяти из docs/design."""
    theme: Theme


class SchoolRewards(BaseModel):
    """Система наград в школе: участвует ли школа и покупают ли ученики призы сами.
    Пустое поле — не менять."""
    rewards: Optional[bool] = None
    self_buy: Optional[bool] = None


class ClassCreate(BaseModel):
    school_id: int
    name: Name


class ClassBulkCreate(BaseModel):
    """Несколько классов сразу — из сетки 1–11 × А–Д."""
    school_id: int
    names: List[Name] = Field(max_length=100)


Phone = Annotated[str, Field(max_length=30)]


class ClassUpdate(BaseModel):
    """Название, школа и (схема 14) кабинет и классный руководитель — учитель школы для связи."""
    name: Optional[Name] = None
    school_id: Optional[int] = None
    room: Optional[Annotated[str, Field(max_length=20)]] = None
    head_name: Optional[Annotated[str, Field(max_length=80)]] = None
    head_phone: Optional[Phone] = None
    kindergarten: Optional[bool] = None             # группа детского сада (нулевка) в обычной школе


class StudentCreate(BaseModel):
    class_id: int
    name: Name
    # Не используется: новый ученик начинает с 0 ★ (routers/students.py). Поле принимается,
    # чтобы открытая до обновления панель не получала ошибку.
    total_stars: int = Field(default=0, ge=0, le=100_000)


class BulkImportItem(BaseModel):
    """Строка из Excel. Класс приходит названием — его создаём в указанной школе."""
    school_id: int
    class_name: Name
    name: Name
    total_stars: int = Field(default=0, ge=0, le=100_000)     # не переносится — см. StudentCreate


class TelegramLogin(BaseModel):
    enabled: bool


class LessonAward(BaseModel):
    student_id: int
    stars: int


# Посещаемость (схема 14): по умолчанию ученик был; отмечаются только отклонения
AttendanceStatus = Annotated[str, Field(pattern="^(absent|late|excused)$")]


class AttendanceMark(BaseModel):
    """absent — не был (Н), late — опоздал (О), excused — уважительная причина (У)."""
    student_id: int
    status: AttendanceStatus


# Оценки (решение владельца 15.12.2026): пятибалльная шкала 1–5, отдельно от звёзд; видят только сотрудники
Grade = Annotated[int, Field(ge=1, le=5)]


class GradeMark(BaseModel):
    student_id: int
    grade: Grade


class LessonComplete(BaseModel):
    """Звёзды и посещаемость за урок. class_ids — общий урок объединённых классов: один банк
    на всех, а запись урока — у каждого класса своя. Без class_ids урок одного класса class_id.
    Урок без звёзд — тоже урок: запись создаётся, по ней живут «проведён» и посещаемость."""
    class_id: int
    class_ids: Optional[List[int]] = Field(default=None, max_length=12)
    date: str
    awards: List[LessonAward] = Field(default_factory=list, max_length=200)
    attendance: List[AttendanceMark] = Field(default_factory=list, max_length=200)
    grades: List[GradeMark] = Field(default_factory=list, max_length=200)

    @field_validator("date")
    @classmethod
    def real_date(cls, value: str) -> str:
        """Дата урока — настоящая дата в виде ГГГГ-ММ-ДД, как её отдаёт поле <input type=date>."""
        try:
            return date.fromisoformat(value.strip()).isoformat()
        except (ValueError, AttributeError):
            raise ValueError("Дата урока должна быть в формате ГГГГ-ММ-ДД")


class DeductRequest(BaseModel):
    student_id: int
    amount: int
    reason: Text = ""
    prize_id: Optional[int] = None      # выдан приз с витрины — для «Мои призы» у ребёнка


class AttendanceUpdate(BaseModel):
    """Правка отметки после урока. status = null — ученик был."""
    student_id: int
    status: Optional[AttendanceStatus] = None


class GradeUpdate(BaseModel):
    """Правка оценки после урока. grade = null — оценки нет."""
    student_id: int
    grade: Optional[Grade] = None


class LessonUndo(BaseModel):
    """Отменить или вернуть начисление: одному ученику или всему уроку (student_id пуст)."""
    student_id: Optional[int] = None


class PrizeCreate(BaseModel):
    """school_id — приз от администрации школы (виден только её детям). Пусто — общий."""
    name: Name
    cost: int = Field(ge=1, le=100_000)
    school_id: Optional[int] = None
    desc: Text = ""
    category: Annotated[str, Field(pattern="^(small|medium|large)$")] = "small"
    active: bool = True


class PrizeUpdate(BaseModel):
    """school_id меняет только администратор системы: число — приз этой школы, null — общий.
    Не передан — не менять."""
    name: Optional[Name] = None
    school_id: Optional[int] = None
    cost: Optional[int] = Field(default=None, ge=1, le=100_000)
    desc: Optional[Text] = None
    category: Optional[Annotated[str, Field(pattern="^(small|medium|large)$")]] = None
    active: Optional[bool] = None


Login = Annotated[str, Field(max_length=64)]


class TeacherLogin(BaseModel):
    """Вход в панель: суперадмин или учитель."""
    login: Login
    password: Secret


StaffRole = Annotated[str, Field(pattern="^(teacher|school_admin)$")]
# Должность в школе: директор, завуч начальной / средней школы, учитель
Post = Annotated[str, Field(pattern="^(director|head_primary|head_secondary|teacher)$")]
PostList = Annotated[List[Post], Field(max_length=4)]


class UserCreate(BaseModel):
    """Новый сотрудник. Должности — posts {школа: [должности]}; без них — по-старому:
    role и school_ids. Пароль пустой — система придумает сама."""
    login: Login
    name: Name
    school_ids: List[int] = Field(default_factory=list, max_length=200)
    password: Optional[Secret] = None
    role: StaffRole = "teacher"
    posts: Optional[Dict[int, PostList]] = Field(default=None, max_length=200)
    phone: Optional[Phone] = None
    # Администратор: права как у суперадмина, все школы, без должностей. Заводит только суперадмин
    admin: bool = False


class UserUpdate(BaseModel):
    name: Optional[Name] = None
    school_ids: Optional[List[int]] = Field(default=None, max_length=200)
    role: Optional[StaffRole] = None
    posts: Optional[Dict[int, PostList]] = Field(default=None, max_length=200)
    # Отметки преподавателей. hourly_rate: null — снять ставку (отчёт только в часах)
    hourly_rate: Optional[int] = Field(default=None, ge=0, le=10_000_000)
    checkin_tracked: Optional[bool] = None     # отмечается в боте
    phone: Optional[Phone] = None
    note: Optional[Annotated[str, Field(max_length=2000)]] = None   # заметка администратора


class StaffProfile(BaseModel):
    """Сотрудник правит свои данные сам (пока — телефон)."""
    phone: Phone = ""


class StaffPosts(BaseModel):
    """Должности сотрудника в одной школе. Пустой список — убрать из школы."""
    posts: PostList = Field(default_factory=list)


Clock = Annotated[str, Field(pattern=r"^([01]\d|2[0-3]):[0-5]\d$")]


LessonTag = Optional[Literal["t1", "t2", "t3"]]     # метка урока: «Инф гос», «Инф кружок», «Робототехника»


class LessonTagName(BaseModel):
    id: Literal["t1", "t2", "t3"]
    name: Annotated[str, Field(min_length=1, max_length=30)]
    short: Annotated[str, Field(min_length=1, max_length=8)]


class LessonTags(BaseModel):
    """Названия трёх меток уроков (меняет администратор)."""
    tags: List[LessonTagName] = Field(min_length=3, max_length=3)


class ScheduleCreate(BaseModel):
    """Занятие класса — сразу на несколько дней недели (1 — понедельник … 7 — воскресенье)."""
    class_id: int
    weekdays: List[Annotated[int, Field(ge=1, le=7)]] = Field(min_length=1, max_length=7)
    start: Clock
    end: Clock
    room: Annotated[str, Field(max_length=40)] = ""
    # Учителя: user_ids — все, кто ведёт (по занятию на каждого); user_id — один (старые клиенты).
    # Ни того, ни другого — все учителя школы
    user_ids: Optional[List[int]] = Field(default=None, max_length=10)
    user_id: Optional[int] = None
    tag: LessonTag = None                      # не передано — самая частая метка класса
    valid_from: Optional[IsoDate] = None       # пусто — с сегодняшнего дня
    valid_to: Optional[IsoDate] = None         # пусто — без конца


class ScheduleUpdate(BaseModel):
    weekday: Optional[Annotated[int, Field(ge=1, le=7)]] = None
    start: Optional[Clock] = None
    end: Optional[Clock] = None
    room: Optional[Annotated[str, Field(max_length=40)]] = None
    user_id: Optional[int] = None
    # Учителя урока целиком (урок вдвоём — занятие на каждого): лишние уходят, новые добавляются
    user_ids: Optional[List[int]] = Field(default=None, max_length=10)
    tag: LessonTag = None                      # метка урока; не передано — без изменений
    valid_from: Optional[IsoDate] = None
    valid_to: Optional[IsoDate] = None


# ── Отметки преподавателей ───────────────────────────────────────────────────

Reason = Annotated[str, Field(max_length=MAX_TEXT)]


class CheckinDecision(BaseModel):
    """Решение администратора по урокам — одному или пачкой, с причиной."""
    lesson_ids: List[int] = Field(min_length=1, max_length=200)
    action: Annotated[str, Field(pattern="^(approve|reject|cancel|reopen)$")]
    reason: Reason = ""


class CheckinHours(BaseModel):
    """Ручные часы урока. hours = null — вернуть часы по расписанию."""
    hours: Optional[float] = Field(default=None, ge=0, le=12)
    reason: Reason = ""


class TimesheetVoid(BaseModel):
    """Урок в табеле: из «Отметок» — lesson_id; по расписанию — его занятия entry_ids и дата."""
    lesson_id: Optional[int] = None
    entry_ids: Optional[List[int]] = Field(default=None, max_length=30)
    date: Optional[IsoDate] = None
    reason: Reason = ""


class TimesheetTransfer(TimesheetVoid):
    """Передать урок другому учителю (user_id) — замена задним числом."""
    user_id: int


class CheckinLesson(BaseModel):
    """Разовый урок вне расписания."""
    user_id: int
    class_id: int
    date: IsoDate
    start: Clock
    end: Clock
    room: Annotated[str, Field(max_length=40)] = ""
    reason: Reason = ""


class CheckinException(BaseModel):
    """Праздник, отмена или замена на дату или диапазон дат."""
    kind: Annotated[str, Field(pattern="^(holiday|cancel|substitute)$")]
    date_from: IsoDate
    date_to: Optional[IsoDate] = None
    school_id: Optional[int] = None
    entry_id: Optional[int] = None
    user_id: Optional[int] = None
    substitute_user_id: Optional[int] = None
    # Каникулы для кого: "" — все, school — школьные классы, kindergarten — детские сады и группы
    scope: Annotated[str, Field(pattern="^(|school|kindergarten)$")] = ""
    reason: Reason = ""


class CheckinSettings(BaseModel):
    values: Dict[str, Any] = Field(max_length=20)


class SchoolLocation(BaseModel):
    """Где школа: точка на карте и радиус, в котором отметка считается «на месте»."""
    address: Annotated[str, Field(max_length=255)] = ""
    lat: Optional[float] = Field(default=None, ge=-90, le=90)
    lon: Optional[float] = Field(default=None, ge=-180, le=180)
    radius_m: int = Field(default=150, ge=30, le=2000)


class Bell(BaseModel):
    start: Clock
    end: Clock


class BellSet(BaseModel):
    """Второе время уроков: название («Детский сад») и звонки."""
    name: Annotated[str, Field(min_length=1, max_length=40)]
    bells: List[Bell] = Field(min_length=1, max_length=12)


class SchoolBells(BaseModel):
    """Время уроков школы (номер урока — место в списке) и учебные дни: 5 — Пн–Пт, 6 — Пн–Сб.
    bells2 — второе время уроков (null — убрать); не передано — остаётся как было."""
    bells: List[Bell] = Field(min_length=1, max_length=12)
    days: Annotated[int, Field(ge=5, le=6)] = 5
    bells2: Optional[BellSet] = None


def _lesson_number(value: int) -> int:
    """Номер урока в таблице: 1–12 — основное время, 101–112 — второе."""
    if not (1 <= value <= 12 or 101 <= value <= 112):
        raise ValueError("Номер урока: 1–12 или 101–112")
    return value


class ScheduleCell(BaseModel):
    """Ячейка таблицы расписания: день недели + номер урока.

    В ячейке один урок; в нём один класс или несколько (объединённые классы) и один учитель
    или несколько (ведут вместе) — по занятию на каждую пару «класс × учитель».
    class_ids — классы урока целиком (пустой список — убрать урок);
    class_id — один класс вместо прежних (null — убрать). Если пришли оба, главный class_ids.
    user_ids — учителя урока целиком (пустой список — без учителя); user_id — один учитель.
    Ни того, ни другого — учителя ячейки, у пустой ячейки — все учителя школы."""
    school_id: int
    weekday: Annotated[int, Field(ge=1, le=7)]
    lesson: Annotated[int, AfterValidator(_lesson_number)]
    class_id: Optional[int] = None
    class_ids: Optional[List[int]] = Field(default=None, max_length=30)
    user_ids: Optional[List[int]] = Field(default=None, max_length=10)
    user_id: Optional[int] = None
    # Метка урока: передана — у всего урока; не передана — у занятой клетки прежняя, у новой —
    # самая частая метка класса
    tag: LessonTag = None
    date: Optional[IsoDate] = None     # день недели, открытой в таблице; пусто — сегодня


class StudentLogin(BaseModel):
    """Вход через сайт — для детей без Telegram."""
    login: Annotated[str, Field(max_length=64)]
    password: Secret


class PasswordChange(BaseModel):
    """Ребёнок меняет себе пароль: старый нужен, чтобы чужой не поменял."""
    current: Secret
    new: Secret


class PasswordReset(BaseModel):
    """Учитель выдаёт новый пароль. Пусто — система придумает сама."""
    password: Optional[Secret] = None


class StudentUpdate(BaseModel):
    name: Optional[Name] = None
    login: Optional[Annotated[str, Field(max_length=64)]] = None
    rating_hidden: Optional[bool] = None    # «скрыт из рейтинга»: звёзды копятся, в топе не виден


class TwaAuth(BaseModel):
    init_data: Annotated[str, Field(max_length=8192)]


class AvatarChoice(BaseModel):
    """Либо пресет из набора, либо фото профиля Telegram.

    telegram_photo_url принимается ради старых версий кабинета, но не используется:
    адрес фото берётся только из подписанных Telegram данных, сохранённых при входе.
    """
    preset: Optional[Annotated[str, Field(max_length=40)]] = None
    use_telegram_photo: bool = False
    telegram_photo_url: Optional[Annotated[str, Field(max_length=500)]] = None


# ── Мониторинг ───────────────────────────────────────────────────────────────

MonitorText = Annotated[str, Field(max_length=120)]


class MonitorRunCreate(BaseModel):
    """Запуск опроса: готовый набор (set_key) или своя форма (form_id).
    class_ids пуст — все классы школы; minutes None — до ручного закрытия."""
    school_id: int
    set_key: Optional[Annotated[str, Field(max_length=20)]] = None
    form_id: Optional[int] = None
    class_ids: List[int] = Field(default_factory=list, max_length=60)
    topic: MonitorText = ""
    goals: List[MonitorText] = Field(default_factory=list, max_length=5)
    minutes: Optional[int] = Field(default=None, ge=1, le=90)
    use_code: bool = False
    stars: int = Field(default=0, ge=0, le=10)     # звёзды за опрос вошедшим из кабинета; 0 — без звёзд


class MonitorFormCreate(BaseModel):
    """Новая форма: пустая, копия готового набора (from_set) или своей формы (from_form)."""
    school_id: int
    title: Optional[MonitorText] = None
    from_set: Optional[Annotated[str, Field(max_length=20)]] = None
    from_form: Optional[int] = None


class MonitorFormSave(BaseModel):
    """Форма из конструктора. Подробная проверка — monitoring.logic.clean_form."""
    title: Annotated[str, Field(max_length=200)] = ""
    kind: Annotated[str, Field(max_length=10)] = "survey"
    settings: dict = Field(default_factory=dict)
    questions: List[dict] = Field(default_factory=list, max_length=40)


class MonitorExtend(BaseModel):
    minutes: int = Field(default=5, ge=1, le=30)


class MonitorJoin(BaseModel):
    last_name: Annotated[str, Field(max_length=60)]
    first_name: Annotated[str, Field(max_length=60)]
    class_id: int
    code: Optional[Annotated[str, Field(max_length=8)]] = None


class MonitorAnswer(BaseModel):
    token: Annotated[str, Field(max_length=64)]
    question_id: Annotated[str, Field(max_length=20)]
    value: dict


class PollJoin(BaseModel):
    """Ученик открывает опрос из своего кабинета. code — код урока, если учитель его включил."""
    code: Optional[Annotated[str, Field(max_length=8)]] = None


class OrderCreate(BaseModel):
    """Ученик покупает приз в кабинете."""
    prize_id: int


class OrderCancel(BaseModel):
    """Учитель отменяет покупку — звёзды вернутся ученику. Причину ученик увидит."""
    reason: Optional[Annotated[str, Field(max_length=200)]] = None


class MonitorToken(BaseModel):
    token: Annotated[str, Field(max_length=64)]


# ── Задачи и просьбы (MDs/08-teacher-desk.md, этап 4) ────────────────────────

DeskTitle = Annotated[str, Field(max_length=140)]
DeskBody = Annotated[str, Field(max_length=2000)]
DeskDue = Annotated[str, Field(max_length=16)]     # «ГГГГ-ММ-ДДTЧЧ:ММ» по часам школ; пусто — без срока


class DeskTaskCreate(BaseModel):
    """Задача от руководства центра: каждому исполнителю — своя."""
    title: DeskTitle
    body: DeskBody = ""
    assignee_ids: List[int] = Field(min_length=1, max_length=50)
    school_id: Optional[int] = None
    class_id: Optional[int] = None
    student_id: Optional[int] = None
    due: Optional[DeskDue] = None


class DeskRequestCreate(BaseModel):
    """Просьба учителя руководству центра."""
    title: DeskTitle
    body: DeskBody = ""
    school_id: Optional[int] = None
    class_id: Optional[int] = None
    student_id: Optional[int] = None


class DeskTaskUpdate(BaseModel):
    """Правка руководством: у задачи — текст, исполнитель, ссылки, срок; у просьбы — состояние и ответ."""
    title: Optional[DeskTitle] = None
    body: Optional[DeskBody] = None
    assignee_id: Optional[int] = None
    school_id: Optional[int] = None
    class_id: Optional[int] = None
    student_id: Optional[int] = None
    due: Optional[DeskDue] = None
    status: Optional[Annotated[str, Field(max_length=10)]] = None
    reply: Optional[Annotated[str, Field(max_length=1000)]] = None


class DeskDone(BaseModel):
    comment: Annotated[str, Field(max_length=1000)] = ""


class DeskComment(BaseModel):
    body: Annotated[str, Field(min_length=1, max_length=1000)]


# ── План занятий (этап 5): сколько уроков должно пройти у класса за период ──

PlanLessons = Annotated[int, Field(ge=1, le=400)]
PlanNote = Annotated[str, Field(max_length=80)]


class PlanCreate(BaseModel):
    """Один план на каждый класс; даты — ГГГГ-ММ-ДД, включительно."""
    class_ids: Annotated[List[int], Field(min_length=1, max_length=300)]
    date_from: IsoDate
    date_to: IsoDate
    lessons: PlanLessons
    note: PlanNote = ""


class PlanUpdate(BaseModel):
    date_from: Optional[IsoDate] = None
    date_to: Optional[IsoDate] = None
    lessons: Optional[PlanLessons] = None
    note: Optional[PlanNote] = None


# ── Чаты сотрудников (этап 6); текст сообщения приходит формой — проверка длины в маршруте ──

class ChatDirect(BaseModel):
    user_id: int


class ChatRead(BaseModel):
    last_id: Annotated[int, Field(ge=0)]

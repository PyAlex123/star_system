/* Шапка журнала: заголовок («Сегодня — среда, 25 ноября» или «← Все классы», класс и меню ⋯), дата урока, банк дня,
   меню Excel. Заменяет renderJournalHead, renderDate, renderBank, classInfoHtml из static/js/teacher.js
   (строки 376–409, 773–784, 930–971) и разметку static/teacher.html (строки 203–247). */
import { Fragment, type ChangeEvent } from "react";
import { BASE } from "../../../shared/api/base";
import { formatDay } from "../../../shared/lib/dates";
import { telHref } from "../../../shared/lib/phone";
import { plural } from "../../../shared/lib/words";
import { Icon } from "../../../shared/ui/Icon";
import { PhoneLink } from "../../../shared/ui/PhoneLink";
import { showInfo } from "../shell/dialogs";
import { toast } from "../../../shared/ui/Toast";
import { api, reloadState } from "../data/api";
import type { PanelState, SchoolClass } from "../data/types";
import { dotted, sortedClasses } from "../lib/time";
import { closeMenus, schoolOf, toggleMenu, useNav } from "../shell/nav";
import { allSchools, multiSchool, teachSchools } from "../shell/roles";
import { STAR_POINTS } from "./bits";
import { classGotOn, kids, lessonDateBounds, localToday, MAX_LESSON_BANK, MAX_STUDENT_STARS, starsNote, usedBank } from "./logic";
import {
  goJournalHome, journalClassIds, journalStudents, jointTitle, lessonDay, openClassMenu, openModal, setLessonDate, useJournal,
} from "./store";

/** «каб. 12 · кл. рук. Иванова А. П. · +998 …» — под названием класса. Части не рвутся посередине. */
function ClassInfo({ cls }: { cls: SchoolClass | undefined }) {
  if (!cls) return null;
  const parts = [
    cls.room ? `каб. ${cls.room}` : null,
    cls.head_name ? `кл. рук. ${cls.head_name}` : null,
    telHref(cls.head_phone) ? <PhoneLink phone={cls.head_phone} className="j-phone" /> : null,
  ].filter(Boolean);
  if (!parts.length) return null;
  return (
    <p className="j-class-info">
      {parts.map((part, i) => <Fragment key={i}>{i ? " · " : null}<span className="nw">{part}</span></Fragment>)}
    </p>
  );
}

function Title({ state }: { state: PanelState }) {
  const j = useJournal();
  const schoolId = useNav((s) => s.school);
  if (j.view !== "class") {
    const school = schoolOf(state, schoolId);
    const day = lessonDay();
    const isToday = day === localToday();
    const [y, m, d] = day.split("-").map(Number);
    const weekday = new Date(y, m - 1, d).toLocaleDateString("ru-RU", { weekday: "long" });
    const date = formatDay(day, { year: false });
    const all = allSchools(state, schoolId);
    const schools = all ? teachSchools(state, null) : [];
    const count = all ? schools.reduce((sum, x) => sum + sortedClasses(state.classes, x.id).length, 0)
      : sortedClasses(state.classes, schoolId).length;
    const where = all ? `Все школы · ${schools.length} ${plural(schools.length, "школа", "школы", "школ")}` : school ? school.name : "";
    const sub = where ? `${where} · ${count} ${plural(count, "класс", "класса", "классов")}` : "Школ пока нет";
    return (
      <div className="j-title" id="journalTitle">
        <div className="j-title-text">
          <h1 className="page-title">{isToday ? `Сегодня — ${weekday}, ${date}` : `${weekday.charAt(0).toUpperCase() + weekday.slice(1)}, ${date}`}</h1>
          <p className="page-sub">{isToday ? sub : `${sub} · `}{isToday ? null
            : <button className="btn btn-link btn-sm" onClick={() => setLessonDate(localToday())}>вернуться к сегодня</button>}</p>
        </div>
      </div>
    );
  }
  const cls = state.classes.find((c) => c.id === j.classId);
  const school = schoolOf(state, schoolId);
  const count = journalStudents(state, j).length;
  const name = j.joint ? jointTitle(state, j.joint) : cls?.name || "";
  return (
    <div className="j-title" id="journalTitle">
      <button className="btn btn-ghost btn-md j-back" onClick={goJournalHome} title="К плиткам уроков и классов (Esc)">
        <Icon name="arrow-left" className="ic ic-sm" /><span>Все классы</span></button>
      <div className="j-title-text">
        <h1 className="page-title j-class" title={name}>{j.joint ? <Icon name="users" /> : null}<span>{name}</span></h1>
        <p className="page-sub">{`${multiSchool(state) && school ? `${school.name} · ` : ""}${j.joint ? "Общий урок · " : ""}${count} ${kids(count)}`}</p>
        {j.joint ? null : <ClassInfo cls={cls} />}
      </div>
      {j.joint ? null : (
        <button className="icon-btn" id="classMenuBtn" onClick={(e) => { e.stopPropagation(); openClassMenu(e.currentTarget.getBoundingClientRect()); }}
                aria-label={`Действия с классом ${name}`} title="Действия с классом" aria-haspopup="menu">
          <Icon name="more" className="ic ic-sm" /></button>
      )}
    </div>
  );
}

function DateChip() {
  const day = useJournal((s) => s.day) || localToday();
  const [y, m, d] = day.split("-").map(Number);
  const [first, last] = lessonDateBounds();
  return (
    <label className="tool">
      <span className="chip-btn date-chip" title="Дата урока">
        <Icon name="calendar" className="ic ic-sm" decorative={false} />
        <span id="lessonDateText">{dotted(day)}</span><span className="chip-dim" id="lessonWeekday">{`· ${new Date(y, m - 1, d).toLocaleDateString("ru-RU", { weekday: "short" })}`}</span>
        <input type="date" id="lessonDate" value={day} min={first} max={last} onChange={(e) => setLessonDate(e.target.value)} aria-label="Дата урока" />
      </span>
    </label>
  );
}

function Bank({ state, hidden }: { state: PanelState; hidden: boolean }) {
  const j = useJournal();
  const day = lessonDay();
  const given = classGotOn(state.lessons, journalClassIds(j), day);
  const used = usedBank(j.draft, journalStudents(state, j));
  const left = Math.max(0, MAX_LESSON_BANK - given - used);
  const title = (given ? `Раньше за эту дату уже начислено ${given}. ` : "") + (j.joint
    ? `Общий банк урока ${jointTitle(state, j.joint)}: за одну дату все его классы вместе получают не больше ${MAX_LESSON_BANK} звёзд, ученик — не больше ${MAX_STUDENT_STARS}`
    : `За одну дату класс получает не больше ${MAX_LESSON_BANK} звёзд, ученик — не больше ${MAX_STUDENT_STARS}`);
  return (
    <div className="bank" id="bank" hidden={hidden} title={title}>
      <span className="caps">Банк дня</span>
      <span className="bank-num" id="bankNum">{`${given + used} / ${MAX_LESSON_BANK}`}</span>
      <span className="bank-dots" id="bankDots" aria-hidden="true">
        {Array.from({ length: MAX_LESSON_BANK }, (_, i) => (
          <svg key={i} viewBox="0 0 24 24"><polygon className={`bank-dot ${i < given ? "given" : i < given + used ? "on" : ""}`} points={STAR_POINTS} /></svg>
        ))}
      </span>
      <span className="bank-text" id="bankText">{left ? `осталось ${left}` : "банк исчерпан"}</span>
    </div>
  );
}

/* ── Excel ── */

/** Скачивание файла с сервера: cookie сессии уходит сама, как у обычной ссылки. */
function downloadFile(path: string) {
  closeMenus();
  const link = document.createElement("a");
  link.href = BASE + path;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  link.remove();
}

async function uploadExcel(event: ChangeEvent<HTMLInputElement>, state: PanelState) {
  const file = event.target.files?.[0];
  event.target.value = "";
  closeMenus();
  if (!file) return;
  const school = useNav.getState().school;
  if (!school) { toast("Выберите школу в шапке — ученики добавятся в неё", "error"); return; }
  if (!/\.xlsx$/i.test(file.name)) { toast("Нужен файл Excel .xlsx — скачайте шаблон и заполните его", "error"); return; }
  const form = new FormData();
  form.append("file", file);
  const className = encodeURIComponent(state.classes.find((c) => c.id === useJournal.getState().classId)?.name || "");
  try {
    const result = await api<{ added: number; skipped: string[]; stars_ignored?: number }>(
      `/api/excel/import?school_id=${school}&class_name=${className}`, { method: "POST", body: form });
    await reloadState();
    const added = `${plural(result.added, "Добавлен", "Добавлено", "Добавлено")} ${result.added} ${kids(result.added)}${starsNote(result.stars_ignored)}`;
    if (result.skipped.length) {
      showInfo("Список загружен не целиком", <>
        <p>{`${added}. Эти строки пропущены — исправьте их в файле и загрузите только их:`}</p>
        <ul>{result.skipped.map((s, i) => <li key={i}>{s}</li>)}</ul>
      </>);
    } else {
      toast(added, "success");
    }
  } catch (error) {
    toast((error as Error).message, "error");
  }
}

function ExcelMenu({ state }: { state: PanelState }) {
  const open = useNav((s) => s.openWrap === "excelMenu");
  const exportExcel = () => {
    const school = useNav.getState().school;
    // Во «Всех школах» — журнал всех школ, где я учитель (сервер без school_id так и делает)
    if (allSchools(state, school)) { downloadFile("/api/excel/export"); return; }
    if (!school) { toast("Сначала выберите школу", "error"); return; }
    downloadFile(`/api/excel/export?school_id=${school}`);
  };
  const openPaste = () => {
    closeMenus();
    if (!useNav.getState().school) {
      toast(multiSchool(state) ? "Выберите школу в шапке — ученики добавятся в неё" : "Сначала добавьте школу", "error");
      return;
    }
    openModal({ kind: "paste" });
  };
  return (
    <div className={`menu-wrap${open ? " open" : ""}`} id="excelMenu">
      <button className="btn btn-ghost btn-md" onClick={(e) => { e.stopPropagation(); toggleMenu("excelMenu"); }} aria-haspopup="menu" aria-expanded={open}>
        <Icon name="export" className="ic ic-sm" decorative={false} />Excel
        <Icon name="chevron-down" className="ic ic-sm" decorative={false} />
      </button>
      <div className="menu right wide" role="menu">
        <button role="menuitem" className="rich" onClick={() => downloadFile("/api/excel/template")}>
          <Icon name="export" className="ic ic-sm" decorative={false} />
          <span><b>Скачать шаблон</b><small>пустая таблица для списка учеников</small></span>
        </button>
        <label role="menuitem" className="rich">
          <Icon name="import" className="ic ic-sm" decorative={false} />
          <span><b>Загрузить заполненный</b><small>ученики добавятся в выбранную школу</small></span>
          <input type="file" id="excelFile" hidden accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                 onChange={(e) => void uploadExcel(e, state)} />
        </label>
        <button role="menuitem" className="rich" onClick={openPaste}>
          <Icon name="clipboard" className="ic ic-sm" decorative={false} />
          <span><b>Вставить строки</b><small>скопировать из открытой таблицы</small></span>
        </button>
        <div className="menu-sep rewards-only" />
        <button role="menuitem" className="rich rewards-only" onClick={exportExcel}>
          <Icon name="export" className="ic ic-sm" decorative={false} />
          <span><b>Выгрузить журнал</b><small>звёзды, логины и коды карточек</small></span>
        </button>
      </div>
    </div>
  );
}

export function JournalHead({ state, rewards }: { state: PanelState; rewards: boolean }) {
  const view = useJournal((s) => s.view);
  const inClass = view === "class";
  return (
    <div className={`j-head${inClass ? " in-class" : ""}`}>
      <Title state={state} />
      <DateChip />
      <Bank state={state} hidden={!inClass || !rewards} />
      <ExcelMenu state={state} />
    </div>
  );
}


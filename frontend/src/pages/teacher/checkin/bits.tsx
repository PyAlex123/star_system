/* Строки уроков «Отметок» и их части: метки, фото кабинета, кругляшок. Их берут «Сегодня», «Очередь», окно урока,
   а дальше страница сотрудника (person) и «Обзор». Заменяет lessonMeta, ckClosingTag, ckClosingPhotos, ckPhotoMissing,
   lessonRow, ckGroupRow, ckNoteVideo, ckPlayNote, ckVideoMissing из static/js/checkin-page.js (строки 185–308, 395–425). */
import { useRef, useState } from "react";
import { assetUrl } from "../../../shared/api/base";
import { formatDay } from "../../../shared/lib/dates";
import { fmt, plural } from "../../../shared/lib/words";
import { Icon } from "../../../shared/ui/Icon";
import { ckGroupState, ckHours, ckStateLabel, type CheckinClosing, type CheckinLesson } from "../lib/checkin";
import { openCheckinLesson } from "./store";

/** Фото кабинета после последнего урока блока: пришло, ждём, нет. */
export function ClosingTag({ closing }: { closing: CheckinClosing }) {
  if (closing.status === "received") {
    return <span className="tag tag-ok"><Icon name="camera" className="ic ic-xs" />
      {`фото кабинета${closing.received_at ? ` ${closing.received_at}` : ""}`}</span>;
  }
  return closing.status === "missed" ? <span className="tag tag-warn">нет фото кабинета</span>
    : <span className="tag">ждём фото кабинета</span>;
}

function ClosingPhoto({ id, index }: { id: number; index: number }) {
  const [missing, setMissing] = useState(false);
  const src = assetUrl(`/api/checkin/media/closing/${id}/${index}`);
  if (missing) return <span className="ck-cab-photo empty">Фото сейчас недоступно</span>;
  return (
    <a className="ck-cab-photo" href={src} target="_blank" rel="noopener">
      <img src={src} alt={`Фото кабинета ${index + 1}`} loading="lazy" onError={() => setMissing(true)} /></a>
  );
}

/** Фото кабинета миниатюрами — по нажатию открывается целиком. */
export function ClosingPhotos({ closing }: { closing: { id: number; photos?: number } }) {
  return <>{Array.from({ length: closing.photos || 0 }, (_, i) => <ClosingPhoto key={i} id={closing.id} index={i} />)}</>;
}

/** Кругляшок в круге, как в Telegram: играет по нажатию, грузится с сервера (его скачивает бот). */
export function NoteVideo({ checkinId, label }: { checkinId: number; label: string }) {
  const [playing, setPlaying] = useState(false);
  const [missing, setMissing] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  if (missing) return <div className="ck-note-box empty">Видео сейчас недоступно</div>;
  const toggle = () => {
    const el = video.current;
    if (!el) return;
    if (el.paused) {
      setPlaying(true);
      el.play().catch(() => {});
    } else {
      el.pause();
      setPlaying(false);
    }
  };
  return (
    <div className={`ck-note-box${playing ? " playing" : ""}`}>
      <video ref={video} src={assetUrl(`/api/checkin/media/checkin/${checkinId}`)} preload="none" playsInline
             onError={() => setMissing(true)} onEnded={() => setPlaying(false)} />
      <button type="button" className="ck-note-play" onClick={toggle} aria-label={label}><Icon name="play" /></button>
    </div>
  );
}

/** Метки урока. inGroup — урок в раскрытой строке учителя: отметка (расстояние, кругляшок) уже показана в ней один раз. */
export function LessonMeta({ lesson, inGroup = false }: { lesson: CheckinLesson; inGroup?: boolean }) {
  const checkin = lesson.checkin;
  return <>
    {lesson.late_minutes ? <span className="tag tag-star">{`опоздание ${lesson.late_minutes} мин`}</span> : null}
    {(lesson.flag_labels || []).map((flag, i) => <span key={i} className="tag">{flag}</span>)}
    {!inGroup && checkin && checkin.distance_m !== null && checkin.distance_m !== undefined
      ? <span className="tag">{`${fmt(checkin.distance_m)} м`}</span> : null}
    {!inGroup && checkin && !checkin.video && lesson.status !== "planned" ? <span className="tag">без кругляшка</span> : null}
    {lesson.stars_given ? <span className="tag tag-ok"><Icon name="star" className="ic ic-xs ic-star" />звёзды выставлены</span> : null}
    {lesson.one_off ? <span className="tag tag-accent">разовый</span> : null}
    {lesson.hours_override !== null && lesson.hours_override !== undefined
      ? <span className="tag">{`${ckHours(lesson.hours_override)} ч вручную`}</span> : null}
    {lesson.closing ? <ClosingTag closing={lesson.closing} /> : null}
  </>;
}

/** Строка урока. pick — строка очереди с галочкой; inGroup — в раскрытой строке учителя; person — на странице
 *  сотрудника: имя не повторяем, вместо него класс и школа. Урок по расписанию (без номера в «Отметках») — не кнопка:
 *  открывать нечего. */
export function LessonRow({ lesson, pick = false, picked = false, onPick, inGroup = false, person = false, onOpen = openCheckinLesson }: {
  lesson: CheckinLesson;
  pick?: boolean;
  picked?: boolean;
  onPick?: (id: number, on: boolean) => void;
  inGroup?: boolean;
  person?: boolean;
  onOpen?: (id: number) => void;
}) {
  const room = lesson.room ? `каб. ${lesson.room}` : "";
  const whoLine = inGroup
    ? <><b>{lesson.class}</b>{lesson.room ? <small>{`каб. ${lesson.room}`}</small> : null}</>
    : person
      ? <><b>{lesson.class}</b><small>{[lesson.school, room].filter(Boolean).join(" · ")
          + (lesson.original_teacher ? ` · замена за ${lesson.original_teacher}` : "")}</small></>
      : <><b>{`${lesson.teacher}${lesson.original_teacher ? " " : ""}`}{lesson.original_teacher
          ? <span className="muted">{`за ${lesson.original_teacher}`}</span> : null}</b>
          <small>{[lesson.school, lesson.class, room].filter(Boolean).join(" · ")}</small></>;
  const inner = <>
    <span className="ck-time"><span>{`${lesson.start}–${lesson.end}`}</span>
      {pick ? <span className="ck-date">{formatDay(lesson.date, { year: false })}</span> : null}</span>
    <span className="ck-who">{whoLine}</span>
    <span className="ck-meta"><LessonMeta lesson={lesson} inGroup={inGroup} /></span>
    <span className={`ck-chip ${lesson.state}`}>{ckStateLabel(lesson.state)}</span>
  </>;
  const rowClass = `ck-row${lesson.state === "cancelled" ? " is-cancelled" : ""}`;
  if (!pick && !lesson.id) return <div className={rowClass}>{inner}</div>;
  if (!pick) return <button type="button" className={rowClass} onClick={() => onOpen(lesson.id!)}>{inner}</button>;
  return (
    <div className="ck-row pick">
      <label className="ck-check" title="Выбрать"><input type="checkbox" checked={picked}
        onChange={(e) => onPick?.(lesson.id!, e.target.checked)} aria-label="Выбрать урок" /></label>
      {inner}
      <button type="button" className="icon-btn boxed" onClick={() => onOpen(lesson.id!)} title="Подробнее" aria-label="Подробнее">
        <Icon name="chevron-right" className="ic ic-sm" /></button>
    </div>
  );
}

/** «Сегодня»: одна строка на учителя в школе; несколько уроков — раскрываются. */
export function GroupRow({ group, open, onToggle }: {
  group: { key: string; lessons: CheckinLesson[] }; open: boolean; onToggle: (key: string) => void;
}) {
  const lessons = group.lessons;
  if (lessons.length === 1) return <LessonRow lesson={lessons[0]} />;
  const first = lessons[0];
  const last = lessons.reduce((a, b) => (b.end > a.end ? b : a));
  const state = ckGroupState(lessons);
  const classes = [...new Set(lessons.map((l) => l.class))].join(", ");
  const checked = lessons.find((l) => l.checkin)?.checkin;
  const late = lessons.find((l) => l.late_minutes);
  const flags = [...new Set(lessons.flatMap((l) => l.flag_labels || []))];
  const closing = lessons.find((l) => l.closing)?.closing;
  const n = lessons.length;
  return <>
    <button type="button" className="ck-row ck-group" aria-expanded={open} onClick={() => onToggle(group.key)}>
      <span className="ck-time"><span>{`${first.start}–${last.end}`}</span>
        <span className="ck-date">{`${n} ${plural(n, "урок", "урока", "уроков")}`}</span></span>
      <span className="ck-who"><b>{first.teacher}</b><small>{`${first.school} · ${classes}`}</small></span>
      <span className="ck-meta">
        {checked ? <span className="tag">{`отметка ${checked.at}${checked.distance_m !== null && checked.distance_m !== undefined
          ? ` · ${fmt(checked.distance_m)} м` : ""}`}</span> : null}
        {checked && !checked.video ? <span className="tag">без кругляшка</span> : null}
        {late ? <span className="tag tag-star">{`опоздание ${late.late_minutes} мин`}</span> : null}
        {flags.map((flag) => <span key={flag} className="tag">{flag}</span>)}
        {closing ? <ClosingTag closing={closing} /> : null}
      </span>
      <span className="ck-end"><span className={`ck-chip ${state}`}>{ckStateLabel(state)}</span>
        <Icon name="chevron-down" className="ic ic-sm ck-caret" /></span>
    </button>
    {open ? <div className="ck-group-lessons">{lessons.map((l, i) => <LessonRow key={l.id ?? `s${i}`} lesson={l} inGroup />)}</div> : null}
  </>;
}

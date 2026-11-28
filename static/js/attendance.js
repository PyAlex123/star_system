/* Посещаемость (MDs/08-teacher-desk.md, этап 3). По умолчанию ученик был; учитель отмечает
   только отклонения: не был (Н), опоздал (О), уважительная причина (У). «Не был» и «уважительная» —
   без звёзд за этот урок. В записи урока — lesson.attendance {"<id ученика>": "absent" | "late" | "excused"}.

   Только объявления и чистые функции — их проверяет tests/test_frontend.py через Node.
   Подключается сразу после common.js. */

const MARKS = {
  absent: { short: "Н", title: "Не был", word: "не было" },
  late: { short: "О", title: "Опоздал", word: "опоздал" },
  excused: { short: "У", title: "Уважительная причина", word: "уважительная" },
};
const MARK_ORDER = ["absent", "late", "excused"];

/** Отметки, при которых звёзд за урок нет. */
function isAway(status) {
  return status === "absent" || status === "excused";
}

/** Нажали Н / О / У у ученика. Повторное нажатие снимает отметку; «Н» и «У» снимают звёзды
 *  ученика из черновика урока. Возвращает новые { draft, marks }, старые не меняет. */
function toggleMark(draft, marks, id, status) {
  const nextMarks = { ...marks };
  const nextDraft = { ...draft };
  if (nextMarks[id] === status) delete nextMarks[id];
  else nextMarks[id] = status;
  if (isAway(nextMarks[id])) delete nextDraft[id];
  return { draft: nextDraft, marks: nextMarks };
}

/** Сколько каких отметок; ids — только эти ученики (например, ученики урока). */
function countMarks(marks, ids = null) {
  const keep = ids ? new Set(ids.map(String)) : null;
  const counts = { absent: 0, late: 0, excused: 0 };
  for (const [id, status] of Object.entries(marks || {})) {
    if ((!keep || keep.has(String(id))) && status in counts) counts[status] += 1;
  }
  return counts;
}

/** «не было 2 · опоздал 1» — пусто, если все были. */
function marksText(counts) {
  return MARK_ORDER.filter((m) => counts[m]).map((m) => `${MARKS[m].word} ${counts[m]}`).join(" · ");
}

/** Посещаемость ученика по записям уроков его класса за период (from, to — «ГГГГ-ММ-ДД»,
 *  включительно) — как stats.attendance_of на сервере. rate — доля уроков, где был или опоздал, в %. */
function studentAttendance(lessons, student, from = null, to = null) {
  const mine = (lessons || []).filter((l) => l.class_id === student.class_id
    && (!from || l.date >= from) && (!to || l.date <= to));
  const counts = { absent: 0, late: 0, excused: 0 };
  for (const lesson of mine) {
    const status = (lesson.attendance || {})[String(student.id)];
    if (status in counts) counts[status] += 1;
  }
  const missed = counts.absent + counts.excused;
  return { lessons: mine.length, ...counts, missed,
           rate: mine.length ? Math.round((100 * (mine.length - missed)) / mine.length) : null };
}

/** Средняя посещаемость уроков: доля «был» среди всех учеников этих уроков.
 *  sizes — { class_id: сколько учеников в классе }. Уроков (или учеников) нет — null. */
function averageAttendance(lessons, sizes) {
  let seats = 0;
  let away = 0;
  for (const lesson of lessons || []) {
    seats += sizes[lesson.class_id] || 0;
    away += Object.values(lesson.attendance || {}).filter(isAway).length;
  }
  return seats ? Math.round((100 * Math.max(0, seats - away)) / seats) : null;
}

/** Кнопки Н · О · У. handler — имя функции: handler(lead…, id ученика, отметка);
 *  lead — аргументы перед id (например, номер урока), name — для подсказок. */
function markButtons(id, status, handler, name = "", lead = "") {
  return `<span class="att" role="group" aria-label="Посещаемость${name ? `: ${escapeHtml(name)}` : ""}">${MARK_ORDER.map((m) =>
    `<button type="button" class="att-btn ${m}" aria-pressed="${status === m}" tabindex="-1"
       title="${MARKS[m].title}${status === m ? " — нажмите ещё раз, чтобы снять" : ""}"
       aria-label="${MARKS[m].title}${name ? `: ${escapeHtml(name)}` : ""}"
       onclick="${handler}(${lead}${id}, '${m}')">${MARKS[m].short}</button>`).join("")}</span>`;
}

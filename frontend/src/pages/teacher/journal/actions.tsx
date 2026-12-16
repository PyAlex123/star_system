/* Действия журнала — те же запросы, что у старой панели; после изменения — свежий снимок (reloadState).
   Заменяет addStudent, removeStudent, resetToken, resetAvatar, toggleRating, previewCabinet, openCards, submitLesson,
   confirmGive, issueOrder, confirmDeduct, saveLogin, resetPassword, submitClassGrid, saveClass, clearClass, removeClass,
   processPaste из static/js/teacher.js. */
import { BASE } from "../../../shared/api/base";
import { fmt, plural } from "../../../shared/lib/words";
import { currentTheme } from "../../../shared/theme/theme";
import { toast } from "../../../shared/ui/Toast";
import { api, reloadState, stateNow } from "../data/api";
import { confirmAction } from "../shell/dialogs";
import { useNav } from "../shell/nav";
import { kids, starsNote, starWord } from "./logic";
import { classStudents, closeModal, journalClassIds, journalStudents, lessonDay, openModal, useJournal, type ActivityData } from "./store";

const set = useJournal.setState;
const get = useJournal.getState;
const studentById = (id: number) => stateNow()?.students.find((s) => s.id === id) || null;
const fail = (error: unknown) => toast((error as Error).message, "error");

/* ── Ученики ── */

export async function addStudent(name: string): Promise<boolean> {
  const classId = get().classId;
  if (!classId) { toast("Сначала выберите класс", "error"); return false; }
  if (!name) { toast("Введите фамилию и имя", "error"); return false; }
  try {
    await api("/api/students", { method: "POST", json: { class_id: classId, name } });
    await reloadState();
    toast(`${name} — в журнале`, "success");
    return true;
  } catch (error) {
    fail(error);
    return false;
  }
}

export function removeStudent(id: number) {
  set({ rowPop: null });
  const student = studentById(id);
  if (!student) return;
  confirmAction(`Удалить ученика ${student.name}?`,
    <>{"Пропадут баланс "}<b>{`${fmt(student.total_stars || 0)} ★`}</b>{", история и карточка входа. Это нельзя отменить. Если ученик просто ушёл на время — лучше скрыть его из рейтинга."}</>,
    async () => {
      await api(`/api/students/${id}`, { method: "DELETE" });
      const { [id]: _, ...draft } = get().draft;
      set({ draft, ...(get().panelId === id ? { panelId: null } : {}) });
      await reloadState();
      toast("Ученик удалён", "success");
    }, "Удалить навсегда");
}

export function resetToken(id: number) {
  set({ rowPop: null });
  const student = studentById(id);
  confirmAction("Перевыпустить вход?",
    `Старая карточка ${student?.name || ""} перестанет работать, Telegram будет отвязан. Понадобится распечатать карточку заново.`,
    async () => {
      await api(`/api/students/${id}/reset-token`, { method: "POST" });
      await reloadState();
      toast(`Вход для ${student?.name || "ученика"} перевыпущен — распечатайте новую карточку`, "success");
    }, "Перевыпустить");
}

export async function resetAvatar(id: number) {
  set({ rowPop: null });
  try {
    await api(`/api/students/${id}/reset-avatar`, { method: "POST" });
    await reloadState();
    toast("Аватар сброшен", "success");
  } catch (error) { fail(error); }
}

export async function toggleRating(id: number) {
  set({ rowPop: null });
  const student = studentById(id);
  if (!student) return;
  const hide = !student.rating_hidden;
  try {
    await api(`/api/students/${id}`, { method: "PATCH", json: { rating_hidden: hide } });
    await reloadState();
    toast(hide ? `${student.name} скрыт(а) из рейтинга — звёзды копятся как обычно` : `${student.name} снова в рейтинге`, "success");
  } catch (error) { fail(error); }
}

/** «Активность»: сначала данные, потом окно (нет данных — окно не открывается). */
export async function openActivity(id: number) {
  set({ rowPop: null });
  try {
    openModal({ kind: "activity", data: await api<ActivityData>(`/api/stats/student/${id}`) });
  } catch (error) { fail(error); }
}

export function previewCabinet(id: number) {
  set({ rowPop: null });
  window.open(`${BASE}/app?preview=${id}&theme=${currentTheme()}`, "_blank");
}

export function openCards() {
  const classId = get().classId;
  if (!classId) { toast("Сначала выберите класс", "error"); return; }
  window.open(`${BASE}/cards/${classId}`, "_blank");
}

/* ── Итог урока ── */

/** Номер только что проведённого урока (у общего — его group): «Уроки» раскроют его. */
export const lessonDone = { id: null as number | null };

export async function submitLesson(): Promise<void> {
  const state = stateNow();
  const j = get();
  const ids = journalClassIds(j);
  if (!state || !ids.length) return;
  const list = journalStudents(state, j);
  const awards = list.map((s) => ({ student_id: s.id, stars: j.draft[s.id] || 0 })).filter((a) => a.stars > 0);
  const total = awards.reduce((sum, a) => sum + a.stars, 0);
  const attendance = list.filter((s) => j.marks[s.id]).map((s) => ({ student_id: s.id, status: j.marks[s.id] }));
  const grades = list.filter((s) => j.grades[s.id]).map((s) => ({ student_id: s.id, grade: j.grades[s.id] }));
  const date = lessonDay();
  await api("/api/lessons/complete", {
    method: "POST",
    json: { class_id: ids[0], ...(j.joint ? { class_ids: ids } : {}), date, awards, attendance, grades },
  });
  closeModal();
  set({ draft: {}, marks: {}, grades: {} });
  const fresh = await reloadState();
  lessonDone.id = fresh.lessons.find((l) => ids.includes(l.class_id))?.id ?? null;
  const [y, m, d] = date.split("-");
  toast(total ? `Начислено ${total} ${starWord(total)} · урок ${d}.${m}.${y} сохранён в «Уроках»`
    : `Урок ${d}.${m}.${y} отмечен проведённым`, "success");
}

/* ── Приз и списание ── */

export async function giveFromShowcase(studentId: number, prizeId: number) {
  const student = studentById(studentId);
  const prize = (stateNow()?.prizes || []).find((p) => p.id === prizeId);
  if (!student || !prize) return;
  try {
    await api("/api/students/deduct", {
      method: "POST",
      json: { student_id: student.id, amount: prize.cost, reason: `Приз: ${prize.name}`, prize_id: prize.id },
    });
    closeModal();
    await reloadState();
    toast(`Выдано: ${prize.name} · списано ${prize.cost} ★ · ${student.name}`, "success", "gift");
  } catch (error) { fail(error); }
}

export async function issueOrder(id: number) {
  const order = (stateNow()?.orders || []).find((o) => o.id === id);
  try {
    await api(`/api/orders/${id}/issue`, { method: "POST" });
    await reloadState();
    toast(`Выдано: ${order?.prize_name || "приз"} · ${studentById(order?.student_id ?? -1)?.name || ""}`, "success", "gift");
  } catch (error) {
    fail(error);
    reloadState().catch(() => {});
  }
}

export async function deductStars(studentId: number, amount: number, reason: string) {
  if (amount <= 0) { toast("Укажите количество звёзд", "error"); return; }
  try {
    await api("/api/students/deduct", { method: "POST", json: { student_id: studentId, amount, reason: reason || "Списание учителем" } });
    closeModal();
    await reloadState();
    toast(`Списано ${amount} ${starWord(amount)}`, "success");
  } catch (error) { fail(error); }
}

/* ── Данные для входа ── */

export async function saveLogin(studentId: number, login: string): Promise<boolean> {
  if (!login) { toast("Логин не может быть пустым", "error"); return false; }
  try {
    await api(`/api/students/${studentId}`, { method: "PATCH", json: { login } });
    await reloadState();
    toast("Логин сохранён", "success");
    return true;
  } catch (error) {
    fail(error);
    return false;
  }
}

export async function resetPassword(studentId: number) {
  try {
    const result = await api<{ password: string }>(`/api/students/${studentId}/password`, { method: "POST", json: {} });
    await reloadState();
    toast(`Новый пароль: ${result.password}`, "success", "key");
  } catch (error) { fail(error); }
}

/* ── Классы ── */

export async function createClasses(names: string[], school: number) {
  if (!names.length) return;
  try {
    const result = await api<{ created: Array<{ id: number }> }>("/api/classes/bulk", { method: "POST", json: { school_id: school, names } });
    closeModal();
    if (result.created.length && school === useNav.getState().school) set({ classId: result.created[0].id, draft: {}, marks: {}, grades: {} });
    await reloadState();
    const made = result.created.length;
    toast(made ? `${plural(made, "Создан", "Создано", "Создано")} ${made} ${plural(made, "класс", "класса", "классов")}` : "Такие классы уже есть",
      made ? "success" : "");
  } catch (error) { fail(error); }
}

export async function saveClass(fields: { name: string; room: string; head_name: string; head_phone: string; kindergarten: boolean }) {
  if (!fields.name) { toast("Введите название класса", "error"); return; }
  try {
    await api(`/api/classes/${get().classId}`, { method: "PATCH", json: fields });
    closeModal();
    await reloadState();
    toast("Класс сохранён", "success");
  } catch (error) { fail(error); }
}

export function clearClass() {
  const state = stateNow();
  const cls = state?.classes.find((c) => c.id === get().classId);
  if (!state || !cls) return;
  const count = classStudents(state, cls.id).length;
  if (!count) { toast(`В классе ${cls.name} нет учеников`, "error"); return; }
  confirmAction(`Удалить всех учеников ${cls.name}?`,
    `${count} ${kids(count)} — вместе со звёздами и историей. Класс и его расписание останутся, учеников можно загрузить заново. Это нельзя отменить.`,
    async () => {
      const r = await api<{ removed: number }>(`/api/classes/${cls.id}/students`, { method: "DELETE" });
      await reloadState();
      toast(`Удалено: ${r.removed} ${kids(r.removed)}`, "success");
    }, "Удалить всех");
}

export function removeClass() {
  const state = stateNow();
  const cls = state?.classes.find((c) => c.id === get().classId);
  if (!state || !cls) return;
  const count = classStudents(state, cls.id).length;
  confirmAction(`Удалить класс ${cls.name}?`,
    `Ученики класса (${count}) будут удалены вместе со звёздами и историей. Это нельзя отменить.`,
    async () => {
      await api(`/api/classes/${cls.id}`, { method: "DELETE" });
      set({ classId: null });
      await reloadState();
      toast("Класс удалён", "success");
    }, "Удалить навсегда");
}

export async function addPasted(items: unknown[]) {
  if (!items.length) { toast("Не удалось распознать строки", "error"); return; }
  closeModal();
  try {
    const result = await api<{ added: number; stars_ignored?: number }>("/api/students/bulk", { method: "POST", json: items });
    await reloadState();
    toast(`Добавлено учеников: ${result.added}${starsNote(result.stars_ignored)}`, "success");
  } catch (error) { fail(error); }
}


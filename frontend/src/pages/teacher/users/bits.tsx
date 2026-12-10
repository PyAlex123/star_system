/* «Сотрудники»: метки, пароль, Telegram-блок, где сотрудник сейчас, действия со входом. Заменяет staffPassword,
   staffPasswordBox, copyStaffPassword, postTags, schoolTags, showCredentials, resetUserPassword, removeUser,
   dropUserPhoto из static/js/teacher.js (строки 2736–2802, 2946–2990), checkinBadges, renderUserTelegram, newStaffCode,
   unbindTelegram, copyText из static/js/checkin.js (строки 283–397), presenceHtml из static/js/bell.js (325–339). */
import { useState, type ReactElement } from "react";
import { BASE } from "../../../shared/api/base";
import { fmt } from "../../../shared/lib/words";
import { Icon } from "../../../shared/ui/Icon";
import { toast } from "../../../shared/ui/Toast";
import { api, reloadState, stateNow } from "../data/api";
import type { PanelState, Staff } from "../data/types";
import { codeText, staffLink, tgState } from "../lib/checkin";
import { StaffCodeBlock } from "../me/MePage";
import { confirmAction, showInfo } from "../shell/dialogs";
import { setArg, setRoute, useNav } from "../shell/nav";
import { ADMIN_POSTS, POSTS, POSTS_SHORT } from "../shell/roles";
import { lessonWhere, teachesAnywhere, type Presence } from "./presence";

const userOf = (id: number) => (stateNow()?.users || []).find((u) => u.id === id);

/** Должности сотрудника тегами: по всем школам, без повторов. */
export function PostTags({ user }: { user: Staff }) {
  const all = new Set(Object.values(user.posts || {}).flat());
  return <>{Object.keys(POSTS).filter((p) => all.has(p)).map((p) => (
    <span key={p} className={`tag ${ADMIN_POSTS.includes(p) ? "tag-accent" : ""}`} title={POSTS[p]}>{POSTS_SHORT[p]}</span>
  ))}</>;
}

/** Школы сотрудника тегами; если в разных школах разные должности — они в теге школы. null — школ нет. */
export function SchoolTags({ state, user }: { state: PanelState; user: Staff }) {
  const entries = Object.entries(user.posts || {}).filter(([id]) => state.schools.some((s) => s.id === Number(id)));
  if (!entries.length) return null;
  const same = new Set(entries.map(([, posts]) => posts.join())).size <= 1;
  return <>{entries.map(([id, posts]) => {
    const name = state.schools.find((s) => s.id === Number(id))!.name;
    const label = same ? name : `${name} · ${posts.map((p) => POSTS_SHORT[p]).join(", ")}`;
    return <span key={id} className="tag" title={`${name}: ${posts.map((p) => POSTS[p]).join(", ")}`}>{label}</span>;
  })}</>;
}

export function hasSchoolTags(state: PanelState, user: Staff): boolean {
  return Object.keys(user.posts || {}).some((id) => state.schools.some((s) => s.id === Number(id)));
}

/** Метки отметок под именем: Telegram и ставка. */
export function CheckinBadges({ user }: { user: Staff }) {
  const tags: ReactElement[] = [];
  if (user.checkin_tracked) {
    const tg = tgState(user);
    if (tg === "bound") tags.push(<span key="tg" className="tag tag-ok">{`Telegram${user.tg_username ? " @" + user.tg_username : ""}`}</span>);
    else if (tg === "blocked") tags.push(<span key="tg" className="tag">остановил бота</span>);
    else tags.push(<span key="tg" className="tag">Telegram не привязан</span>);
  }
  if (user.hourly_rate !== null && user.hourly_rate !== undefined) tags.push(<span key="rate" className="tag">{`${fmt(user.hourly_rate)} сум/ч`}</span>);
  return <>{tags}</>;
}

export function hasCheckinBadges(user: Staff): boolean {
  return Boolean(user.checkin_tracked) || (user.hourly_rate !== null && user.hourly_rate !== undefined);
}

/* ── Пароль ── */

export async function copyStaffPassword(id: number) {
  const user = userOf(id);
  if (!user?.password_shown) return;
  try {
    await navigator.clipboard.writeText(user.password_shown);
    toast("Пароль скопирован", "success");
  } catch {
    toast(`Пароль: ${user.password_shown}`, "success", "key");
  }
}

/** Пароль в списке сотрудников: скрыт точками, пока не нажмут «глаз» (список часто открыт при посторонних).
 *  manage = false — учётку меняет только суперадмин (администратор у другого администратора): пароля не видно. */
export function StaffPassword({ user, manage = true }: { user: Staff; manage?: boolean }) {
  const [shown, setShown] = useState(false);
  if (user.owner || !manage) return <span className="muted">—</span>;
  if (!user.password_shown) {
    return (
      <span className="pw-unknown"><span className="muted" title="Пароль хранится зашифрованным — показать его нельзя">не сохранён</span>
        <button className="btn btn-link btn-sm" onClick={() => resetUserPassword(user.id)}><Icon name="key" className="ic ic-sm" />Выдать новый</button></span>
    );
  }
  return (
    <span className="pw-cell"><span className={`mono ${shown ? "" : "masked"}`}>{shown ? user.password_shown : "••••••••"}</span>
      <button className="icon-btn" title={shown ? "Скрыть пароль" : "Показать пароль"}
              aria-label={`${shown ? "Скрыть пароль" : "Показать пароль"}: ${user.name}`} aria-pressed={shown}
              onClick={() => setShown(!shown)}><Icon name={shown ? "eye-off" : "eye"} className="ic ic-sm" /></button>
      <button className="icon-btn" title="Скопировать пароль" aria-label={`Скопировать пароль: ${user.name}`}
              onClick={() => void copyStaffPassword(user.id)}><Icon name="copy" className="ic ic-sm" /></button></span>
  );
}

/** Строка «Пароль» в окне и на странице сотрудника. beforeReset — закрыть окно перед «Выдать новый пароль». */
export function StaffPasswordBox({ user, beforeReset }: { user: Staff; beforeReset?: () => void }) {
  if (user.password_shown) {
    return <>
      <div className="pw-box"><span className="mono">{user.password_shown}</span>
        <button className="btn btn-ghost btn-sm" onClick={() => void copyStaffPassword(user.id)}><Icon name="copy" className="ic ic-sm" />Скопировать</button></div>
      <p className="field-hint">Виден, пока сотрудник не сменит пароль сам.</p>
    </>;
  }
  return <>
    <div className="pw-box"><span className="muted">не сохранён</span>
      <button className="btn btn-ghost btn-sm" onClick={() => { beforeReset?.(); resetUserPassword(user.id); }}>
        <Icon name="key" className="ic ic-sm" />Выдать новый пароль</button></div>
    <p className="field-hint">Пароль хранится зашифрованным: сотрудник сменил его сам, или учётная запись
      создана раньше, чем пароли начали сохранять. Посмотреть его нельзя — выдайте новый, и он будет виден здесь.</p>
  </>;
}

/** Логин и пароль нового сотрудника (или новый пароль) — передать сотруднику. */
export function showCredentials(user: Staff, password: string) {
  const admin = user.role === "superadmin";
  showInfo("Данные для входа", <>
    <p>{admin
      ? "Передайте администратору. Пароль виден только вам в списке «Сотрудники», пока администратор не сменит его сам."
      : "Передайте сотруднику. Пароль виден в списке «Сотрудники», пока сотрудник не сменит его сам."}
      {" На карточке сотрудника — то же и QR в Telegram-бот, как у учеников."}</p>
    <div className="cred-box">
      <span>сайт</span><b>{`${window.location.host}${BASE}/login`}</b>
      <span>логин</span><b>{user.login}</b>
      <span>пароль</span><b>{password}</b>
      {user.bot_code ? <><span>код для бота</span><b>{codeText(user.bot_code)}</b></> : null}
    </div>
    <a className="btn btn-sm" href={`${BASE}/cards/staff/${user.id}`} target="_blank" rel="noopener"><Icon name="printer" className="ic ic-sm" />Карточка сотрудника</a>
  </>);
}

export function resetUserPassword(id: number) {
  const user = userOf(id);
  if (!user) return;
  confirmAction("Выдать новый пароль?", `${user.name}: старый пароль перестанет работать, все входы завершатся.`,
    async () => {
      const result = await api<{ password: string }>(`/api/users/${id}/password`, { method: "POST", json: {} });
      await reloadState();
      showCredentials(user, result.password);
    }, "Выдать пароль");
}

export function removeUser(id: number) {
  const user = userOf(id);
  if (!user) return;
  confirmAction(`Удалить сотрудника ${user.name}?`,
    "Войти под этим логином больше не получится. Классы, ученики и расписание останутся.",
    async () => {
      await api(`/api/users/${id}`, { method: "DELETE" });
      if (useNav.getState().args.users === String(id)) { setArg("users", ""); setRoute(true); }
      await reloadState();
      toast("Сотрудник удалён", "success");
    }, "Удалить");
}

export async function dropUserPhoto(id: number) {
  try {
    await api(`/api/users/${id}/photo`, { method: "DELETE" });
    await reloadState();
    toast("Фото сотрудника убрано", "success");
  } catch (error) {
    toast((error as Error).message, "error");
  }
}

/* ── Telegram ── */

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    document.execCommand("copy");
    area.remove();
  }
  toast("Скопировано", "success");
}

/** Новый код — как «новый QR» у ученика: старая карточка перестаёт работать. */
function newStaffCode(id: number) {
  const user = userOf(id);
  if (!user) return;
  confirmAction("Выдать новый код?",
    `${user.name}: старая карточка сотрудника перестанет работать, Telegram отвяжется. `
    + "Распечатайте новую карточку — сотрудник отсканирует её заново.",
    async () => {
      await api(`/api/users/${id}/code`, { method: "POST" });
      await reloadState();
      toast("Новый код выдан — распечатайте карточку", "success");
    }, "Выдать новый код");
}

function unbindTelegram(id: number) {
  const user = userOf(id);
  if (!user) return;
  confirmAction("Отвязать Telegram?",
    `${user.name} перестанет отмечаться с этого аккаунта. Код на карточке остаётся прежним: `
    + "с нового телефона сотрудник отсканирует ту же карточку. Карточку потеряли — «Новый код».",
    async () => {
      await api(`/api/users/${id}/telegram`, { method: "DELETE" });
      await reloadState();
      toast("Telegram отвязан", "success");
    }, "Отвязать");
}

/** Блок «Вход в Telegram-бот»: код, QR, ссылка, карточка, новый код, отвязка (содержимое #userTelegram, #staffTelegram). */
export function UserTelegram({ user, bot }: { user: Staff; bot: string | null | undefined }) {
  const tg = tgState(user);
  const status = {
    bound: `Telegram привязан${user.tg_username ? ": @" + user.tg_username : ""}.`,
    blocked: "Сотрудник остановил бота — сообщения не доходят. Попросите открыть бот и нажать «Старт».",
    none: "Telegram не привязан: сотрудник сканирует QR с карточки или присылает боту код.",
  }[tg];
  const link = staffLink(user.bot_code, bot);
  const qr = `${BASE}/api/users/${user.id}/qr.png?size=6&v=${encodeURIComponent(user.bot_code || "")}`;
  return <>
    <span className="field-label">Вход в Telegram-бот</span>
    <StaffCodeBlock code={user.bot_code || ""} src={qr} name={user.name} />
    <p className="tg-status">{`${status}${link ? "" : " Ссылка в бот появится, когда к сайту подключат бота."}`}</p>
    <div className="tg-acts">
      <a className="btn btn-ghost btn-sm" href={`${BASE}/cards/staff/${user.id}`} target="_blank" rel="noopener"><Icon name="printer" className="ic ic-sm" />Карточка</a>
      {link ? <button type="button" className="btn btn-ghost btn-sm" data-link={link} onClick={() => void copyText(link)}>
        <Icon name="copy" className="ic ic-sm" />Ссылка</button> : null}
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => newStaffCode(user.id)}><Icon name="refresh" className="ic ic-sm" />Новый код</button>
      {tg === "none" ? null : <button type="button" className="btn btn-ghost btn-sm" onClick={() => unbindTelegram(user.id)}>
        <Icon name="logout" className="ic ic-sm" />Отвязать</button>}
    </div>
  </>;
}

/* ── Где сотрудник сейчас ── */

/** Состояние «сейчас» (у строки списка и на странице сотрудника). null — показывать нечего. */
export function presenceParts(user: Staff, p: Presence): ReactElement[] {
  const parts: ReactElement[] = [];
  const l = p.moment.lesson;
  // Время не разрываем переносом: «до 13:16» с неразрывным пробелом
  if (p.moment.kind === "lesson") {
    parts.push(<span key="c" className="ck-chip now">На уроке</span>, <span key="t" className="un-text">{`${lessonWhere(l!)} · до ${l!.end}`}</span>);
  } else if (p.moment.kind === "break") {
    parts.push(<span key="c" className="ck-chip ">Перемена</span>, <span key="t" className="un-text">{`дальше в ${l!.start} · ${lessonWhere(l!)}`}</span>);
  } else if (p.moment.kind === "before") {
    parts.push(<span key="c" className="ck-chip ">{`Начало в ${l!.start}`}</span>, <span key="t" className="un-text">{lessonWhere(l!)}</span>);
  } else if (p.moment.kind === "done") {
    parts.push(<span key="t" className="un-text muted">{`Уроки закончились · последний до ${l!.end}`}</span>);
  } else if (teachesAnywhere(user)) {
    parts.push(<span key="t" className="un-text muted">Сегодня уроков нет</span>);
  }
  p.marks.forEach((mark, i) => parts.push(<span key={`m${i}`} className={`ck-chip ${mark.cls}`}>{mark.text}</span>));
  return parts;
}

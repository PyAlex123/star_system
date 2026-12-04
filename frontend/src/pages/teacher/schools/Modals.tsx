/* Окна «Школ»: «Сотрудник в школе» (#modalSchoolStaff) и «Школа или детский сад» (#modalSchool). Заменяют
   openSchoolStaff, renderSchoolStaffPick из static/js/schools.js (строки 236–289), openSchool и pickSchoolKind из
   static/js/teacher.js (строки 847–866) и разметку static/teacher.html (808–853). */
import { useState } from "react";
import { Icon } from "../../../shared/ui/Icon";
import { Modal } from "../../../shared/ui/Modal";
import { useStateQuery } from "../data/api";
import type { PanelState } from "../data/types";
import { POSTS, POSTS_SHORT, postsOf } from "../shell/roles";
import { StaffAvatar } from "../shell/Shell";
import {
  closeSchool, closeSchoolStaff, pickSchoolStaff, saveSchool, saveSchoolStaff, toggleSchoolStaffPost, useSchools,
} from "./store";

function StaffBody({ state }: { state: PanelState }) {
  const pick = useSchools((s) => s.pick)!;
  const [query, setQuery] = useState("");
  const school = state.schools.find((s) => s.id === pick.school);
  const user = pick.edit ? (state.users || []).find((u) => u.id === pick.user) : null;
  const q = query.trim().toLowerCase();
  const others = (state.users || []).filter((u) => u.role !== "superadmin" && !postsOf(u, pick.school).length)
    .filter((u) => !q || u.name.toLowerCase().includes(q) || u.login!.includes(q))
    .sort((a, b) => a.name.localeCompare(b.name, "ru"));
  return <>
    <div>
      <div className="modal-title" id="ssTitle">{user ? user.name : "Добавить из сотрудников"}</div>
      <p className="modal-sub" id="ssSub">{user
        ? `Должности в школе «${school?.name}». Снимите все — сотрудник уйдёт из этой школы.`
        : `Сотрудник появится в школе «${school?.name}» с выбранными должностями. Его логин и пароль не меняются.`}</p>
    </div>
    <div className="field" id="ssSearchField" hidden={pick.edit}>
      <label htmlFor="ssSearch">Сотрудник</label>
      <input type="search" id="ssSearch" placeholder="Имя или логин" autoComplete="off" value={query} onChange={(e) => setQuery(e.target.value)} />
    </div>
    <div className="ss-list" id="ssList" hidden={pick.edit}>
      {pick.edit ? null : others.length ? others.map((u) => {
        const where = Object.keys(u.posts || {}).map((id) => state.schools.find((s) => s.id === Number(id))?.name).filter(Boolean);
        const on = pick.user === u.id;
        return (
          <button key={u.id} type="button" className="ss-item" aria-pressed={on} onClick={() => pickSchoolStaff(u.id)}>
            <StaffAvatar user={u} />
            <span className="sc-name"><b>{u.name}</b>
              <span className="sc-login">{`${u.login} · ${where.length ? where.join(", ") : "пока без школы"}`}</span></span>
            {on ? <Icon name="check-circle" className="ic ic-sm" /> : null}
          </button>
        );
      }) : <p className="sc-empty">{`${q ? "Никого не нашли." : "Все сотрудники уже в этой школе."} Новый — кнопка «Новый сотрудник» в карточке школы.`}</p>}
    </div>
    <div className="field">
      <span className="field-label">Должности в этой школе</span>
      <div className="post-chips" id="ssPosts" role="group" aria-label="Должности в этой школе">
        {Object.keys(POSTS).map((post) => (
          <button key={post} type="button" aria-pressed={pick.posts.includes(post)} title={POSTS[post]}
                  onClick={() => toggleSchoolStaffPost(post)}>{POSTS_SHORT[post]}</button>
        ))}
      </div>
      <p className="field-hint">Можно несколько: завуч, который ведёт уроки, — «завуч» и «учитель».</p>
    </div>
    <div className="modal-actions">
      <button className="btn btn-ghost" onClick={closeSchoolStaff}>Отмена</button>
      <button className="btn" id="ssSave" disabled={!pick.user} onClick={saveSchoolStaff}>Сохранить</button>
    </div>
  </>;
}

const KIND_HINTS = {
  kindergartenEdit: "В разделе «Школы» — среди детских садов. Школьные каникулы его уроки не снимают.",
  kindergartenNew: "Сразу: занятия по 30 минут с 09:30 без перемен, без системы наград — всё можно поменять в карточке. Школьные каникулы его уроки не снимают.",
  school: "Школьные каникулы снимают уроки школы, кроме групп детского сада.",
};

function SchoolBody({ state }: { state: PanelState }) {
  const modal = useSchools((s) => s.schoolModal)!;
  const school = modal.id ? state.schools.find((s) => s.id === modal.id) : null;
  const [name, setName] = useState(school?.name || "");
  const [kind, setKind] = useState(modal.kind);
  const editing = Boolean(modal.id);
  const garden = kind === "kindergarten";
  return <>
    <div>
      <div className="modal-title" id="schoolModalTitle">{school ? "Школа или детский сад" : modal.kind === "kindergarten" ? "Новый детский сад" : "Новая школа"}</div>
      <p className="modal-sub">Название печатается на карточках с QR-кодами и видно детям в кабинете.</p>
    </div>
    <div className="field">
      <label htmlFor="schoolName">Название</label>
      <input type="text" id="schoolName" placeholder={modal.kind === "kindergarten" ? "Детский сад «Солнышко»" : "Школа № 1"}
             value={name} onChange={(e) => setName(e.target.value)} />
    </div>
    <div className="field">
      <span className="field-label" id="schoolKindLabel">Вид</span>
      <div className="seg seg-fill" role="radiogroup" aria-labelledby="schoolKindLabel" id="schoolKind">
        <button type="button" role="radio" aria-checked={kind === "school"} onClick={() => setKind("school")}>Школа</button>
        <button type="button" role="radio" aria-checked={garden} onClick={() => setKind("kindergarten")}>Детский сад</button>
      </div>
      <p className="field-hint" id="schoolKindHint">{garden ? (editing ? KIND_HINTS.kindergartenEdit : KIND_HINTS.kindergartenNew) : KIND_HINTS.school}</p>
    </div>
    <div className="modal-actions">
      <button className="btn btn-ghost" onClick={closeSchool}>Отмена</button>
      <button className="btn" onClick={() => void saveSchool(name, kind)}>Сохранить</button>
    </div>
  </>;
}

export function SchoolsModals() {
  const { data: state } = useStateQuery();
  const pick = useSchools((s) => s.pick);
  const schoolModal = useSchools((s) => s.schoolModal);
  return <>
    <Modal open={Boolean(pick && state)} onClose={closeSchoolStaff} id="modalSchoolStaff" style={{ maxWidth: 520 }} labelledBy="ssTitle">
      {pick && state ? <StaffBody key={`${pick.school}:${pick.edit ? pick.user : "new"}`} state={state} /> : null}
    </Modal>
    <Modal open={Boolean(schoolModal && state)} onClose={closeSchool} id="modalSchool" style={{ maxWidth: 440 }} role={null}>
      {schoolModal && state ? <SchoolBody state={state} /> : null}
    </Modal>
  </>;
}

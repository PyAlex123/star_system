/* «Карточки» (#cards, руководство школы): классы плитками по параллелям — плитка открывает карточки для печати
   в новой вкладке; «Скачать все карточки (PDF)» — архив по PDF на класс; во «Всех школах» — по школам, архив у каждой.
   Заменяет cardTilesHtml, renderCardsPage и
   downloadSchoolCards (static/js/teacher.js 495–520, 2394–2420), разметку static/teacher.html (348–360). */
import { BASE } from "../../../shared/api/base";
import { groupByParallel } from "../../../shared/lib/classes";
import { Icon } from "../../../shared/ui/Icon";
import { toast } from "../../../shared/ui/Toast";
import { stateNow, useStateQuery } from "../data/api";
import { sortedClasses } from "../lib/time";
import { kids, localToday, parallelTitle } from "../journal/logic";
import { classStudents } from "../journal/store";
import { useNav } from "../shell/nav";
import { allSchools, manageSchools, scopePerms } from "../shell/roles";
import { SchoolGroupHead } from "../journal/Home";
import type { PanelState, SchoolClass } from "../data/types";
import { create } from "zustand";

const useDownload = create<{ busy: boolean }>(() => ({ busy: false }));

/** Архив карточек школы: по PDF на каждый класс, листы А4 по 8 карточек (им же пользуется раздел «Школы»). */
export async function downloadSchoolCards(schoolId: number | null) {
  const state = stateNow();
  const school = state?.schools.find((s) => s.id === schoolId);
  const count = state ? state.students.filter((s) => state.classes.find((c) => c.id === s.class_id)?.school_id === schoolId).length : 0;
  if (!school || !count) { toast("В школе пока нет учеников — карточек нет", "error"); return; }
  useDownload.setState({ busy: true });
  toast(`Готовим карточки: ${count} ${kids(count)} — архив скачается через несколько секунд`);
  try {
    const response = await fetch(`${BASE}/api/schools/${schoolId}/cards.zip`);
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(typeof data.detail === "string" ? data.detail : "Не удалось собрать архив");
    }
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    link.href = url;
    link.download = `Карточки — ${school.name} — ${localToday()}.zip`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (error) {
    toast((error as Error).message, "error");
  } finally {
    useDownload.setState({ busy: false });
  }
}

export function useCardsBusy(): boolean { return useDownload((s) => s.busy); }

/** Плитки классов для печати карточек (cardTilesHtml). */
function CardTiles({ state, classes }: { state: PanelState; classes: SchoolClass[] }) {
  const order = new Map(classes.map((c, i) => [c.id, i]));
  return (
    <div className="par-grid">
      {groupByParallel(classes).map((group) => (
        <div className="par-row" key={group.parallel ?? "other"}>
          <span className="par-name">{parallelTitle(group.parallel)}</span>
          <div className="tile-grid classes">
            {group.classes.map((c) => {
              const count = classStudents(state, c.id).length;
              return (
                <a key={c.id} className={`class-tile c${order.get(c.id)! % 3}`} href={`${BASE}/cards/${c.id}`} target="_blank" rel="noopener"
                   aria-label={`Карточки ${c.name}, ${count} ${kids(count)}`}>
                  <b>{c.name}</b>
                  <span className="ct-count">{count ? `${count} ${kids(count)}` : "нет учеников"}</span>
                  <span className="ct-print"><Icon name="printer" className="ic ic-xs" /></span>
                </a>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

/** «Все школы»: школы, где я руковожу (с наградами), у каждой — свой архив. */
function AllSchoolsCards({ state, busy }: { state: PanelState; busy: boolean }) {
  const schools = manageSchools(state, null).filter((s) => scopePerms(state, s.id).rewards);
  if (!schools.length) return <div className="card empty"><Icon name="users" className="ic ic-xl" /><b>Школ с системой наград пока нет</b></div>;
  return <>{schools.map((s) => {
    const classes = sortedClasses(state.classes, s.id);
    const withKids = classes.some((c) => classStudents(state, c.id).length);
    const zip = withKids ? (
      <button className="btn btn-ghost btn-sm cards-zip-btn" onClick={() => void downloadSchoolCards(s.id)} disabled={busy}
              title="Архив: по PDF на каждый класс, листы А4 по 8 карточек"><Icon name="export" className="ic ic-sm" />Все карточки школы</button>
    ) : null;
    return (
      <div className="school-block" key={s.id}>
        <SchoolGroupHead state={state} school={s} action={zip} />
        {classes.length ? <CardTiles state={state} classes={classes} /> : <p className="muted">В школе пока нет классов.</p>}
      </div>
    );
  })}</>;
}

export function CardsPage({ active }: { active: boolean }) {
  const { data: state } = useStateQuery();
  const schoolId = useNav((s) => s.school);
  const busy = useCardsBusy();
  const className = `page${active ? " active" : ""}`;
  const all = allSchools(state, schoolId);
  const classes = state ? sortedClasses(state.classes, schoolId) : [];
  const withKids = Boolean(state?.students.some((s) => state.classes.find((c) => c.id === s.class_id)?.school_id === schoolId));
  return (
    <main className={className} id="page-cards">
      <div className="page-head">
        <div>
          <h1 className="page-title">Карточки учеников</h1>
          <p className="page-sub">Выберите класс — откроются карточки для печати: у каждого ученика QR, логин и пароль
            для входа в кабинет. На листе А4 — 8 карточек.</p>
        </div>
        <button className="btn" id="cardsZipBtn" onClick={() => void downloadSchoolCards(schoolId)} disabled={!state || !withKids || busy}
                hidden={all} title={!state || withKids ? "Архив: по PDF на каждый класс, листы А4 по 8 карточек" : "В школе пока нет учеников"}>
          <Icon name="export" decorative={false} />Скачать все карточки (PDF)
        </button>
      </div>
      <div id="cardsTiles">
        {!state ? null : all ? <AllSchoolsCards state={state} busy={busy} /> : !classes.length ? (
          <div className="card empty"><Icon name="users" className="ic ic-xl" /><b>В школе пока нет классов</b></div>
        ) : <CardTiles state={state} classes={classes} />}
      </div>
    </main>
  );
}

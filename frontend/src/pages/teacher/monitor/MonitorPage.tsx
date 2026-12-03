/* «Мониторинг» (#monitor): ссылка школы, «Идут сейчас», стандартные наборы и «Мои формы», прошедшие опросы, итоги
   (по вопросам и таблица «участник × вопрос»). Во «Всех школах» — выбор школы: ссылка, QR и опросы у каждой школы свои.
   Заменяет renderMonLink, copyMonLink, showMonQr, renderMonHome, monSetCard, monFormCard, monOpenCard, monRecentRow,
   renderMonResults, monTable, monResultCard, monBars, monTexts (static/js/monitoring.js), schoolChooser
   (static/js/teacher.js 581–594) и разметку static/teacher.html (425–435). Конструктор — Builder.tsx, окна и экран
   для класса — Overlays.tsx. */
import { BASE } from "../../../shared/api/base";
import { formatDay } from "../../../shared/lib/dates";
import { fmt, plural } from "../../../shared/lib/words";
import { FaceArt } from "../../../shared/monitoring/QuestionView";
import { Icon } from "../../../shared/ui/Icon";
import { toast } from "../../../shared/ui/Toast";
import { useStateQuery } from "../data/api";
import type { PanelState, School } from "../data/types";
import { sortedClasses } from "../lib/time";
import { showInfo } from "../shell/dialogs";
import { selectSchool, useNav } from "../shell/nav";
import { allSchools, isAdmin, isKindergarten, teachSchools } from "../shell/roles";
import { Builder } from "./Builder";
import {
  answeredWord, menuExpanded, MON_TYPES, monClasses, monLeft, monQrUrl, monShortText, monUrlText, nextSort, questionsWord, share, tableClasses,
  tableRows, type FormBrief, type LibrarySet, type ResultItem, type Results, type Run, type SortKey,
} from "./logic";
import { MonitorOverlays } from "./Overlays";
import {
  backToMon, closeRun, copyForm, copySetToForms, deleteRun, formResults, moreHistory, newForm, openBuilder, openLaunch,
  openLaunchForm, openLive, openResults, removeForm, setHistoryClass, setMonSection, setResultsTab, setSort, setTableClass,
  toggleMonMenu, useMonitor,
} from "./store";

function showMonQr(url: string, school: number | null) {
  showInfo("Ссылка для учеников", (
    <div className="mon-qr">
      <img src={monQrUrl(school, 10)} alt={`QR-код ссылки ${monUrlText(url)}`} width="240" height="240" />
      <b className="mono">{monUrlText(url)}</b>
      <p className="muted">Ссылка постоянная — её можно повесить в кабинете. Пока опроса нет, ученики видят
        «Подожди, учитель скоро начнёт», а после запуска вопросы открываются сами.</p>
    </div>
  ));
}

async function copyMonLink(url: string, school: number | null) {
  try {
    await navigator.clipboard.writeText(url);
    toast("Ссылка скопирована", "success");
  } catch {
    showMonQr(url, school);
  }
}

function MonLink({ shown, school }: { shown: boolean; school: number | null }) {
  const link = useMonitor((s) => s.link);
  return (
    <div className="mon-link" id="monLink">
      {shown && link ? <>
        <span className="caps">Ссылка для учеников</span>
        <span className="mon-url mono">{monUrlText(link.url)}</span>
        <button className="icon-btn boxed" title="Скопировать ссылку" aria-label="Скопировать ссылку" onClick={() => void copyMonLink(link.url, school)}>
          <Icon name="copy" className="ic ic-sm" /></button>
        <button className="icon-btn boxed" title="QR-код ссылки" aria-label="QR-код ссылки" onClick={() => showMonQr(link.url, school)}>
          <Icon name="qr" className="ic ic-sm" /></button>
        <button className="icon-btn boxed" title="Лист с QR для кабинета — А4" aria-label="Лист с QR для кабинета"
                onClick={() => window.open(`${BASE}/monitoring/poster/${school}`, "_blank")}><Icon name="printer" className="ic ic-sm" /></button>
      </> : null}
    </div>
  );
}

/** Раздел работает с одной школой — во «Всех школах» просим выбрать (schoolChooser). */
function SchoolChooser({ state, hint, schools }: { state: PanelState; hint: string; schools: School[] }) {
  if (!schools.length) return <div className="card empty"><Icon name="school" className="ic ic-xl" /><b>Школ пока нет</b></div>;
  return (
    <section className="card school-pick" aria-label="Выбор школы">
      <p className="school-pick-hint"><Icon name="school" /><span>{hint}</span></p>
      <div className="school-pick-grid">{schools.map((s) => {
        const count = sortedClasses(state.classes, s.id).length;
        const what = isKindergarten(s) ? plural(count, "группа", "группы", "групп") : plural(count, "класс", "класса", "классов");
        return (
          <button key={s.id} type="button" className="school-pick-btn" onClick={() => selectSchool(s.id)}>
            <b>{s.name}</b><small>{`${isKindergarten(s) ? "детский сад · " : ""}${count} ${what}`}</small></button>
        );
      })}</div>
    </section>
  );
}

/* ── Главный экран ── */

function OpenCard({ run }: { run: Run }) {
  return (
    <article className="card mon-run">
      <div className="mon-run-main">
        <b>{run.title}</b>
        <span className="muted">{`${monClasses(run)}${run.topic ? ` · «${run.topic}»` : ""}`}</span>
      </div>
      <div className="mon-run-stats">
        <span><b className="num">{run.finished}</b>{` ${answeredWord(run.finished)}`}</span>
        <span className="muted">{monLeft(run)}</span>
      </div>
      <div className="mon-run-acts">
        <button className="btn" onClick={() => openLive(run.id)}><Icon name="maximize" className="ic ic-sm" />Экран для класса</button>
        <button className="btn btn-ghost" onClick={() => void openResults(run.id)}>Итоги</button>
        <button className="btn btn-danger-quiet" onClick={() => closeRun(run.id)}><Icon name="stop" className="ic ic-sm" />Завершить</button>
      </div>
    </article>
  );
}

function RecentRow({ run, admin }: { run: Run; admin: boolean }) {
  return (
    <div className="mon-row">
      <span className="mon-date">{formatDay(run.lesson_date, { year: false })}</span>
      <span className="mon-row-title"><b>{run.title}</b>
        <small className="muted">{`${monClasses(run)}${run.stars ? ` · +${run.stars} ★ за ответы` : ""}${admin ? ` · ${run.owner_name}` : ""}`}</small></span>
      <span className="mon-row-n"><b className="num">{run.finished}</b>{" "}<span className="muted">{answeredWord(run.finished)}</span></span>
      <button className="btn btn-ghost btn-sm" onClick={() => void openResults(run.id)}><Icon name="chart" className="ic ic-sm" />Итоги</button>
    </div>
  );
}

function SetCard({ set }: { set: LibrarySet }) {
  const library = useMonitor((s) => s.library);
  const n = set.questions.length;
  return (
    <article className="card mon-set">
      <div className="mon-set-head"><h3>{set.title}</h3><span className="tag">{`${n} ${questionsWord(n)}`}</span></div>
      <p className="muted">{set.about}</p>
      <ol className="mon-qs">{set.questions.map((id) => {
        const q = library?.questions.find((x) => x.id === id);
        return <li key={id}><span className="mon-std">{q?.std}</span><span>{monShortText(q?.text || "")}</span></li>;
      })}</ol>
      <div className="mon-set-foot">
        <button className="btn btn-link btn-sm" onClick={() => copySetToForms(set.key)} title="Скопировать в «Мои формы», чтобы дописать свои вопросы">
          <Icon name="copy" className="ic ic-sm" />В мои формы</button>
        <span className="grow" />
        <button className="btn" onClick={() => openLaunch(set.key)}><Icon name="play" className="ic ic-sm" />Запустить</button>
      </div>
    </article>
  );
}

function FormCard({ form }: { form: FormBrief }) {
  const menu = `formMenu${form.id}`;
  const open = useNav((s) => s.openWrap === menu);
  const touched = useMonitor((s) => s.menus.includes(menu));
  const when = new Date(form.updated_at * 1000).toLocaleDateString("ru-RU", { day: "numeric", month: "long" });
  return (
    <article className="card mon-set mon-form">
      <div className="mon-set-head"><h3>{form.title}</h3>
        <span className={`tag ${form.kind === "test" ? "tag-star" : ""}`}>{form.kind === "test" ? "тест" : "опрос"}</span></div>
      <p className="muted">{`${form.questions} ${questionsWord(form.questions)} · изменена ${when}`}</p>
      <div className="mon-set-foot">
        <button className="btn" onClick={() => openLaunchForm(form.id)} disabled={!form.questions}
                title={form.questions ? undefined : "Сначала добавьте вопросы"}><Icon name="play" className="ic ic-sm" />Запустить</button>
        <span className="grow" />
        <button className="icon-btn boxed" title="Изменить" aria-label="Изменить форму" onClick={() => void openBuilder(form.id)}>
          <Icon name="pencil" className="ic ic-sm" /></button>
        <div className={`menu-wrap${open ? " open" : ""}`} id={menu}>
          <button className="icon-btn boxed" title="Ещё" aria-label="Ещё действия" aria-expanded={menuExpanded(open, touched)}
                  onClick={() => toggleMonMenu(menu)}><Icon name="more" className="ic ic-sm" /></button>
          <div className="menu right" role="menu">
            <button role="menuitem" onClick={() => copyForm(form.id)}><Icon name="copy" className="ic ic-sm" />Копировать</button>
            <button role="menuitem" onClick={() => formResults(form.id)}><Icon name="chart" className="ic ic-sm" />Результаты</button>
            <div className="menu-sep" />
            <button role="menuitem" className="danger" onClick={() => removeForm(form.id)}><Icon name="trash" className="ic ic-sm" />Удалить…</button>
          </div>
        </div>
      </div>
    </article>
  );
}

function MonHome({ state, school }: { state: PanelState; school: number | null }) {
  const { runs, forms, library, section, historyClass, historyLimit } = useMonitor();
  const { open, recent } = runs;
  const classes = sortedClasses(state.classes, school);
  const admin = isAdmin(state.me);
  return <>
    {open.length ? <><h2 className="eyebrow">Идут сейчас</h2>
      <div className="mon-open">{open.map((run) => <OpenCard key={run.id} run={run} />)}</div></> : null}
    <div className="mon-tabs">
      <div className="seg" role="tablist" aria-label="Наборы и формы">
        <button role="tab" aria-selected={section === "sets"} onClick={() => setMonSection("sets")}>Стандартные наборы</button>
        <button role="tab" aria-selected={section === "forms"} onClick={() => setMonSection("forms")}>{`Мои формы · ${forms.length}`}</button>
      </div>
      <span className="grow" />
      {section === "forms" ? <button className="btn" onClick={newForm}><Icon name="plus" className="ic ic-sm" />Создать форму</button> : null}
    </div>
    {section === "sets" ? <div className="mon-sets">{(library?.sets || []).map((set) => <SetCard key={set.key} set={set} />)}</div>
      : forms.length ? <div className="mon-sets">{forms.map((form) => <FormCard key={form.id} form={form} />)}</div>
      : <div className="card empty mon-forms-empty"><Icon name="pencil" className="ic ic-xl" /><b>Своих форм пока нет</b>
          Создайте опрос или тест с правильными ответами — или скопируйте готовый набор и допишите свои вопросы.
          <button className="btn" onClick={newForm}><Icon name="plus" className="ic ic-sm" />Создать форму</button></div>}
    <div className="mon-history-head">
      <h2 className="eyebrow">Прошедшие опросы</h2>
      {classes.length > 1 ? (
        <select aria-label="Класс" value={historyClass} onChange={(e) => setHistoryClass(e.target.value)}>
          <option value="">Все классы</option>
          {classes.map((c) => <option key={c.id} value={String(c.id)}>{c.name}</option>)}
        </select>
      ) : null}
    </div>
    {recent.length ? <>
      <div className="card mon-recent">{recent.map((run) => <RecentRow key={run.id} run={run} admin={admin} />)}</div>
      {recent.length + open.length >= historyLimit && historyLimit < 200
        ? <button className="btn btn-ghost mon-more" onClick={moreHistory}>Показать ещё</button> : null}
    </> : <p className="muted mon-none">{historyClass ? "У этого класса опросов пока не было."
      : "Здесь появятся проведённые опросы — с итогами по каждому вопросу."}</p>}
  </>;
}

/* ── Итоги ── */

function Bars({ item }: { item: ResultItem }) {
  const n = item.answered;
  return (
    <div className="mon-bars">{(item.options || []).map((o) => {
      const pct = share(o.count, n);
      const marker = item.type === "mood" ? <span className={`mon-face mood-${o.key}`}><FaceArt level={Number(o.key)} /></span>
        : item.type === "light" ? <span className={`mon-lamp ${o.key}`} aria-hidden="true" /> : null;
      return (
        <div key={String(o.key)} className={`mon-bar-row ${item.type === "light" ? `light-${o.key}` : ""}`} role="img"
             aria-label={`${o.label}: ${o.count} (${pct}%)`}>
          <span className="mon-bar-label">{marker}<span>{o.label}</span></span>
          <span className="mon-bar-track"><i style={{ width: `${pct}%` }} /></span>
          <span className="mon-bar-num"><b className="num">{o.count}</b><small>{`${pct}%`}</small></span>
        </div>
      );
    })}</div>
  );
}

function Texts({ item }: { item: ResultItem }) {
  return <>
    {item.type === "single" || item.type === "multi" ? <span className="caps">Свои варианты</span> : null}
    <ul className="mon-texts">{(item.texts || []).map((t, i) => (
      <li key={i}><p>{t.text}</p><small className="muted">{`${t.name} · ${t.class_name}`}</small></li>
    ))}</ul>
  </>;
}

function ResultCard({ item }: { item: ResultItem }) {
  const n = item.answered;
  const max = item.type === "mood" ? 5 : item.scale?.max;
  return (
    <section className="card mon-q">
      <div className="mon-q-head">
        {item.std ? <span className="mon-std">{item.std}</span> : null}
        <span className="caps">{MON_TYPES[item.type] || ""}</span>
        <span className="grow" />
        <span className="muted">{`${n} ${plural(n, "ответ", "ответа", "ответов")}`}</span>
      </div>
      <h3 className="mon-q-text">{item.text}</h3>
      {item.average != null ? <p className="mon-avg">Среднее <b className="num">{item.average.toLocaleString("ru-RU")}</b>{` из ${max}`}</p> : null}
      {item.options && n ? <Bars item={item} /> : null}
      {item.texts ? <Texts item={item} /> : null}
      {!n ? <p className="muted">Пока никто не ответил.</p> : null}
    </section>
  );
}

function MonTable({ r }: { r: Results }) {
  const { sort, tableClass } = useMonitor();
  const classes = tableClasses(r.rows);
  const rows = tableRows(r.rows, tableClass, sort);
  const head = (key: SortKey, label: string) => {
    const on = sort.key === key;
    return (
      <button className={`th-sort ${on ? "on" : ""}`} onClick={() => setSort(nextSort(sort, key))} aria-label={`Сортировать: ${label}`}>
        {label}{on ? <Icon name={sort.dir > 0 ? "chevron-down" : "chevron-right"} className="ic ic-xs" /> : null}</button>
    );
  };
  const hasMood = r.columns.some((c) => c.type === "mood");
  if (!r.rows.length) return <div className="card empty"><Icon name="users" className="ic ic-xl" /><b>Пока никто не ответил</b></div>;
  return <>
    <div className="mon-table-tools">
      {classes.length > 1 ? (
        <select aria-label="Класс" value={tableClass} onChange={(e) => setTableClass(e.target.value)}>
          <option value="">Все классы</option>{classes.map((c) => <option key={c}>{c}</option>)}</select>
      ) : null}
      <span className="muted">{`${rows.length} ${plural(rows.length, "участник", "участника", "участников")}`}</span>
    </div>
    <div className="card mon-table-wrap">
      <table className="mon-table">
        <thead><tr>
          <th>{head("name", "Ученик")}</th><th>{head("class", "Класс")}</th>
          {r.is_test ? <th className="num-col">{head("score", "Баллы")}</th> : null}
          <th>{head("state", "Статус")}</th>
          {r.columns.map((c, i) => (
            <th key={c.id} className="q-col" title={c.text}><span className="mon-std">{c.std || `В${i + 1}`}</span><small>{c.text}</small></th>
          ))}
        </tr></thead>
        <tbody>{rows.map((row) => (
          <tr key={row.id}>
            {/* Имя и пробел — одним текстом, как у старой панели: ширину столбца считают по набранному тексту */}
            <td className="who">{row.guest ? <>{`${row.name} `}<span className="tag" title="Нет в списке класса">гость</span></> : row.name}</td>
            <td>{row.class_name}</td>
            {r.is_test ? <td className="num-col num">{row.score == null ? "—" : `${fmt(row.score)} из ${fmt(r.max_score)}`}</td> : null}
            <td>{row.finished ? <span className="mon-done"><Icon name="check" className="ic ic-xs" />отправлено</span>
              : <span className="muted">не закончено</span>}</td>
            {r.columns.map((c) => {
              const cell = row.answers[c.id];
              if (!cell) return <td key={c.id} className="muted">—</td>;
              const mark = cell.correct === true ? "ok" : cell.correct === false ? "bad" : "";
              return <td key={c.id} className={`${mark} ${cell.text === "скрыто" ? "hidden-cell" : ""}`} title={cell.text}>{cell.text}</td>;
            })}
          </tr>
        ))}</tbody>
      </table>
    </div>
    {hasMood ? <p className="muted mon-note">Настроение в таблице скрыто: по нему видна только общая сводка — так дети отвечают честнее.</p> : null}
  </>;
}

function MonResults({ state, r }: { state: PanelState; r: Results }) {
  const tab = useMonitor((s) => s.tab);
  return <>
    <div className="mon-res-head">
      <button className="btn btn-ghost btn-sm" onClick={backToMon}><Icon name="arrow-left" className="ic ic-sm" />Все опросы</button>
      <div className="mon-res-title">
        <h2>{r.title}</h2>
        <p className="muted">{`${formatDay(r.lesson_date, { weekday: true })} · ${monClasses(r)}${r.topic ? ` · «${r.topic}»` : ""}${
          isAdmin(state.me) ? ` · ${r.owner_name}` : ""}`}</p>
      </div>
      <div className="mon-res-stats">
        <span><b className="num">{r.finished}</b>{` ${answeredWord(r.finished)}`}</span>
        {r.joined > r.finished ? <span className="muted">{`не закончили ${r.joined - r.finished}`}</span> : null}
      </div>
      {r.open ? <>
        <button className="btn btn-ghost" onClick={() => void openResults(r.id, true)}><Icon name="refresh" className="ic ic-sm" />Обновить</button>
        <button className="btn" onClick={() => openLive(r.id)}><Icon name="maximize" className="ic ic-sm" />Экран для класса</button>
      </> : null}
    </div>
    <div className="mon-res-tools">
      <div className="seg" role="tablist" aria-label="Вид итогов">
        <button role="tab" aria-selected={tab === "summary"} onClick={() => setResultsTab("summary")}><Icon name="chart" className="ic ic-sm" />По вопросам</button>
        <button role="tab" aria-selected={tab === "table"} onClick={() => setResultsTab("table")}><Icon name="list" className="ic ic-sm" />{`Ответы участников · ${r.rows.length}`}</button>
      </div>
      <span className="grow" />
      <a className="btn btn-ghost" href={`${BASE}/api/monitoring/runs/${r.id}/export.xlsx`}><Icon name="export" className="ic ic-sm" />Excel</a>
      <button className="btn btn-danger-quiet" onClick={() => deleteRun(r.id)}><Icon name="trash" className="ic ic-sm" />Удалить</button>
    </div>
    {r.goals?.length ? <p className="mon-goals"><span className="caps">Цели урока</span>{r.goals.join(" · ")}</p> : null}
    {tab === "table" ? <MonTable r={r} />
      : <div className="mon-res-grid">{r.results.map((item) => <ResultCard key={item.id} item={item} />)}</div>}
  </>;
}

/* ── Раздел ── */

function Host({ state, school }: { state: PanelState; school: number | null }) {
  const { view, error, loaded, results, resultsLoading, mb } = useMonitor();
  // «Все школы»: ссылка, QR и опросы у каждой школы свои — просим выбрать школу
  if (allSchools(state, school)) {
    return <SchoolChooser state={state} hint="Ссылка для учеников, QR и опросы у каждой школы свои. Выберите школу:"
                          schools={teachSchools(state, school)} />;
  }
  if (school === null) return <div className="card empty"><Icon name="school" className="ic ic-xl" /><b>Школ пока нет</b></div>;
  if (error) return <div className="card empty">{error}</div>;
  if (view === "results") {
    return resultsLoading || !results ? <div className="card empty">Считаем…</div> : <MonResults state={state} r={results} />;
  }
  if (view === "builder" && mb) return <Builder />;
  return loaded ? <MonHome state={state} school={school} /> : null;
}

export function MonitorPage({ active }: { active: boolean }) {
  const { data: state } = useStateQuery();
  const school = useNav((s) => s.school);
  const one = Boolean(state) && school !== null && !allSchools(state, school);
  return (
    <main className={`page${active ? " active" : ""}`} id="page-monitor">
      <div className="page-head">
        <div>
          <h1 className="page-title">Мониторинг</h1>
          <p className="page-sub">Опрос на 1–2 минуты урока: настроение, понимание темы, оценка урока.
            Ученики отвечают по ссылке школы — без входа и пароля.</p>
        </div>
        <MonLink shown={one} school={school} />
      </div>
      <div id="monHost">{state ? <Host state={state} school={school} /> : null}</div>
      <MonitorOverlays school={school} />
    </main>
  );
}

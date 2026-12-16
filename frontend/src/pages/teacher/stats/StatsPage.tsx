/* «Статистика» (#stats): итоги школы за период, звёзды по неделям, классы, «давно без звёзд», рейтинг учеников
   (школа · параллель · класс), учителя. Видна всем ролям панели, каждому — по его школам. Заменяет static/js/stats.js
   и разметку static/teacher.html (строки 433–448). Строки таблиц — те же ячейки по порядку: от них зависят правила
   CSS nth-child на узком экране. */
import { useEffect, useState } from "react";
import { create } from "zustand";
import { fmt, plural } from "../../../shared/lib/words";
import { Icon } from "../../../shared/ui/Icon";
import { WeekBars } from "../../../shared/ui/WeekBars";
import { api, useStateQuery } from "../data/api";
import type { PanelState } from "../data/types";
import { openActivity } from "../journal/actions";
import { avatarUrl, IDLE_LESSONS } from "../journal/logic";
import { schoolOf, useNav } from "../shell/nav";
import { allSchools, scopePerms, staffById } from "../shell/roles";
import { StaffAvatar } from "../shell/Shell";
import { gradeText } from "../lib/grades";

export interface StatsClass {
  id: number; name: string; parallel: number | null; school_id?: number; school?: string; students: number; stars: number; avg: number; lessons: number;
  attendance: number | null; missed: number; planned: number; held: number;
  /** Средняя оценка 1–5 за период; оценок нет — null. */
  grade_avg?: number | null;
}
export interface StatsStudent {
  id: number; name: string; class_id: number; class_name: string; parallel: number | null; school_id?: number | null;
  earned: number; period: number;
  hidden: boolean; idle: boolean; idle_lessons: number; avatar?: { type?: string; value?: string } | null;
}
export interface StatsData {
  /** null — «Все школы»: несколько школ в одном счёте (schools). */
  school_id: number | null;
  schools?: Array<{ id: number; name: string }>;
  totals: { students: number; active: number; awarded: number; spent: number; prizes: number; lessons: number; seen: number;
            attendance: number | null; planned: number; held: number };
  weeks: Array<{ week: string; stars: number }>;
  classes: StatsClass[];
  students: StatsStudent[];
  teachers: Array<{ user_id: number | null; name: string; lessons: number; stars: number }>;
}

/** Рейтинг: school — все ученики показа | one — школа («Все школы») | parallel | class. */
type Scope = "school" | "one" | "parallel" | "class";

interface StatsState {
  days: number | null;
  data: StatsData | null;
  /** Чей счёт в data: id школы или "all". */
  key: number | "all" | null;
  error: string;
  scope: Scope;
  value: number | null;
  rankBy: "earned" | "period";
}

export const useStats = create<StatsState>(() => ({
  days: 30, data: null, key: null, error: "", scope: "school", value: null, rankBy: "earned",
}));

let ticket = 0;

/** Пересчитать: школа или «Все школы» (key "all" — без school_id). */
export async function loadStats(key: number | "all") {
  const mine = ++ticket;
  const { days, data, key: had } = useStats.getState();
  if (!data || had !== key) useStats.setState({ data: null, key: null, error: "" });
  try {
    const params = [key !== "all" ? `school_id=${key}` : "", days ? `days=${days}` : ""].filter(Boolean).join("&");
    const fresh = await api<StatsData>(`/api/stats${params ? `?${params}` : ""}`);
    if (mine !== ticket) return;            // пока считали, выбрали другой период или школу
    // «Параллель» — только у одной школы, «Школа» — только у «Всех школ»
    const { scope } = useStats.getState();
    const reset = (!fresh.school_id && scope === "parallel") || (fresh.school_id && scope === "one");
    useStats.setState({ data: fresh, key, error: "", ...(reset ? { scope: "school" as Scope, value: null } : {}) });
  } catch (error) {
    useStats.setState({ error: (error as Error).message });
  }
}

/** Во «Всех школах» — несколько школ в одном счёте. */
export function statsMulti(d: StatsData): boolean { return !d.school_id; }

/** «5-А» или во «Всех школах» — «5-А · Школа Бек». */
export function statsClassLabel(s: StatsStudent, d: StatsData): string {
  if (!statsMulti(d) || !s.school_id) return s.class_name;
  return `${s.class_name} · ${(d.schools || []).find((x) => x.id === s.school_id)?.name || ""}`;
}

export function periodWord(days: number | null): string {
  return days ? `за ${days} ${plural(days, "день", "дня", "дней")}` : "за всё время";
}

/** Параллели и классы для выбора среза: значение — текущее, если оно есть, иначе первое. */
export function scopeChoice(d: StatsData, scope: Scope, value: number | null) {
  if (scope === "one") {
    const schools = d.schools || [];
    return { options: schools.map((s) => ({ value: s.id, label: s.name })),
             value: schools.some((s) => s.id === value) ? value : schools[0]?.id ?? null };
  }
  if (scope === "parallel") {
    const grades = [...new Set(d.classes.map((c) => c.parallel).filter((g): g is number => Boolean(g)))].sort((a, b) => a - b);
    return { options: grades.map((g) => ({ value: g, label: `${g} параллель` })), value: grades.includes(value!) ? value : grades[0] ?? null };
  }
  if (scope === "class") {
    return { options: d.classes.map((c) => ({ value: c.id, label: c.name })),
             value: d.classes.some((c) => c.id === value) ? value : d.classes[0]?.id ?? null };
  }
  return { options: [], value: null };
}

/** Рейтинг: без скрытых, по срезу, по заработанному за всё время или за период; при равенстве — по имени. */
export function ranking(d: StatsData, scope: Scope, value: number | null, rankBy: "earned" | "period"): StatsStudent[] {
  let list = d.students.filter((s) => !s.hidden);
  if (scope === "one") list = list.filter((s) => s.school_id === value);
  if (scope === "parallel") list = list.filter((s) => s.parallel === value);
  if (scope === "class") list = list.filter((s) => s.class_id === value);
  const key = rankBy === "period" ? "period" : "earned";
  return list.sort((a, b) => b[key] - a[key] || a.name.localeCompare(b.name, "ru"));
}

function ClassTable({ classes, multi }: { classes: StatsClass[]; multi: boolean }) {
  if (!classes.length) return <p className="muted">Классов пока нет.</p>;
  let lastParallel: number | null | undefined;
  let lastSchool: number | undefined;
  return (
    <div className="st-table cls">
      <div className="st-row st-headrow"><span>Класс</span><span className="r">Учеников</span><span className="r">Звёзд</span>
        <span className="r" title="Звёзд в среднем на ученика">В среднем</span><span className="r">Уроков</span>
        <span className="r" title="Проведено уроков из запланированных по расписанию">План</span>
        <span className="r" title="Средняя оценка за уроки, 1–5">Оценка</span>
        <span className="r" title="Доля уроков, на которых ученики были (опоздавшие — были)">Посещ.</span></div>
      {classes.map((c) => {
        // Во «Всех школах» — сначала школа, внутри — параллели
        const schoolHead = multi && c.school_id !== lastSchool
          ? <div className="st-group st-school" key={`s${c.school_id}`}>{c.school || ""}</div> : null;
        if (schoolHead) lastParallel = undefined;
        lastSchool = c.school_id;
        const head = c.parallel !== lastParallel
          ? <div className="st-group" key={`p${c.id}`}>{c.parallel ? `${c.parallel} параллель` : "Без параллели"}</div> : null;
        lastParallel = c.parallel;
        return [
          schoolHead,
          head,
          <div className="st-row" key={c.id}>
            <button className="link" onClick={() => useStats.setState({ scope: "class", value: c.id })}>{c.name}</button>
            <span className="r num">{c.students}</span><span className="r num">{fmt(c.stars)}</span>
            <span className="r num">{c.avg}</span><span className="r num">{String(c.lessons)}</span>
            <span className="r num">{c.planned ? <small title="Проведено по расписанию">{`${c.held} из ${c.planned}`}</small> : <small>—</small>}</span>
            <span className="r num">{gradeText(c.grade_avg)}</span>
            <span className="r num" title={c.missed ? `пропусков: ${c.missed}` : ""}>{c.attendance === null || c.attendance === undefined ? "—" : `${c.attendance}%`}</span>
          </div>,
        ];
      })}
    </div>
  );
}

function IdleList({ students, d }: { students: StatsStudent[]; d: StatsData }) {
  const idle = students.filter((s) => s.idle).sort((a, b) => b.idle_lessons - a.idle_lessons);
  if (!idle.length) return <p className="muted">Все ученики получали звёзды на последних уроках.</p>;
  return <>
    <p className="muted st-note">{`${IDLE_LESSONS} и больше уроков подряд без звёзд. Повод поговорить с учеником — ребёнку эта метка не показывается.`}</p>
    {/* Класс и школа — под именем: длинное название школы не сжимает фамилию */}
    <div className="st-table idle">{idle.slice(0, 12).map((s) => (
      <div className="st-row" key={s.id}>
        <span className="st-idle-who"><button className="link" onClick={() => void openActivity(s.id)}>{s.name}</button>
          <small>{statsClassLabel(s, d)}</small></span>
        <span className="r">{`${s.idle_lessons} ${plural(s.idle_lessons, "урок", "урока", "уроков")}`}</span></div>
    ))}</div>
    {idle.length > 12 ? <p className="muted st-note">{`и ещё ${idle.length - 12}`}</p> : null}
  </>;
}

/** Рейтинг: сколько строк сразу и сколько — по «Показать ещё». */
const RANK_TOP = 10;
const RANK_ALL = 30;

function Ranking({ d, scope, value, rankBy, days }: { d: StatsData; scope: Scope; value: number | null; rankBy: "earned" | "period"; days: number | null }) {
  const list = ranking(d, scope, value, rankBy);
  // Сначала первая десятка: страница не растягивается на пять экранов; остальные — по кнопке
  const [all, setAll] = useState(false);
  if (!list.length) return <p className="muted">Здесь пока никого нет.</p>;
  const limit = all ? RANK_ALL : RANK_TOP;
  const key = rankBy === "period" ? "period" : "earned";
  const max = Math.max(1, list[0][key]);
  const note = rankBy === "earned" ? "Заработано за всё время: потраченные на призы звёзды тоже считаются." : `Заработано ${periodWord(days)}.`;
  return <>
    <div className="st-table rank">{list.slice(0, limit).map((s, i) => (
      <div className="st-row" key={s.id}>
        <span className="num st-place">{i + 1}</span>
        <img src={avatarUrl(s as never)} alt="" loading="lazy" />
        <button className="link" onClick={() => void openActivity(s.id)}>{s.name}</button>
        <span className="muted">{statsClassLabel(s, d)}</span>
        <span className="meter" aria-hidden="true"><i style={{ width: `${Math.round((s[key] / max) * 100)}%` }} /></span>
        <span className="r num">{`${fmt(s[key])} ★`}</span>
      </div>
    ))}</div>
    {list.length > RANK_TOP ? (
      <button type="button" className="btn btn-link btn-sm st-more" aria-expanded={all} onClick={() => setAll(!all)}>
        {all ? "Только первые 10" : `Показать ещё ${Math.min(list.length, RANK_ALL) - RANK_TOP}`}</button>
    ) : null}
    <p className="muted st-note">{all && list.length > RANK_ALL ? `${note} Показаны первые ${RANK_ALL} из ${list.length}.` : note}</p>
  </>;
}

function Report({ state, d }: { state: PanelState; d: StatsData }) {
  const st = useStats();
  const schoolId = useNav((s) => s.school);
  const perms = scopePerms(state, schoolId);
  const t = d.totals;
  const share = t.students ? Math.round((t.active / t.students) * 100) : 0;
  const pw = periodWord(st.days);
  const choice = scopeChoice(d, st.scope, st.value);
  const multi = statsMulti(d);
  return (
    <div id="statsHost">
      <div className="tiles stat-tiles">
        <div className="tile"><span>Учеников</span><b>{fmt(t.students)}</b><small>{`получали звёзды: ${fmt(t.active)} (${share}%)`}</small></div>
        <div className="tile"><span>Начислено звёзд</span><b>{`${fmt(t.awarded)} ★`}</b><small>{pw}</small></div>
        <div className="tile"><span>Потрачено на призы</span><b>{`${fmt(t.spent)} ★`}</b><small>{`выдано призов: ${fmt(t.prizes)}`}</small></div>
        <div className="tile"><span>Уроков со звёздами</span><b>{fmt(t.lessons)}</b><small>{t.planned ? `по расписанию: ${t.held} из ${t.planned}` : "расписание не заполнено"}</small></div>
        <div className="tile"><span>Заходили в кабинет</span><b>{fmt(t.seen)}</b><small>{`учеников ${pw}`}</small></div>
        <div className="tile"><span>Посещаемость</span><b>{t.attendance === null || t.attendance === undefined ? "—" : `${t.attendance}%`}</b>
          <small>{t.attendance === null || t.attendance === undefined ? "уроков не было" : `на уроках ${pw}`}</small></div>
      </div>

      <section className="card stat-card">
        <h2 className="eyebrow">Звёзды по неделям</h2>
        <WeekBars weeks={d.weeks} tall />
      </section>

      <div className="stat-cols">
        <section className="card stat-card">
          <h2 className="eyebrow">{multi ? "Классы по школам" : "Классы"}</h2>
          <ClassTable classes={d.classes} multi={multi} />
        </section>
        <section className="card stat-card">
          <h2 className="eyebrow">Давно без звёзд</h2>
          <IdleList students={d.students} d={d} />
        </section>
      </div>

      <section className="card stat-card">
        <div className="stat-head">
          <h2 className="eyebrow">Рейтинг учеников</h2>
          <div className="seg" role="radiogroup" aria-label="Уровень">
            {(multi ? [["school", "Все школы"], ["one", "Школа"], ["class", "Класс"]] as const
              : [["school", "Школа"], ["parallel", "Параллель"], ["class", "Класс"]] as const).map(([k, n]) => (
              <button key={k} role="radio" aria-checked={st.scope === k} onClick={() => useStats.setState({ scope: k, value: null })}>{n}</button>
            ))}
          </div>
          {st.scope === "school" ? null : st.scope === "class" && multi ? (
            <select aria-label="Класс" value={choice.value ?? ""} onChange={(e) => useStats.setState({ value: parseInt(e.target.value) })}>
              {(d.schools || []).map((s) => (
                <optgroup key={s.id} label={s.name}>
                  {d.classes.filter((c) => c.school_id === s.id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </optgroup>
              ))}
            </select>
          ) : (
            <select aria-label={st.scope === "one" ? "Школа" : st.scope === "parallel" ? "Параллель" : "Класс"} value={choice.value ?? ""}
                    onChange={(e) => useStats.setState({ value: parseInt(e.target.value) })}>
              {choice.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          )}
          <div className="seg" role="radiogroup" aria-label="Считать">
            <button role="radio" aria-checked={st.rankBy === "earned"} onClick={() => useStats.setState({ rankBy: "earned" })}>Всё время</button>
            <button role="radio" aria-checked={st.rankBy === "period"} onClick={() => useStats.setState({ rankBy: "period" })}>{st.days ? `${st.days} дн.` : "Период"}</button>
          </div>
        </div>
        <Ranking d={d} scope={st.scope} value={choice.value} rankBy={st.rankBy} days={st.days} />
      </section>

      {d.teachers.length && (perms.admin || perms.manages) ? (
        <section className="card stat-card">
          <h2 className="eyebrow">Учителя</h2>
          <div className="st-table">
            <div className="st-row st-headrow"><span>Учитель</span><span className="r">Уроков</span><span className="r">Звёзд</span></div>
            {d.teachers.map((row, i) => (
              <div className="st-row" key={i}><span className="st-who">{row.user_id
                ? <StaffAvatar user={staffById(state, row.user_id) || { id: 0, role: "", name: row.name }} className="sm" /> : null}{row.name || "не указан"}</span>
                <span className="r num">{row.lessons}</span><span className="r num">{fmt(row.stars)}</span></div>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}

export function StatsPage({ active }: { active: boolean }) {
  const { data: state } = useStateQuery();
  const schoolId = useNav((s) => s.school);
  const visit = useNav((s) => s.visits.stats || 0);
  const st = useStats();
  // Каждый заход, смена школы или периода и новый снимок, пока раздел открыт, — пересчитать
  const all = allSchools(state, schoolId);
  const key: number | "all" | null = schoolId ?? (all ? "all" : null);     // «Все школы» — без school_id
  useEffect(() => { if (active && state && key !== null) void loadStats(key); }, [active, visit, key, st.days, state]);
  const className = `page${active ? " active" : ""}`;
  const count = st.data?.schools?.length || 0;
  return (
    <main className={className} id="page-stats">
      <div className="page-head">
        <div>
          <h1 className="page-title">Статистика</h1>
          <p className="page-sub" id="statsSub">{st.data && state ? (statsMulti(st.data)
            ? `Все школы · ${count} ${plural(count, "школа", "школы", "школ")} · ${periodWord(st.days)}`
            : `${schoolOf(state, st.data.school_id)?.name || ""} · ${periodWord(st.days)}`) : "Звёзды, уроки и активность учеников школы."}</p>
        </div>
        <div className="seg" role="radiogroup" aria-label="Период" id="statsPeriod">
          {([[7, "7 дней"], [30, "30 дней"], [90, "90 дней"], [null, "Всё время"]] as const).map(([days, label]) => (
            <button key={label} role="radio" data-days={days ?? ""} aria-checked={st.days === days}
                    onClick={() => useStats.setState({ days })}>{label}</button>
          ))}
        </div>
      </div>
      {!state ? <div id="statsHost" />
        : key === null ? <div id="statsHost"><div className="card empty"><Icon name="school" className="ic ic-xl" /><b>Школ пока нет</b></div></div>
        : st.error ? <div id="statsHost"><div className="card empty">{st.error}</div></div>
        : !st.data || st.key !== key ? <div id="statsHost"><div className="card empty">Считаем…</div></div>
        : <Report state={state} d={st.data} />}
    </main>
  );
}

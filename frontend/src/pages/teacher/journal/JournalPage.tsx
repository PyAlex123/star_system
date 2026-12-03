/* Журнал (#journal): «Сегодня» — плитки уроков и классов, журнал класса или общего урока. Разметка —
   static/teacher.html (строки 199–311); связи с каркасом — wiring.ts, состояние — store.ts. */
import { useStateQuery } from "../data/api";
import { useNav } from "../shell/nav";
import { scopePerms } from "../shell/roles";
import { JournalHead } from "./Head";
import { JournalHome } from "./Home";
import { JournalClass } from "./Sheet";
import { useJournal } from "./store";

export function JournalPage({ active }: { active: boolean }) {
  const { data: state } = useStateQuery();
  const view = useJournal((s) => s.view);
  const school = useNav((s) => s.school);
  const className = `page${active ? " active" : ""}`;
  if (!state) return <main className={className} id="page-journal" />;
  const inClass = view === "class" && state.classes.some((c) => c.id === useJournal.getState().classId);
  const rewards = scopePerms(state, school).rewards;
  return (
    <main className={className} id="page-journal">
      <JournalHead state={state} rewards={rewards} />
      <JournalHome state={state} hidden={inClass} />
      <JournalClass state={state} hidden={!inClass} />
    </main>
  );
}

/* «Призы» (#prizes): витрина школы (общие и от администрации школы), покупки учеников «Ждут выдачи», окно приза
   с фотографией. Заменяет renderPrizeScope, orderRow, renderOrdersPanel (витрина), cancelOrder, renderPrizes,
   окно приза (renderPrizePhotoPreview … savePrize), togglePrize, removePrize из static/js/teacher.js (2000–2306)
   и разметку static/teacher.html (314–331, 716–772). */
import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { create } from "zustand";
import { assetUrl } from "../../../shared/api/base";
import { fmt, quoted } from "../../../shared/lib/words";
import { cssToken } from "../../../shared/theme/theme";
import { Icon } from "../../../shared/ui/Icon";
import { Modal } from "../../../shared/ui/Modal";
import { toast } from "../../../shared/ui/Toast";
import { api, reloadState, useStateQuery } from "../data/api";
import type { Order, PanelState, Prize } from "../data/types";
import { CATEGORY_NAMES, orderAgo, schoolOrders, schoolPrizes } from "../lib/orders";
import { issueOrder } from "../journal/actions";
import { avatarUrl } from "../journal/logic";
import { confirmAction } from "../shell/dialogs";
import { schoolOf, useNav } from "../shell/nav";
import { allSchools, canEditPrize, isAdmin, manageSchools, scopePerms, type Perms } from "../shell/roles";

const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

type Scope = "all" | "common" | "school";

export const usePrizes = create<{ scope: Scope; editing: { id: number | null } | null }>(() => ({ scope: "all", editing: null }));

/** Призы витрины по переключателю «Все / Общие / Только …». */
export function scopedPrizes(all: Prize[], scope: Scope): Prize[] {
  return all.filter((p) => scope === "all" || (scope === "common" ? !p.school_id : Boolean(p.school_id)));
}

/** Пустая витрина: заголовок и подсказка. many — «Все школы». */
export function emptyShowcase(all: Prize[], scope: Scope, canAdd: boolean, many = false): { title: string; hint: string } {
  return {
    title: all.length ? (scope === "school" ? (many ? "У школ своих призов пока нет" : "У этой школы своих призов пока нет")
      : "Общих призов пока нет") : "Призов пока нет",
    hint: scope === "school" && canAdd ? "Добавьте приз — его увидят только дети этой школы." : "",
  };
}

/* ── Покупки учеников ── */

function cancelOrder(order: Order, state: PanelState) {
  const student = state.students.find((s) => s.id === order.student_id);
  let reason = "";
  confirmAction("Отменить покупку?", <>
    {`${student?.name || "Ученику"} вернутся `}<b>{`${fmt(order.cost)} ★`}</b>{` за ${quoted(order.prize_name || "")}, запись покупки исчезнет из истории.`}
    <label className="field ord-reason"><span className="field-label">Причина — ученик её увидит</span>
      <input type="text" id="cancelReason" maxLength={200} placeholder="Например: приз закончился" onChange={(e) => { reason = e.target.value; }} /></label>
  </>, async () => {
    await api(`/api/orders/${order.id}/cancel`, { method: "POST", json: { reason } });
    await reloadState();
    toast(`Покупка отменена — ${fmt(order.cost)} ★ вернулись ученику`, "success");
  }, "Отменить покупку");
}

function OrderRow({ state, order, open, many }: { state: PanelState; order: Order; open: boolean; many: boolean }) {
  const student = state.students.find((s) => s.id === order.student_id);
  const klass = state.classes.find((c) => c.id === student?.class_id);
  // Во «Всех школах» — и школа ученика
  const cls = [klass?.name || "", many ? schoolOf(state, klass?.school_id ?? null)?.name || "" : ""].filter(Boolean).join(" · ");
  const name = student?.name || "Ученик";
  return (
    <div className="ord-line">
      <img className="av-sm" src={avatarUrl(student)} alt="" loading="lazy" />
      <span className="ord-who"><b>{name}</b><small>{`${cls} · ${orderAgo(order.created_at)}`}</small></span>
      <span className="ord-prize"><Icon name="gift" className="ic ic-sm" /><span>{order.prize_name}</span></span>
      <span className="pill-star"><Icon name="star" /><b>{fmt(order.cost)}</b></span>
      {open ? (
        <span className="ord-acts">
          <button className="btn btn-sm" onClick={() => void issueOrder(order.id)}><Icon name="check" className="ic ic-sm" />Выдан</button>
          <button className="btn btn-ghost btn-sm" onClick={() => cancelOrder(order, state)} aria-label={`Отменить покупку: ${name}, ${order.prize_name}`}>Отменить…</button>
        </span>
      ) : order.status === "issued" ? <span className="ord-tag ok"><Icon name="check" className="ic ic-xs" />{`выдан · ${order.closed_by_name || ""}`}</span>
        : order.status === "cancelled" ? <span className="ord-tag off"><Icon name="refresh" className="ic ic-xs" />{`отменена, звёзды вернулись${order.cancel_reason ? ` · ${order.cancel_reason}` : ""}`}</span>
        : null}
    </div>
  );
}

function OrdersPanel({ state, school, perms }: { state: PanelState; school: number | null; perms: Perms }) {
  const many = allSchools(state, school);
  const waiting = schoolOrders(state, school, "waiting");
  const closed = schoolOrders(state, school).filter((o) => o.status !== "waiting").slice(0, 20);
  const hidden = !perms.rewards || !perms.teaches || (!waiting.length && !closed.length);
  return (
    <section className="orders-panel editor-only" id="ordersPanel" aria-labelledby="ordersPanelTitle" hidden={hidden}>
      {hidden ? null : <>
        <h2 className="caps ord-title" id="ordersPanelTitle">{`Ждут выдачи · ${waiting.length}`}</h2>
        <p className="page-sub">Ученики купили сами — звёзды уже списаны. Отдайте приз и нажмите «Выдан»; если приза нет — «Отменить», звёзды вернутся.</p>
        {waiting.length ? <div className="card ord-list">{waiting.map((o) => <OrderRow key={o.id} state={state} order={o} open many={many} />)}</div>
          : <p className="muted ord-empty">Сейчас никто не ждёт приза.</p>}
        {closed.length ? (
          <details className="ord-done"><summary>{`Недавно выданы и отменены · ${closed.length}`}</summary>
            <div className="card ord-list">{closed.map((o) => <OrderRow key={o.id} state={state} order={o} open={false} many={many} />)}</div></details>
        ) : null}
      </>}
    </section>
  );
}

/* ── Витрина ── */

function PrizePhoto({ src }: { src: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <span className="no-photo"><Icon name="gift" className="ic ic-xl" /></span>;
  return <img src={assetUrl(src)} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} />;
}

async function togglePrize(prize: Prize) {
  try {
    await api(`/api/prizes/${prize.id}`, { method: "PATCH", json: { active: prize.active === false } });
    await reloadState();
  } catch (error) {
    toast((error as Error).message, "error");
  }
}

function removePrize(prize: Prize) {
  confirmAction(`Удалить приз ${quoted(prize.name || "")}?`,
    "Он исчезнет из витрины у всех детей. Если приз временно закончился — лучше скрыть его.",
    async () => {
      await api(`/api/prizes/${prize.id}`, { method: "DELETE" });
      await reloadState();
      toast("Приз удалён", "success");
    }, "Удалить");
}

function PrizeCard({ state, prize, many }: { state: PanelState; prize: Prize; many: boolean }) {
  const hidden = prize.active === false;
  return (
    <article className={`prize-card ${hidden ? "off" : ""}`}>
      <div className={`cat-band cat-${prize.category || "small"}`} aria-hidden="true" />
      <div className="prize-photo">
        {prize.image ? <PrizePhoto key={prize.image} src={prize.image} /> : <span className="no-photo"><Icon name="gift" className="ic ic-xl" /></span>}
        <span className="price-badge"><Icon name="star" /><b>{prize.cost}</b></span>
        {hidden ? <span className="hidden-badge"><Icon name="eye-off" />Скрыт от детей</span> : null}
        {prize.school_id ? <span className="from-badge"><Icon name="school" />{many
          ? schoolOf(state, prize.school_id)?.name || "от администрации школы" : "от администрации школы"}</span> : null}
        {canEditPrize(state.me, prize) ? (
          <div className="prize-acts">
            <button onClick={() => usePrizes.setState({ editing: { id: prize.id } })} aria-label={`Изменить: ${prize.name}`} title="Изменить"><Icon name="pencil" /></button>
            <button onClick={() => void togglePrize(prize)} aria-label={hidden ? "Показать детям" : "Скрыть от детей"}
                    title={hidden ? "Показать детям" : "Скрыть от детей"}><Icon name={hidden ? "eye" : "eye-off"} /></button>
            <button className="danger" onClick={() => removePrize(prize)} aria-label={`Удалить: ${prize.name}`} title="Удалить"><Icon name="trash" /></button>
          </div>
        ) : null}
      </div>
      <div className="prize-body">
        <h3>{prize.name}</h3>
        <p>{prize.desc || ""}</p>
        <span className="prize-cat">{CATEGORY_NAMES[prize.category || ""] || ""}</span>
      </div>
    </article>
  );
}

/* ── Окно приза ── */

/** Тело запроса сохранения: те же поля и порядок, что у старой панели. */
export function prizePayload(fields: { name: string; cost: string; desc: string; category: string }, owner: Record<string, number | null>, isNew: boolean) {
  const payload = { name: fields.name.trim(), cost: parseInt(fields.cost) || 1, desc: fields.desc.trim(), category: fields.category };
  return isNew ? { ...payload, active: true, ...owner } : { ...payload, ...owner };
}

function PrizeModal({ state, school }: { state: PanelState; school: number | null }) {
  const editing = usePrizes((s) => s.editing);
  const scope = usePrizes((s) => s.scope);
  const admin = isAdmin(state.me);
  const prize = editing?.id ? (state.prizes || []).find((p) => p.id === editing.id) || null : null;
  const [owner, setOwner] = useState("");
  const [desc, setDesc] = useState("");
  const [category, setCategory] = useState("small");
  const [photo, setPhoto] = useState<{ file: File | null; url: string; cleared: boolean }>({ file: null, url: "", cleared: false });
  // Руководство нескольких школ во «Всех школах» выбирает школу нового приза
  const managed = manageSchools(state, school).filter((s) => scopePerms(state, s.id).rewards);
  const pick = admin || (!prize && allSchools(state, school) && managed.length >= 2);
  const name = useRef<HTMLInputElement>(null);
  const cost = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!editing) return;
    // По умолчанию — общий; из фильтра «Только этой школы» — приз выбранной школы
    const own = prize ? prize.school_id : scope === "school" ? school : null;
    setOwner(admin ? (own ? String(own) : "") : String(managed[0]?.id ?? ""));
    setDesc((prize?.desc || "").slice(0, 60));
    setCategory(prize?.category || "small");
    setPhoto({ file: null, url: "", cleared: false });
  }, [editing]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { if (photo.url) URL.revokeObjectURL(photo.url); }, [photo.url]);
  const close = () => usePrizes.setState({ editing: null });
  // Чей приз: в окне — выбранный; иначе приз — своей школы (во «Всех школах» — единственной, где руковожу)
  const ownerId = pick ? Number(owner) || null : prize ? prize.school_id ?? null : school ?? managed[0]?.id ?? null;
  const ownerName = schoolOf(state, ownerId)?.name || "";
  const preview = photo.url || (photo.cleared ? "" : assetUrl(prize?.image || ""));
  const ratio = cssToken("--photo-ar").replace(/\s/g, "").replace("/", ":") || "4:3";

  function stage(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > MAX_PHOTO_BYTES) { toast("Файл больше 5 МБ — выберите фото поменьше", "error"); return; }
    setPhoto({ file, url: URL.createObjectURL(file), cleared: false });
  }

  async function save() {
    const fields = { name: name.current!.value, cost: cost.current!.value, desc, category };
    if (!fields.name.trim()) { toast("Введите название приза", "error"); return; }
    // Чей приз: администратор выбирает в окне; администрация школы — для своей школы
    const own: Record<string, number | null> = admin || !prize ? { school_id: ownerId } : {};
    try {
      let id = prize?.id ?? null;
      if (prize) {
        await api(`/api/prizes/${prize.id}`, { method: "PATCH", json: prizePayload(fields, own, false) });
      } else {
        id = (await api<{ prize: { id: number } }>("/api/prizes", { method: "POST", json: prizePayload(fields, own, true) })).prize.id;
      }
      if (photo.file) {
        toast("Загружаем фотографию…");
        const form = new FormData();
        form.append("file", photo.file);
        await api(`/api/prizes/${id}/photo`, { method: "POST", body: form });
      } else if (photo.cleared && prize) {
        await api(`/api/prizes/${prize.id}/photo`, { method: "DELETE" });
      }
      close();
      await reloadState();
      toast("Приз сохранён — дети увидят его в витрине", "success");
    } catch (error) {
      toast((error as Error).message, "error");
    }
  }

  return (
    <Modal open={Boolean(editing)} onClose={close} id="modalPrize" style={{ maxWidth: 560 }} labelledBy="prizeModalTitle">
      <div>
        <div className="modal-title" id="prizeModalTitle">{prize ? "Изменить приз" : "Новый приз"}</div>
        <p className="modal-sub" id="prizeModalSub">{ownerId
          ? `Приз школы «${ownerName}»: его увидят только дети этой школы, с пометкой «от администрации школы».`
          : "Общий приз: его видят дети всех школ."}</p>
      </div>
      <div className="field" id="prizeSchoolField" hidden={!pick}>
        <label htmlFor="prizeSchool">Для кого приз</label>
        <select id="prizeSchool" value={owner} onChange={(e) => setOwner(e.target.value)}>
          {admin ? <>
            <option value="">Все школы — общий приз</option>
            {state.schools.map((s) => <option key={s.id} value={String(s.id)}>{`${s.name}${s.rewards === false ? " (без системы наград)" : ""}`}</option>)}
          </> : pick ? managed.map((s) => <option key={s.id} value={String(s.id)}>{s.name}</option>) : null}
        </select>
      </div>
      <div className="prize-form-row">
        <div className="field">
          <label htmlFor="prizeName">Название</label>
          <input type="text" id="prizeName" placeholder="Набор «Знаток»" defaultValue={prize?.name || ""} ref={name} />
        </div>
        <div className="field">
          <label htmlFor="prizeCost">Цена</label>
          <span className="with-star"><input type="number" id="prizeCost" min="1" defaultValue={String(prize?.cost || 30)} inputMode="numeric" ref={cost} />
            <Icon name="star" className="ic ic-star" decorative={false} /></span>
        </div>
      </div>
      <div className="field">
        <label htmlFor="prizeDesc" className="split">Короткое описание<span className="muted" id="prizeDescLen">{`${desc.length} / 60`}</span></label>
        <input type="text" id="prizeDesc" maxLength={60} placeholder="320 электронных схем" value={desc} onChange={(e) => setDesc(e.target.value)} />
      </div>
      <div className="field">
        <span className="field-label">Категория</span>
        <div className="seg seg-fill" role="radiogroup" aria-label="Категория" id="prizeCategory">
          {([["small", "Небольшой"], ["medium", "Средний"], ["large", "Большой"]] as const).map(([cat, label]) => (
            <button key={cat} type="button" role="radio" data-cat={cat} aria-checked={category === cat} onClick={() => setCategory(cat)}>{label}</button>
          ))}
        </div>
      </div>
      <div className="field">
        <span className="field-label">Фотография</span>
        <div className="photo-field">
          <div className="photo-preview" id="prizePhotoPreview">
            {preview ? <img src={preview} alt="Превью фото приза" />
              : <span className="no-photo"><Icon name="image" className="ic ic-lg" />{`нет фото · ${ratio}`}</span>}
          </div>
          <div className="photo-side">
            <div className="row">
              <label className="btn btn-ghost btn-md">
                <Icon name="camera" className="ic ic-sm" decorative={false} />Выбрать файл
                <input type="file" id="prizePhotoPick" accept="image/jpeg,image/png,image/webp" hidden onChange={stage} />
              </label>
              <button type="button" className="btn btn-quiet btn-md" id="prizePhotoClear" hidden={!preview}
                      onClick={() => setPhoto({ file: null, url: "", cleared: true })}>
                <Icon name="close" className="ic ic-sm" decorative={false} />Убрать
              </button>
            </div>
            <p className="field-hint">JPG, PNG или WEBP, до 5 МБ.<br />Лучше всего — снимок реального приза.</p>
          </div>
        </div>
      </div>
      <div className="modal-actions ruled">
        <button className="btn btn-ghost" onClick={close}>Отмена</button>
        <button className="btn" onClick={() => void save()}>Сохранить</button>
      </div>
    </Modal>
  );
}

/* ── Страница ── */

export function PrizesPage({ active }: { active: boolean }) {
  const { data: state } = useStateQuery();
  const schoolId = useNav((s) => s.school);
  const scope = usePrizes((s) => s.scope);
  const className = `page${active ? " active" : ""}`;
  const head = (
    <div className="page-head">
      <div>
        <h1 className="page-title">Витрина призов</h1>
        <p className="page-sub admin-only">Эти призы видят дети в своём кабинете. Скрытые — видите только вы.
          Призы с пометкой «от администрации школы» добавила администрация и видят только дети этой школы.</p>
        <p className="page-sub teacher-only">Эти призы видят дети. Выдать приз — кнопка с подарком в строке ученика.</p>
        <p className="page-sub sadmin-only">Добавляйте призы от своей школы — дети увидят их с пометкой «от администрации школы».
          Общие призы меняет администратор системы.</p>
      </div>
      <button className="btn prize-editor" onClick={() => usePrizes.setState({ editing: { id: null } })}>
        <Icon name="plus" decorative={false} />Добавить приз
      </button>
    </div>
  );
  if (!state) {
    return (
      <main className={className} id="page-prizes">
        {head}
        <section className="orders-panel editor-only" id="ordersPanel" aria-labelledby="ordersPanelTitle" hidden />
        <div className="seg prize-scope" id="prizeScope" role="radiogroup" aria-label="Какие призы показать" />
        <div className="prize-grid" id="prizeGrid" />
      </main>
    );
  }
  const school = schoolOf(state, schoolId);
  const perms = scopePerms(state, schoolId);
  const many = allSchools(state, schoolId);
  const all = schoolPrizes(state, schoolId);
  const own = all.filter((p) => p.school_id).length;
  const scopes: Array<[Scope, string, number]> = [["all", "Все", all.length], ["common", "Общие", all.length - own],
    ["school", many ? "От школ" : school ? `Только «${school.name}»` : "Только этой школы", own]];
  const prizes = scopedPrizes(all, scope);
  const empty = emptyShowcase(all, scope, perms.admin || perms.manages, many);
  return (
    <main className={className} id="page-prizes">
      {head}
      <OrdersPanel state={state} school={schoolId} perms={perms} />
      <div className="seg prize-scope" id="prizeScope" role="radiogroup" aria-label="Какие призы показать">
        {scopes.map(([key, label, count]) => (
          <button key={key} type="button" role="radio" aria-checked={scope === key} onClick={() => usePrizes.setState({ scope: key })}>
            <span className="ps-label">{label}</span><span className="ps-count">{count}</span></button>
        ))}
      </div>
      <div className="prize-grid" id="prizeGrid">
        {prizes.length ? prizes.map((p) => <PrizeCard key={p.id} state={state} prize={p} many={many} />) : (
          <div className="card empty" style={{ gridColumn: "1/-1" }}><Icon name="gift" className="ic ic-xl" /><b>{empty.title}</b>{empty.hint}</div>
        )}
      </div>
      <PrizeModal state={state} school={schoolId} />
    </main>
  );
}


/* Окно сотрудника (#modalUser): новый сотрудник или правка — имя, логин, телефон, пароль, должности по школам,
   отметки в боте и ставка, вход в Telegram-бот. Заменяет openUser, renderUserPosts, toggleUserPost, saveUser из
   static/js/teacher.js (строки 2846–2945) и разметку static/teacher.html (1117–1168). */
import { useState } from "react";
import { Modal } from "../../../shared/ui/Modal";
import { useStateQuery } from "../data/api";
import type { PanelState } from "../data/types";
import { useNav } from "../shell/nav";
import { isOwner, POSTS, POSTS_SHORT } from "../shell/roles";
import { StaffAvatar } from "../shell/Shell";
import { dropUserPhoto, StaffPasswordBox, UserTelegram } from "./bits";
import { closeUser, saveUser, togglePost, useUsers } from "./store";

/** Должности по школам: в каждой строке школы — переключатели (окно сотрудника и страница сотрудника). */
export function PostsEditor({ id, state, posts, onToggle }: {
  id: string; state: PanelState; posts: Record<string, string[]>; onToggle: (school: number, post: string) => void;
}) {
  return (
    <div className="post-list" id={id}>
      {state.schools.length ? state.schools.map((s) => {
        const mine = posts[String(s.id)] || [];
        return (
          <div key={s.id} className="post-row">
            <span className="post-school" title={s.name}>{s.name}</span>
            <div className="post-chips" role="group" aria-label={`Должности: ${s.name}`}>
              {Object.keys(POSTS).map((post) => (
                <button key={post} type="button" aria-pressed={mine.includes(post)} title={POSTS[post]}
                        onClick={() => onToggle(s.id, post)}>{POSTS_SHORT[post]}</button>
              ))}
            </div>
          </div>
        );
      }) : <span className="muted">Сначала добавьте школу</span>}
    </div>
  );
}

function UserBody({ state, id, preset }: { state: PanelState; id: number | null; preset: { school: number; post: string } | null }) {
  const user = id ? (state.users || []).find((u) => u.id === id) || null : null;
  // Новый — сотрудник или администратор (права как у суперадмина); администраторов заводит только суперадмин
  const [kind, setKind] = useState<"staff" | "admin">("staff");
  const admin = user ? user.role === "superadmin" : kind === "admin";
  const [name, setName] = useState(user?.name || "");
  const [login, setLogin] = useState(user?.login || "");
  const [phone, setPhone] = useState(user?.phone || "");
  const [password, setPassword] = useState("");
  const [tracked, setTracked] = useState(Boolean(user?.checkin_tracked));
  const [rate, setRate] = useState(String(user?.hourly_rate ?? ""));
  const [posts, setPosts] = useState<Record<string, string[]>>(() => {
    if (user) return { ...user.posts };
    const school = preset?.school || useNav.getState().school;
    return school ? { [String(school)]: [preset?.post || "teacher"] } : {};
  });
  const teaches = Object.values(posts).some((list) => list.includes("teacher"));
  return <>
    <div>
      <div className="modal-title" id="userModalTitle">{user ? user.name : admin ? "Новый администратор" : "Новый сотрудник"}</div>
      <p className="modal-sub">{admin
        ? "Все школы и все разделы, как у суперадмина. Администраторов заводит и меняет только суперадмин."
        : "Сотрудник войдёт на сайт по логину и паролю и увидит только школы, где у него есть должность."}</p>
    </div>
    {!user && isOwner(state.me) ? (
      <div className="seg seg-2" id="userKind" role="radiogroup" aria-label="Кого добавить">
        <button type="button" role="radio" aria-checked={kind === "staff"} onClick={() => setKind("staff")}>Сотрудник</button>
        <button type="button" role="radio" aria-checked={kind === "admin"} onClick={() => setKind("admin")}>Администратор</button>
      </div>
    ) : null}
    <div className="field">
      <label htmlFor="userName">Имя</label>
      <input type="text" id="userName" placeholder="Иванова Марина Сергеевна" value={name} onChange={(e) => setName(e.target.value)} />
    </div>
    <div className="field">
      <label htmlFor="userLogin">Логин</label>
      <input type="text" id="userLogin" className="input-mono" placeholder="ivanova" autoCapitalize="none" spellCheck={false}
             disabled={Boolean(user)} value={login} onChange={(e) => setLogin(e.target.value)} />
    </div>
    <div className="field">
      <label htmlFor="userPhone">Телефон</label>
      <input type="tel" id="userPhone" placeholder="+998 90 123-45-67" maxLength={30} autoComplete="off" value={phone}
             onChange={(e) => setPhone(e.target.value)} />
      <p className="field-hint">Видят сам сотрудник и администратор. Можно оставить пустым.</p>
    </div>
    <div className="field" id="userPassInfo" hidden={!user || Boolean(user.owner)}>
      <span className="field-label">Пароль</span>
      <div id="userPassBox">{user && !user.owner ? <>
        <StaffPasswordBox user={user} beforeReset={closeUser} />
        {user.avatar?.type === "photo"
          ? <button className="btn btn-quiet btn-sm user-photo-drop" onClick={() => void dropUserPhoto(user.id)}><StaffAvatar user={user} />Убрать фото сотрудника</button>
          : null}
      </> : null}</div>
    </div>
    <div className="field" id="userPasswordField" hidden={Boolean(user)}>
      <label htmlFor="userPassword">Пароль</label>
      <input type="text" id="userPassword" className="input-mono" placeholder="пусто — придумаем сами" autoComplete="off"
             value={password} onChange={(e) => setPassword(e.target.value)} />
    </div>
    <div className="field" id="userPostsField" hidden={admin}>
      <span className="field-label">Должности в школах</span>
      <PostsEditor id="userPosts" state={state} posts={posts} onToggle={(school, post) => setPosts(togglePost(posts, school, post))} />
      <p className="field-hint">Можно несколько: завуч, который ведёт уроки, — «завуч» и «учитель».
        Директор и завучи меняют оформление школы, добавляют призы школы, печатают карточки и правят
        расписание. Учитель ведёт журнал и выдаёт звёзды.</p>
    </div>
    <div className="user-checkin" id="userCheckinField" hidden={user ? !admin && !teaches : admin || !teaches}>
      <span className="field-label">Отметки в Telegram</span>
      <label className="check"><input type="checkbox" id="userTracked" checked={tracked} onChange={(e) => setTracked(e.target.checked)} />
        <span>{"Отмечается в боте "}<span className="muted">— геолокация и кругляшок на уроках</span></span></label>
      <div className="field">
        <label htmlFor="userRate">Ставка, сум в час</label>
        <input type="text" id="userRate" inputMode="numeric" autoComplete="off" placeholder="пусто — в отчёте только часы"
               value={rate} onChange={(e) => setRate(e.target.value)} />
      </div>
    </div>
    {/* Код для бота, QR и карточка — у каждого сотрудника, как у ученика */}
    <div className="user-tg" id="userTelegram" hidden={!user}>{user ? <UserTelegram user={user} bot={state.bot_username} /> : null}</div>
    <div className="modal-actions">
      <button className="btn btn-ghost" onClick={closeUser}>Отмена</button>
      <button className="btn" onClick={() => void saveUser({ name, login, phone, password, posts, tracked, rate, admin: !user && admin })}>Сохранить</button>
    </div>
  </>;
}

export function UserModal() {
  const { data: state } = useStateQuery();
  const modal = useUsers((s) => s.modal);
  return (
    <Modal open={Boolean(modal && state)} onClose={closeUser} id="modalUser" style={{ maxWidth: 460 }} role={null}>
      {modal && state ? <UserBody state={state} id={modal.id} preset={modal.preset} /> : null}
    </Modal>
  );
}

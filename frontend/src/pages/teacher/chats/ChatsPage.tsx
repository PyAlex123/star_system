/* «Сообщения» (#chats): переписка сотрудников — общая группа, группы школ, личные чаты. Текст сообщений — только как
   текст: ссылки в HTML не превращаются. Заменяет chatAvatar, chatMessageHtml, chatFeedHtml, renderChatList,
   renderChatHead, renderChatFeed, renderChatPeople (static/js/chats.js, строки 60–104, 160–255, 405–417) и разметку
   static/teacher.html (строки 496–546, 1084–1097). */
import { useEffect, useLayoutEffect, useState } from "react";
import { assetUrl } from "../../../shared/api/base";
import { initials, plural } from "../../../shared/lib/words";
import { Icon } from "../../../shared/ui/Icon";
import { Modal } from "../../../shared/ui/Modal";
import { useStateQuery } from "../data/api";
import { onChatTick } from "../shell/badges";
import { useNav } from "../shell/nav";
import { CHAT_TABS, chatFeedItems, chatFilter, chatPreview, chatTime, type Chat, type ChatMessage } from "./logic";
import {
  applyScrollPlan, bindChatDom, chatTickFast, clearChatImage, closeChat, closeChatNew, currentChat, deleteChatMessage,
  growChatInput, keepChatBottom, loadChats, onChatFile, onChatScroll, openChat, openChatNew, openDirect, pickChatImage,
  sendChatMessage, setChatQuery, setChatTab, showChats, useChats,
} from "./store";

/** Кружок: фото или инициалы; у группы — значок. */
export function ChatAvatar({ chat }: { chat: Pick<Chat, "kind" | "title" | "photo"> }) {
  if (chat.kind === "all") return <span className="chat-av group" aria-hidden="true"><Icon name="users" className="ic ic-sm" /></span>;
  if (chat.kind === "school") return <span className="chat-av group" aria-hidden="true"><Icon name="school" className="ic ic-sm" /></span>;
  return chat.photo
    ? <img className="chat-av" src={assetUrl(chat.photo)} alt="" loading="lazy" />
    : <span className="chat-av" aria-hidden="true">{initials(chat.title)}</span>;
}

/** Одно сообщение. Переносы строк — стилем (white-space: pre-wrap). */
export function ChatMessageView({ m, myId, group = false, author = true }: { m: ChatMessage; myId: number | null | undefined; group?: boolean; author?: boolean }) {
  const mine = m.author_id === myId;
  const time = <span className="chat-time">{chatTime(m.created_at)}</span>;
  if (m.deleted) {
    return (
      <div className={`chat-msg ${mine ? "mine" : ""}`} data-id={m.id}>
        <div className="chat-bubble deleted"><span className="chat-text">Сообщение удалено</span>{time}</div></div>
    );
  }
  return (
    <div className={`chat-msg ${mine ? "mine" : ""}`} data-id={m.id}>
      <div className="chat-bubble">
        {group && !mine && author ? <span className="chat-author">{m.author_name || "Сотрудник"}</span> : null}
        {m.image ? <a className="chat-img-link" href={assetUrl(m.image)} target="_blank" rel="noopener">
          <img className="chat-img" src={assetUrl(m.image)} alt="Картинка" onLoad={keepChatBottom} /></a> : null}
        {m.body ? <span className="chat-text">{m.body}</span> : null}
        <span className="chat-meta">{m.can_delete ? <button type="button" className="chat-del" title="Удалить" aria-label="Удалить сообщение"
          onClick={() => deleteChatMessage(m.id)}><Icon name="trash" className="ic ic-sm" /></button> : null}{time}</span>
      </div>
    </div>
  );
}

/** Лента: разделители по датам и подряд идущие сообщения одного автора — без повторного имени. */
export function ChatFeed({ messages, myId, group, now }: { messages: ChatMessage[]; myId: number | null | undefined; group: boolean; now: Date }) {
  return <>{chatFeedItems(messages, now).flatMap(({ message, day, author }) => [
    day ? <div key={`d${message.id}`} className="chat-day"><span>{day}</span></div> : null,
    <ChatMessageView key={message.id} m={message} myId={myId} group={group} author={author} />,
  ])}</>;
}

function ChatListView({ myId }: { myId: number | undefined }) {
  const { list, listError, tab, query, open } = useChats();
  if (!list) {
    return <div className="chat-list" id="chatList">{listError
      ? <p className="home-empty"><Icon name="warning" />{listError}</p> : <p className="home-empty">Загружаем…</p>}</div>;
  }
  const chats = chatFilter(list.chats, tab, query);
  return (
    <div className="chat-list" id="chatList">
      {chats.length ? chats.map((c, i) => (
        <button key={`${c.id}-${i}`} type="button" className={`chat-item ${c.id === open ? "on" : ""}`} onClick={() => void openChat(c.id)}
                aria-current={c.id === open ? "true" : undefined}>
          <ChatAvatar chat={c} />
          <span className="chat-item-main">
            <span className="chat-item-top"><b>{c.title}</b>{c.last ? <small>{chatTime(c.last.created_at)}</small> : null}</span>
            <span className="chat-item-bottom"><small>{chatPreview(c.last, myId) || (c.kind === "direct" ? "Напишите первым"
              : `${c.members} ${plural(c.members || 0, "участник", "участника", "участников")}`)}</small>
              {c.unread ? <span className="nav-count" aria-label={`Непрочитанных: ${c.unread}`}>{c.unread > 99 ? "99+" : c.unread}</span> : null}</span>
          </span>
        </button>
      )) : <p className="home-empty">{query.trim() ? "Ничего не нашлось" : tab === "unread" ? "Непрочитанных нет" : "Чатов пока нет"}</p>}
    </div>
  );
}

function ChatPane({ myId }: { myId: number | undefined }) {
  const s = useChats();
  const chat = currentChat(s);
  const [shown, setShown] = useState<Chat | null>(chat);
  // Чат пропал из списка — шапка остаётся прежней (как раньше: renderChatHead ничего не трогал)
  useEffect(() => { if (chat) setShown(chat); }, [chat]);
  const head = chat || shown;
  useLayoutEffect(() => { applyScrollPlan(); }, [s.msgs, s.more, s.feed]);
  let feed;
  if (s.feed === "loading") feed = <p className="home-empty">Загружаем…</p>;
  else if (typeof s.feed === "object") feed = <p className="home-empty"><Icon name="warning" />{s.feed.error}</p>;
  else {
    feed = <>
      {s.more ? <p className="chat-older">Прокрутите вверх — загрузим раньше</p> : null}
      {s.msgs.length ? <ChatFeed messages={s.msgs} myId={myId} group={chat ? chat.kind !== "direct" : true} now={new Date()} />
        : <p className="home-empty chat-first">Сообщений пока нет — напишите первым</p>}
    </>;
  }
  return (
    <section className="chat-main" aria-label="Переписка">
      <div className="chat-empty" id="chatEmpty" hidden={s.open !== null}>
        <Icon name="message" className="ic ic-xl" decorative={false} />
        <span>Выберите чат слева или начните личный</span>
      </div>
      <div className="chat-pane" id="chatPane" hidden={s.open === null}>
        <header className="chat-head">
          <button type="button" className="icon-btn chat-back" onClick={closeChat} aria-label="Назад к чатам">
            <Icon name="arrow-left" decorative={false} /></button>
          <span id="chatHeadAv">{head ? <ChatAvatar chat={head} /> : null}</span>
          <div className="chat-head-text"><b id="chatTitle">{head?.title}</b><small id="chatSub">{head ? (head.kind === "direct" ? "личный чат"
            : `${head.members} ${plural(head.members || 0, "участник", "участника", "участников")}`) : null}</small></div>
        </header>
        <div className="chat-feed" id="chatFeed" ref={(el) => bindChatDom({ feed: el })} onScroll={() => void onChatScroll()} role="log" aria-live="polite">
          {feed}
        </div>
        <div className="chat-attach" id="chatAttach" hidden={!s.image}>
          <Icon name="image" className="ic ic-sm" decorative={false} /><span id="chatAttachName">{s.image?.name}</span>
          <button type="button" className="icon-btn" onClick={clearChatImage} aria-label="Убрать картинку" title="Убрать картинку">
            <Icon name="close" className="ic ic-sm" decorative={false} /></button>
        </div>
        <div className="chat-compose">
          <button type="button" className="icon-btn boxed" onClick={pickChatImage} title="Добавить картинку" aria-label="Добавить картинку">
            <Icon name="image" className="ic ic-sm" decorative={false} /></button>
          <input type="file" id="chatFile" accept="image/*" hidden ref={(el) => bindChatDom({ file: el })} onChange={onChatFile} />
          <textarea id="chatInput" rows={1} maxLength={2000} placeholder="Сообщение" aria-label="Сообщение" ref={(el) => bindChatDom({ input: el })}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void sendChatMessage(); }
                    }} onInput={growChatInput} />
          <button type="button" className="btn" id="chatSend" disabled={s.sending} onClick={() => void sendChatMessage()} aria-label="Отправить">
            <Icon name="send" className="ic ic-sm" decorative={false} /><span>Отправить</span></button>
        </div>
        <p className="chat-hint">Enter — отправить, Shift+Enter — новая строка</p>
      </div>
    </section>
  );
}

function ChatNewModal() {
  const open = useChats((s) => s.newOpen);
  const list = useChats((s) => s.list);
  const [needle, setNeedle] = useState("");
  useEffect(() => { if (open) setNeedle(""); }, [open]);
  const query = needle.trim().toLowerCase();
  const people = (list?.colleagues || []).filter((u) => !query || u.name.toLowerCase().includes(query));
  return (
    <Modal open={open} onClose={closeChatNew} id="modalChatNew" style={{ maxWidth: 440 }} labelledBy="chatNewTitle">
      <div>
        <div className="modal-title" id="chatNewTitle">Новый личный чат</div>
        <p className="modal-sub">С учителем или руководством центра. Если чат уже есть — откроется он.</p>
      </div>
      <input type="search" id="chatPeopleSearch" placeholder="Найти сотрудника" autoComplete="off" aria-label="Поиск сотрудника"
             value={needle} onChange={(e) => setNeedle(e.target.value)} />
      <div className="chat-people" id="chatPeople">
        {people.length ? people.map((u) => (
          <button key={u.id} type="button" className="chat-person" onClick={() => void openDirect(u.id)}>
            <ChatAvatar chat={{ kind: "direct", title: u.name, photo: u.photo }} />
            <span className="chat-item-main"><b>{u.name}</b><small>{`${u.admin ? "руководство центра" : "учитель"}${u.chat_id ? " · уже есть чат" : ""}`}</small></span>
          </button>
        )) : <p className="field-hint">{query ? "Никого не нашли" : "Коллег в чатах пока нет"}</p>}
      </div>
      <div className="modal-actions">
        <button className="btn btn-ghost" onClick={closeChatNew}>Закрыть</button>
      </div>
    </Modal>
  );
}

export function ChatsPage({ active }: { active: boolean }) {
  const { data: state } = useStateQuery();
  const visit = useNav((s) => s.visits.chats || 0);
  const open = useChats((s) => s.open);
  const tab = useChats((s) => s.tab);
  const query = useChats((s) => s.query);
  // Каждый заход: список и, если был открыт, тот же чат
  useEffect(() => { if (active && state) void showChats(); }, [active, visit, Boolean(state)]);
  // Раз в 20 секунд, пока раздел открыт, — список (значок обновится с ним); раз в 4 — новые сообщения открытого чата
  useEffect(() => onChatTick(() => void loadChats()), []);
  useEffect(() => {
    const timer = setInterval(() => void chatTickFast(), 4000);
    return () => clearInterval(timer);
  }, []);
  const className = `page${active ? " active" : ""}${open !== null ? " in-chat" : ""}`;
  return (
    <main className={className} id="page-chats">
      <div className="page-head">
        <div>
          <h1 className="page-title">Сообщения</h1>
          <p className="page-sub">Переписка учителей и руководства центра. Ученики и родители сюда не попадают.</p>
        </div>
      </div>
      <div className="card chat-shell">
        <aside className="chat-side" aria-label="Чаты">
          <div className="chat-side-top">
            <input type="search" id="chatSearch" placeholder="Найти чат" autoComplete="off" aria-label="Поиск чата" value={query}
                   onChange={(e) => setChatQuery(e.target.value)} />
            <button type="button" className="icon-btn boxed" title="Новый личный чат" aria-label="Новый личный чат" onClick={openChatNew}>
              <Icon name="plus" className="ic ic-sm" decorative={false} /></button>
          </div>
          <div className="seg chat-tabs" id="chatTabs" role="radiogroup" aria-label="Какие чаты">
            {CHAT_TABS.map(([value, label]) => (
              <button key={value} type="button" role="radio" aria-checked={value === tab} onClick={() => setChatTab(value)}>{label}</button>
            ))}
          </div>
          <ChatListView myId={state?.me?.id} />
        </aside>
        <ChatPane myId={state?.me?.id} />
      </div>
      <ChatNewModal />
    </main>
  );
}

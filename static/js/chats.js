/* «Сообщения» (#chats): переписка сотрудников — общая группа, группы школ, личные чаты.
   Сервер — /api/chats (backend/routers/chats.py), правила — backend/desk/chat.py; ТЗ — MDs/08-teacher-desk.md §7.
   Обновление опросом: открытый чат — раз в 4 с, список и значок — раз в 20 с; на скрытой вкладке опрос стоит.
   Текст сообщений — только как текст (escapeHtml): ссылки в HTML не превращаются. */

const CHAT_TABS = [["all", "Все"], ["unread", "Непрочитанные"], ["direct", "Личные"], ["groups", "Группы"]];
const CHAT_MONTHS = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа",
                     "сентября", "октября", "ноября", "декабря"];
const CHAT_BODY_MAX = 2000;
const CHAT_IMAGE_MAX = 5 * 1024 * 1024;

let chatList = null;              // { chats, colleagues, unread } — ответ /api/chats
let chatTab = "all";
let chatQuery = "";
let chatOpen = null;              // id открытого чата
let chatMsgs = [];                // сообщения открытого чата по возрастанию
let chatMore = false;             // есть ли сообщения старше первого
let chatLoadingOlder = false;
let chatStick = true;             // лента «прилипла» к низу: догрузившаяся картинка не уводит от новых сообщений
let chatAutoAt = 0;               // когда страница сама прокрутила ленту (такие события прокрутки — не читателя)
let chatPolling = false;
let chatImage = null;             // выбранная картинка (File)
let chatSending = false;
let chatCount = 0;                // непрочитанные — для значка

/* ── Чистые помощники (проверяются в tests/test_frontend.py) ── */

/** «15:04» по местным часам; ts — секунды UTC. */
function chatTime(ts) {
  const d = new Date(ts * 1000);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** Разделитель по датам: «Сегодня», «Вчера», «26 ноября» (другой год — с годом). */
function chatDayLabel(ts, now) {
  const d = new Date(ts * 1000);
  const day = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diff = Math.round((today - day) / 86400000);
  if (diff === 0) return "Сегодня";
  if (diff === 1) return "Вчера";
  const label = `${d.getDate()} ${CHAT_MONTHS[d.getMonth()]}`;
  return d.getFullYear() === now.getFullYear() ? label : `${label} ${d.getFullYear()}`;
}

/** Строка последнего сообщения в списке: «Вы: …», «Петрова Анна: …», «Картинка», «Сообщение удалено». */
function chatPreview(last, myId) {
  if (!last) return "";
  const text = last.deleted ? "Сообщение удалено" : (last.body || "").replace(/\s+/g, " ").trim() || (last.image ? "Картинка" : "");
  const who = last.author_id === myId ? "Вы" : last.author_name;
  return who ? `${who}: ${text}` : text;
}

/** Чаты вкладки и поиска (по названию). */
function chatFilter(chats, tab, query) {
  const needle = String(query || "").trim().toLowerCase();
  return (chats || []).filter((c) =>
    (tab === "unread" ? c.unread > 0 : tab === "direct" ? c.kind === "direct" : tab === "groups" ? c.kind !== "direct" : true)
    && (!needle || String(c.title).toLowerCase().includes(needle)));
}

/** Кружок: фото или инициалы; у группы — значок. */
function chatAvatar(chat) {
  if (chat.kind === "all") return `<span class="chat-av group" aria-hidden="true">${icon("users", "ic ic-sm")}</span>`;
  if (chat.kind === "school") return `<span class="chat-av group" aria-hidden="true">${icon("school", "ic ic-sm")}</span>`;
  return chat.photo
    ? `<img class="chat-av" src="${escapeHtml(assetUrl(chat.photo))}" alt="" loading="lazy">`
    : `<span class="chat-av" aria-hidden="true">${escapeHtml(initials(chat.title))}</span>`;
}

/** Одно сообщение. Текст — только через escapeHtml; переносы строк — стилем (white-space: pre-wrap). */
function chatMessageHtml(m, myId, { group = false, author = true } = {}) {
  const mine = m.author_id === myId;
  const time = `<span class="chat-time">${chatTime(m.created_at)}</span>`;
  if (m.deleted) {
    return `<div class="chat-msg ${mine ? "mine" : ""}" data-id="${m.id}">
      <div class="chat-bubble deleted"><span class="chat-text">Сообщение удалено</span>${time}</div></div>`;
  }
  const who = group && !mine && author ? `<span class="chat-author">${escapeHtml(m.author_name || "Сотрудник")}</span>` : "";
  const image = m.image ? `<a class="chat-img-link" href="${escapeHtml(assetUrl(m.image))}" target="_blank" rel="noopener">
      <img class="chat-img" src="${escapeHtml(assetUrl(m.image))}" alt="Картинка" onload="keepChatBottom()"></a>` : "";
  const text = m.body ? `<span class="chat-text">${escapeHtml(m.body)}</span>` : "";
  const del = m.can_delete ? `<button type="button" class="chat-del" title="Удалить" aria-label="Удалить сообщение"
      onclick="deleteChatMessage(${m.id})">${icon("trash", "ic ic-sm")}</button>` : "";
  return `<div class="chat-msg ${mine ? "mine" : ""}" data-id="${m.id}">
    <div class="chat-bubble">${who}${image}${text}<span class="chat-meta">${del}${time}</span></div></div>`;
}

/** Лента: разделители по датам и подряд идущие сообщения одного автора — без повторного имени. */
function chatFeedHtml(messages, myId, group, now) {
  let day = "", prev = null;
  return messages.map((m) => {
    const label = chatDayLabel(m.created_at, now);
    const head = label !== day ? `<div class="chat-day"><span>${escapeHtml(label)}</span></div>` : "";
    const author = Boolean(head) || !prev || prev.author_id !== m.author_id || m.created_at - prev.created_at > 600;
    day = label;
    prev = m;
    return head + chatMessageHtml(m, myId, { group, author });
  }).join("");
}

/* ── Значок и опрос ─────────────────────────────────────────── */

function setChatCount(count) {
  chatCount = count || 0;
  const text = chatCount > 99 ? "99+" : String(chatCount);
  for (const el of document.querySelectorAll("[data-chat-count]")) {
    el.textContent = text;
    el.hidden = !chatCount;
  }
  if (typeof syncMoreCount === "function") syncMoreCount();
}

async function refreshChatBadge() {
  if (!canDesk(state.me)) return;
  try {
    setChatCount((await api("/api/chats/unread")).count);
  } catch { /* значок подождёт до следующего раза */ }
}

/** Раз в 20 секунд: список (если раздел открыт) или только значок. */
function chatTickSlow() {
  if (document.hidden || !canDesk(state.me)) return;
  if (currentPage() === "chats") loadChats();
  else refreshChatBadge();
}

/** Раз в 4 секунды: новые сообщения открытого чата. */
async function chatTickFast() {
  if (document.hidden || chatPolling || chatOpen === null || currentPage() !== "chats") return;
  chatPolling = true;
  try {
    await fetchNewMessages();
  } finally {
    chatPolling = false;
  }
}

/* ── Список ─────────────────────────────────────────────────── */

async function loadChats() {
  if (!canDesk(state.me)) return;
  try {
    chatList = await api("/api/chats");
  } catch (error) {
    if (!chatList) $("chatList").innerHTML = `<p class="home-empty">${icon("warning")}${escapeHtml(error.message)}</p>`;
    return;
  }
  setChatCount(chatList.unread);
  renderChatList();
  if (chatOpen !== null) renderChatHead();
}

function setChatTab(tab) {
  chatTab = tab;
  renderChatList();
}

function onChatSearch() {
  chatQuery = $("chatSearch").value;
  renderChatList();
}

function renderChatList() {
  $("chatTabs").innerHTML = CHAT_TABS.map(([tab, label]) =>
    `<button type="button" role="radio" aria-checked="${tab === chatTab}" onclick="setChatTab('${tab}')">${label}</button>`).join("");
  if (!chatList) {
    $("chatList").innerHTML = `<p class="home-empty">Загружаем…</p>`;
    return;
  }
  const me = state.me?.id;
  const list = chatFilter(chatList.chats, chatTab, chatQuery);
  $("chatList").innerHTML = list.length ? list.map((c) => `
    <button type="button" class="chat-item ${c.id === chatOpen ? "on" : ""}" onclick="openChat(${c.id})"
      ${c.id === chatOpen ? 'aria-current="true"' : ""}>
      ${chatAvatar(c)}
      <span class="chat-item-main">
        <span class="chat-item-top"><b>${escapeHtml(c.title)}</b>${c.last ? `<small>${chatTime(c.last.created_at)}</small>` : ""}</span>
        <span class="chat-item-bottom"><small>${escapeHtml(chatPreview(c.last, me) || (c.kind === "direct" ? "Напишите первым" : `${c.members} ${plural(c.members, "участник", "участника", "участников")}`))}</small>
          ${c.unread ? `<span class="nav-count" aria-label="Непрочитанных: ${c.unread}">${c.unread > 99 ? "99+" : c.unread}</span>` : ""}</span>
      </span>
    </button>`).join("")
    : `<p class="home-empty">${chatQuery.trim() ? "Ничего не нашлось" : chatTab === "unread" ? "Непрочитанных нет" : "Чатов пока нет"}</p>`;
}

/* ── Переписка ──────────────────────────────────────────────── */

function currentChat() {
  return chatList?.chats.find((c) => c.id === chatOpen) || null;
}

async function openChat(id) {
  if (chatOpen !== id) {
    chatOpen = id;
    chatMsgs = [];
    chatMore = false;
    clearChatImage();
    $("chatInput").value = "";
  }
  $("page-chats").classList.add("in-chat");
  renderChatHead();
  renderChatList();
  $("chatFeed").innerHTML = `<p class="home-empty">Загружаем…</p>`;
  try {
    const data = await api(`/api/chats/${id}/messages`);
    if (chatOpen !== id) return;
    chatMsgs = data.messages;
    chatMore = data.more;
  } catch (error) {
    $("chatFeed").innerHTML = `<p class="home-empty">${icon("warning")}${escapeHtml(error.message)}</p>`;
    if (error.status === 404) { closeChat(); loadChats(); }
    return;
  }
  renderChatFeed(true);
  markChatRead();
  if (window.matchMedia("(min-width: 701px)").matches) $("chatInput").focus();
}

/** Телефон: из переписки — назад к списку. */
function closeChat() {
  chatOpen = null;
  chatMsgs = [];
  $("page-chats").classList.remove("in-chat");
  renderChatHead();
  renderChatList();
}

function renderChatHead() {
  const chat = currentChat();
  $("chatEmpty").hidden = chatOpen !== null;
  $("chatPane").hidden = chatOpen === null;
  if (!chat) return;
  $("chatHeadAv").innerHTML = chatAvatar(chat);
  $("chatTitle").textContent = chat.title;
  $("chatSub").textContent = chat.kind === "direct" ? "личный чат"
    : `${chat.members} ${plural(chat.members, "участник", "участника", "участников")}`;
}

function renderChatFeed(toBottom = false) {
  const feed = $("chatFeed");
  const chat = currentChat();
  const nearBottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 80;
  feed.innerHTML = (chatMore ? `<p class="chat-older">Прокрутите вверх — загрузим раньше</p>` : "") +
    (chatMsgs.length ? chatFeedHtml(chatMsgs, state.me?.id, chat ? chat.kind !== "direct" : true, new Date())
      : `<p class="home-empty chat-first">Сообщений пока нет — напишите первым</p>`);
  if (toBottom || nearBottom) scrollChatDown();
}

function scrollChatDown() {
  const feed = $("chatFeed");
  chatAutoAt = Date.now();
  chatStick = true;
  feed.scrollTop = feed.scrollHeight;
}

/** Картинка догрузилась — если читали внизу, остаёмся внизу. */
function keepChatBottom() {
  if (chatStick && $("chatFeed")) scrollChatDown();
}

/** Прокрутили к началу — догружаем старые, место прокрутки сохраняем. */
async function onChatScroll() {
  const feed = $("chatFeed");
  if (Date.now() - chatAutoAt > 500) chatStick = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 80;
  if (feed.scrollTop > 80 || !chatMore || chatLoadingOlder || !chatMsgs.length) return;
  chatLoadingOlder = true;
  const id = chatOpen;
  try {
    const data = await api(`/api/chats/${id}/messages?before=${chatMsgs[0].id}`);
    if (chatOpen !== id) return;
    const height = feed.scrollHeight;
    chatMsgs = [...data.messages, ...chatMsgs];
    chatMore = data.more;
    renderChatFeed();
    feed.scrollTop = feed.scrollHeight - height + feed.scrollTop;
  } catch { /* попробуем при следующей прокрутке */ } finally {
    chatLoadingOlder = false;
  }
}

async function fetchNewMessages() {
  const id = chatOpen;
  const last = chatMsgs.length ? chatMsgs[chatMsgs.length - 1].id : 0;
  let data;
  try {
    data = await api(`/api/chats/${id}/messages?after=${last}`);
  } catch (error) {
    if (error.status === 404 && chatOpen === id) { closeChat(); loadChats(); }
    return;
  }
  if (chatOpen !== id || !data.messages.length) return;
  const known = new Set(chatMsgs.map((m) => m.id));
  const fresh = data.messages.filter((m) => !known.has(m.id));
  if (!fresh.length) return;
  chatMsgs = [...chatMsgs, ...fresh];
  renderChatFeed();
  markChatRead();
}

/** Прочитано до последнего сообщения — и в списке, и на значке. */
async function markChatRead() {
  const chat = currentChat();
  if (!chat || !chatMsgs.length || document.hidden) return;
  const last = chatMsgs[chatMsgs.length - 1].id;
  if (chat.read_id >= last && !chat.unread) return;
  try {
    await api(`/api/chats/${chat.id}/read`, { method: "POST", json: { last_id: last } });
  } catch {
    return;
  }
  chatList.unread = Math.max(0, chatList.unread - chat.unread);
  chat.unread = 0;
  chat.read_id = last;
  setChatCount(chatList.unread);
  renderChatList();
}

/* ── Отправка ───────────────────────────────────────────────── */

function onChatKey(event) {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    sendChatMessage();
  }
}

/** Поле растёт до пяти строк. */
function growChatInput() {
  const input = $("chatInput");
  input.style.height = "auto";
  input.style.height = `${Math.min(input.scrollHeight, 132)}px`;
}

function pickChatImage() {
  $("chatFile").click();
}

function onChatFile() {
  const file = $("chatFile").files[0];
  if (!file) return;
  if (file.size > CHAT_IMAGE_MAX) {
    $("chatFile").value = "";
    return toast("Картинка больше 5 МБ — уменьшите её", "error");
  }
  chatImage = file;
  $("chatAttach").hidden = false;
  $("chatAttachName").textContent = file.name;
}

function clearChatImage() {
  chatImage = null;
  if ($("chatFile")) $("chatFile").value = "";
  if ($("chatAttach")) $("chatAttach").hidden = true;
}

async function sendChatMessage() {
  const input = $("chatInput");
  const body = input.value.trim();
  if ((!body && !chatImage) || chatSending || chatOpen === null) return;
  if (body.length > CHAT_BODY_MAX) return toast(`Сообщение длиннее ${CHAT_BODY_MAX} знаков — разделите его`, "error");
  const form = new FormData();
  form.append("body", body);
  if (chatImage) form.append("image", chatImage);
  chatSending = true;
  $("chatSend").disabled = true;
  const id = chatOpen;
  try {
    const data = await api(`/api/chats/${id}/messages`, { method: "POST", body: form });
    input.value = "";
    growChatInput();
    clearChatImage();
    if (chatOpen === id && !chatMsgs.some((m) => m.id === data.message.id)) {
      chatMsgs.push(data.message);
      renderChatFeed(true);
    }
    const chat = currentChat();
    if (chat) { chat.last = data.message; chat.read_id = data.message.id; }
    chatList.chats.sort((a, b) => (b.last?.created_at || 0) - (a.last?.created_at || 0));
    renderChatList();
  } catch (error) {
    toast(error.message, "error");
  } finally {
    chatSending = false;
    $("chatSend").disabled = false;
    input.focus();
  }
}

function deleteChatMessage(messageId) {
  const id = chatOpen;
  confirmAction("Удалить сообщение?", "Вместо него у всех будет строка «Сообщение удалено».", async () => {
    await api(`/api/chats/${id}/messages/${messageId}`, { method: "DELETE" });
    const m = chatMsgs.find((x) => x.id === messageId);
    if (m) Object.assign(m, { deleted: true, body: "", image: null, can_delete: false });
    renderChatFeed();
    loadChats();
  }, "Удалить");
}

/* ── Новый личный чат ───────────────────────────────────────── */

function openChatNew() {
  $("chatPeopleSearch").value = "";
  renderChatPeople();
  openModal("modalChatNew");
}

function renderChatPeople() {
  const needle = $("chatPeopleSearch").value.trim().toLowerCase();
  const people = (chatList?.colleagues || []).filter((u) => !needle || u.name.toLowerCase().includes(needle));
  $("chatPeople").innerHTML = people.length ? people.map((u) => `
    <button type="button" class="chat-person" onclick="openDirect(${u.id})">
      ${chatAvatar({ kind: "direct", title: u.name, photo: u.photo })}
      <span class="chat-item-main"><b>${escapeHtml(u.name)}</b><small>${u.admin ? "руководство центра" : "учитель"}${u.chat_id ? " · уже есть чат" : ""}</small></span>
    </button>`).join("")
    : `<p class="field-hint">${needle ? "Никого не нашли" : "Коллег в чатах пока нет"}</p>`;
}

async function openDirect(userId) {
  try {
    const data = await api("/api/chats/direct", { method: "POST", json: { user_id: userId } });
    closeModal("modalChatNew");
    await loadChats();
    if (!currentChat() && chatList) {
      chatList.chats.unshift({ ...data.chat, members: 2, unread: 0, read_id: 0, last: null });
      renderChatList();
    }
    openChat(data.chat.id);
  } catch (error) {
    toast(error.message, "error");
  }
}

/** Раздел открыт: список и, на компьютере, последний открытый чат. */
async function showChats() {
  renderChatList();
  renderChatHead();
  await loadChats();
  if (chatOpen !== null && currentChat()) openChat(chatOpen);
  else if (chatOpen !== null) closeChat();
}

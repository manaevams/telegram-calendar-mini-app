import "./styles.css";

import { api, demoMode, type Bootstrap, type MeetingRequest, type Slot } from "./api";
import { prepareTelegram } from "./telegram";

type Screen = "home" | "book" | "requests" | "admin" | "success";

interface State {
  bootstrap: Bootstrap | undefined;
  date: string;
  duration: number;
  error: string | undefined;
  loading: boolean;
  requests: MeetingRequest[];
  screen: Screen;
  selected: Slot | undefined;
  slots: Slot[];
}

const appRoot = document.querySelector<HTMLDivElement>("#app");
if (appRoot === null) throw new Error("App root not found");
const root: HTMLDivElement = appRoot;

const today = new Date().toISOString().slice(0, 10);
const state: State = {
  bootstrap: undefined,
  date: today,
  duration: 30,
  error: undefined,
  loading: true,
  requests: [],
  screen: "home",
  selected: undefined,
  slots: [],
};

const dateTimeFormat = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  month: "short",
});

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function formText(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
}

function toast(message: string): void {
  const element = document.querySelector<HTMLDivElement>("#toast");
  if (element === null) return;
  element.textContent = message;
  element.classList.add("show");
  window.setTimeout(() => element.classList.remove("show"), 2400);
}

function statusLabel(status: MeetingRequest["status"]): string {
  return {
    APPROVED: "Подтверждена",
    CANCELLED: "Отменена",
    DRAFT: "Черновик",
    EXPIRED: "Истекла",
    PENDING: "На согласовании",
    REJECTED: "Отклонена",
    RESCHEDULED: "Перенесена",
    SLOT_CONFLICT: "Время занято",
  }[status];
}

function requestCard(request: MeetingRequest, admin = false): string {
  const actions =
    admin && request.status === "PENDING"
      ? `<div class="card-actions"><button class="button small" data-approve="${request.id}">Подтвердить</button><button class="button small ghost danger" data-reject="${request.id}">Отклонить</button></div>`
      : request.googleMeetUrl !== null
        ? `<a class="meet-link" href="${escapeHtml(request.googleMeetUrl)}" target="_blank" rel="noreferrer">Открыть Google Meet →</a>`
        : "";
  return `<article class="request-card">
    <div class="request-top"><span class="status ${request.status.toLowerCase()}">${statusLabel(request.status)}</span><span class="request-id">#${request.id}</span></div>
    <h3>${escapeHtml(request.subject)}</h3>
    <p class="request-time">${dateTimeFormat.format(new Date(request.startsAtUtc))} · ${request.durationMinutes} мин</p>
    <p class="muted">${escapeHtml(request.guestEmail)}</p>${actions}
  </article>`;
}

function shell(content: string): string {
  const user = state.bootstrap?.user.displayName ?? "";
  return `<main class="app-shell">
    <header class="topbar"><div class="logo">M</div><div><span class="eyebrow">MINI APP</span><strong>Встречи</strong></div><span class="avatar">${escapeHtml(user.slice(0, 1) || "М")}</span></header>
    ${demoMode ? '<div class="demo-badge">Демо-режим · данные сохраняются до обновления страницы</div>' : ""}
    ${content}
    <nav class="bottom-nav">
      <button data-nav="home" class="${state.screen === "home" ? "active" : ""}"><span>⌂</span>Главная</button>
      <button data-nav="book" class="${state.screen === "book" ? "active" : ""}"><span>＋</span>Записаться</button>
      <button data-nav="requests" class="${state.screen === "requests" ? "active" : ""}"><span>▤</span>Заявки</button>
    </nav>
  </main>`;
}

function homeView(): string {
  const admin = state.bootstrap?.capabilities.canViewAdminQueue === true;
  return `<section class="page home">
    <div class="welcome"><span class="eyebrow light">ДОБРО ПОЖАЛОВАТЬ</span><h1>Здравствуйте, ${escapeHtml(state.bootstrap?.user.displayName ?? "гость")}!</h1><p>Выберите удобное время для онлайн-встречи — это займёт пару минут.</p></div>
    <div class="quick-grid">
      <button class="quick-card primary" data-nav="book"><span class="quick-icon">↗</span><strong>Записаться</strong><small>Выбрать дату и время</small></button>
      <button class="quick-card" data-nav="requests"><span class="quick-icon">✓</span><strong>Мои заявки</strong><small>Проверить статус</small></button>
    </div>
    <div class="info-card"><span>🕘</span><div><strong>Рабочее время</strong><p>Пн–Пт, 10:00–18:00<br>Екатеринбург · МСК+2</p></div></div>
    ${admin ? '<button class="admin-link" data-nav="admin">Открыть заявки на согласование <span>→</span></button>' : ""}
  </section>`;
}

function bookView(): string {
  const durations = state.bootstrap?.booking.durationsMinutes ?? [30, 60];
  const slots = state.loading
    ? '<div class="empty">Загружаем свободное время…</div>'
    : state.slots.length === 0
      ? '<div class="empty">На эту дату свободного времени нет</div>'
      : `<div class="slot-grid">${state.slots.map((slot) => `<button class="slot ${state.selected?.startsAtUtc === slot.startsAtUtc ? "selected" : ""}" data-slot="${slot.startsAtUtc}">${slot.localStartTime}</button>`).join("")}</div>`;
  return `<section class="page">
    <span class="eyebrow">НОВАЯ ВСТРЕЧА</span><h1>Выберите время</h1><p class="lead">Показываем только свободные интервалы.</p>
    <label class="field"><span>Дата</span><input id="meeting-date" type="date" min="${state.bootstrap?.booking.earliestLocalDate ?? today}" max="${state.bootstrap?.booking.latestLocalDate ?? ""}" value="${state.date}"></label>
    <div class="field"><span>Продолжительность</span><div class="chips">${durations.map((duration) => `<button class="chip ${state.duration === duration ? "active" : ""}" data-duration="${duration}">${duration} мин</button>`).join("")}</div></div>
    <div class="field"><span>Свободное время</span>${slots}</div>
    <form id="booking-form" class="booking-form">
      <label class="field"><span>Тема встречи</span><input name="subject" required minlength="2" maxlength="100" placeholder="Например, консультация"></label>
      <label class="field"><span>Email для приглашения</span><input name="email" type="email" required placeholder="name@example.com"></label>
      <label class="field"><span>Комментарий <small>необязательно</small></span><textarea name="description" maxlength="1000" rows="3" placeholder="Коротко опишите вопрос"></textarea></label>
      <button class="button wide" type="submit" ${state.selected === undefined ? "disabled" : ""}>Отправить заявку</button>
    </form>
  </section>`;
}

function listView(admin = false): string {
  const title = admin ? "На согласовании" : "Мои заявки";
  const items = admin
    ? state.requests.filter(({ status }) => status === "PENDING")
    : state.requests;
  return `<section class="page"><span class="eyebrow">${admin ? "АДМИНИСТРАТОР" : "ИСТОРИЯ"}</span><h1>${title}</h1><p class="lead">${admin ? "Подтвердите или отклоните запрос." : "Здесь виден актуальный статус встречи."}</p>
    ${state.loading ? '<div class="empty">Загружаем заявки…</div>' : items.length === 0 ? '<div class="empty large"><span>✓</span><strong>Пока пусто</strong><p>Новые заявки появятся здесь.</p></div>' : `<div class="request-list">${items.map((item) => requestCard(item, admin)).join("")}</div>`}
  </section>`;
}

function successView(): string {
  return `<section class="page success"><div class="success-icon">✓</div><span class="eyebrow">ГОТОВО</span><h1>Заявка отправлена</h1><p>Мы сообщим в Telegram, когда встреча будет подтверждена.</p><button class="button wide" data-nav="requests">Посмотреть заявки</button><button class="button wide ghost" data-nav="home">На главную</button></section>`;
}

function render(): void {
  if (state.bootstrap === undefined && state.loading) {
    root.innerHTML =
      '<main class="splash"><div class="logo large">M</div><strong>Встречи</strong><span>Загрузка…</span></main>';
    return;
  }
  if (state.error !== undefined) {
    root.innerHTML = `<main class="splash error"><div>!</div><strong>Не получилось загрузить приложение</strong><span>${escapeHtml(state.error)}</span><button class="button" id="retry">Повторить</button></main>`;
    document.querySelector("#retry")?.addEventListener("click", () => void initialize());
    return;
  }
  const content =
    state.screen === "home"
      ? homeView()
      : state.screen === "book"
        ? bookView()
        : state.screen === "requests"
          ? listView()
          : state.screen === "admin"
            ? listView(true)
            : successView();
  root.innerHTML = shell(content);
  bindEvents();
}

async function loadSlots(): Promise<void> {
  state.loading = true;
  state.selected = undefined;
  render();
  try {
    state.slots = await api.getSlots(state.date, state.duration);
  } catch (error) {
    toast(error instanceof Error ? error.message : "Не удалось загрузить время");
  } finally {
    state.loading = false;
    render();
  }
}

async function loadRequests(admin = false): Promise<void> {
  state.loading = true;
  render();
  try {
    state.requests = admin ? await api.listPending() : await api.listMine();
  } catch (error) {
    toast(error instanceof Error ? error.message : "Не удалось загрузить заявки");
  } finally {
    state.loading = false;
    render();
  }
}

function navigate(screen: Screen): void {
  state.screen = screen;
  state.error = undefined;
  if (screen === "book") void loadSlots();
  else if (screen === "requests") void loadRequests();
  else if (screen === "admin") void loadRequests(true);
  else render();
}

function bindEvents(): void {
  document
    .querySelectorAll<HTMLElement>("[data-nav]")
    .forEach((element) =>
      element.addEventListener("click", () => navigate(element.dataset.nav as Screen)),
    );
  document.querySelector<HTMLInputElement>("#meeting-date")?.addEventListener("change", (event) => {
    state.date = (event.currentTarget as HTMLInputElement).value;
    void loadSlots();
  });
  document.querySelectorAll<HTMLButtonElement>("[data-duration]").forEach((button) =>
    button.addEventListener("click", () => {
      state.duration = Number(button.dataset.duration);
      void loadSlots();
    }),
  );
  document.querySelectorAll<HTMLButtonElement>("[data-slot]").forEach((button) =>
    button.addEventListener("click", () => {
      state.selected = state.slots.find(({ startsAtUtc }) => startsAtUtc === button.dataset.slot);
      render();
    }),
  );
  document
    .querySelector<HTMLFormElement>("#booking-form")
    ?.addEventListener("submit", (event) => void submitBooking(event));
  document
    .querySelectorAll<HTMLButtonElement>("[data-approve]")
    .forEach((button) =>
      button.addEventListener("click", () => void moderate(Number(button.dataset.approve), true)),
    );
  document
    .querySelectorAll<HTMLButtonElement>("[data-reject]")
    .forEach((button) =>
      button.addEventListener("click", () => void moderate(Number(button.dataset.reject), false)),
    );
}

async function submitBooking(event: SubmitEvent): Promise<void> {
  event.preventDefault();
  if (state.selected === undefined) return toast("Сначала выберите время");
  const form = new FormData(event.currentTarget as HTMLFormElement);
  const button = document.querySelector<HTMLButtonElement>('button[type="submit"]');
  if (button !== null) {
    button.disabled = true;
    button.textContent = "Отправляем…";
  }
  try {
    await api.createMeeting({
      description: formText(form, "description"),
      durationMinutes: state.duration,
      guestEmail: formText(form, "email"),
      startsAtUtc: state.selected.startsAtUtc,
      subject: formText(form, "subject"),
    });
    navigate("success");
  } catch (error) {
    toast(error instanceof Error ? error.message : "Не удалось отправить заявку");
    render();
  }
}

async function moderate(id: number, approve: boolean): Promise<void> {
  try {
    await (approve ? api.approve(id) : api.reject(id));
    toast(approve ? "Встреча подтверждена" : "Заявка отклонена");
    await loadRequests(true);
  } catch (error) {
    toast(error instanceof Error ? error.message : "Не удалось изменить статус");
  }
}

async function initialize(): Promise<void> {
  prepareTelegram();
  state.loading = true;
  state.error = undefined;
  render();
  try {
    state.bootstrap = await api.bootstrap();
    state.duration = state.bootstrap.booking.durationsMinutes.includes(30)
      ? 30
      : (state.bootstrap.booking.durationsMinutes[0] ?? 30);
    state.date = state.bootstrap.booking.earliestLocalDate;
  } catch (error) {
    state.error = error instanceof Error ? error.message : "Неизвестная ошибка";
  } finally {
    state.loading = false;
    render();
  }
}

void initialize();

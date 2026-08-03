import { Bot, type Context, InlineKeyboard } from "grammy";
import { DateTime } from "luxon";

import { MeetingService, type TelegramActor } from "../application/meeting-service.js";
import type { Repositories } from "../database/repositories/index.js";
import { RequestStatus, type MeetingRequest } from "../generated/prisma/client.js";
import type { CalendarGateway } from "../google/types.js";
import type { AppLogger } from "../observability/logger.js";
import type { AvailableSlot, MeetingDurationMinutes } from "../scheduling/types.js";
import { MEETING_DURATIONS } from "../scheduling/types.js";
import { AppError, ERROR_CODES, toSafeError } from "../shared/errors.js";

export const START_REPLY =
  "Привет! Я помогу выбрать свободное время и согласовать встречу в Google Calendar.\n\nНажмите «Записаться», чтобы начать 👇";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
type DraftStep = "description" | "email" | "subject";

interface BookingDraft {
  description?: string;
  durationMinutes: MeetingDurationMinutes;
  email?: string;
  slots: AvailableSlot[];
  selectedSlot?: AvailableSlot;
  step?: DraftStep;
  subject?: string;
}

export interface TelegramRuntime {
  start(): Promise<void>;
  stop(): Promise<void>;
}

export interface TelegramBotOptions {
  adminTelegramId?: string;
  calendar?: CalendarGateway;
  logger: AppLogger;
  meetingService?: MeetingService;
  repositories?: Repositories;
  token: string;
}

export interface TelegramRuntimeOptions {
  bot: Bot<Context>;
  logger: AppLogger;
  onFatalError?: (error: unknown) => void;
}

function getUpdateType(context: Context): string {
  return Object.keys(context.update).find((key) => key !== "update_id") ?? "unknown";
}

function mainMenu(isAdmin: boolean): InlineKeyboard {
  const keyboard = new InlineKeyboard().text("🗓 Записаться", "book").text("📋 Мои заявки", "mine");
  if (isAdmin) keyboard.row().text("⚙️ Заявки на согласование", "admin:pending");
  return keyboard;
}

function durationMenu(): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  MEETING_DURATIONS.forEach((duration, index) => {
    keyboard.text(`${duration} мин`, `dur:${duration.toString()}`);
    if (index % 3 === 2) keyboard.row();
  });
  return keyboard.row().text("✖️ Отмена", "cancel");
}

function slotMenu(slots: AvailableSlot[]): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  slots.forEach((slot, index) => {
    const date = DateTime.fromISO(slot.localDate, { zone: slot.timeZone })
      .setLocale("ru")
      .toFormat("ccc, dd LLL");
    keyboard.text(`${date} · ${slot.localStartTime}`, `slot:${index.toString()}`).row();
  });
  return keyboard.text("✖️ Отмена", "cancel");
}

function confirmationMenu(): InlineKeyboard {
  return new InlineKeyboard()
    .text("✅ Отправить заявку", "confirm")
    .row()
    .text("✖️ Отмена", "cancel");
}

function statusLabel(status: RequestStatus): string {
  const labels: Record<RequestStatus, string> = {
    APPROVED: "✅ Согласована",
    CANCELLED: "❌ Отменена",
    DRAFT: "📝 Черновик",
    EXPIRED: "⌛ Истекла",
    PENDING: "⏳ Ожидает согласования",
    REJECTED: "🚫 Отклонена",
    RESCHEDULED: "🔁 Перенесена",
    SLOT_CONFLICT: "⚠️ Конфликт слота",
  };
  return labels[status];
}

function requestDate(request: MeetingRequest): string {
  return DateTime.fromJSDate(request.startsAt, { zone: "utc" })
    .setZone(request.timeZone)
    .setLocale("ru")
    .toFormat("dd LLLL yyyy, HH:mm");
}

function actorFromContext(context: Context): TelegramActor {
  if (context.from === undefined) {
    throw new AppError("Telegram user is missing", ERROR_CODES.telegramHandlerFailed);
  }
  return {
    firstName: context.from.first_name,
    ...(context.from.last_name === undefined ? {} : { lastName: context.from.last_name }),
    telegramId: context.from.id.toString(),
    ...(context.from.username === undefined ? {} : { username: context.from.username }),
  };
}

function requireServices(options: TelegramBotOptions): {
  adminTelegramId: string;
  meetingService: MeetingService;
  repositories: Repositories;
} {
  if (
    options.adminTelegramId === undefined ||
    options.calendar === undefined ||
    options.repositories === undefined
  ) {
    throw new AppError("Booking services are not configured", ERROR_CODES.configurationInvalid);
  }
  return {
    adminTelegramId: options.adminTelegramId,
    meetingService:
      options.meetingService ??
      new MeetingService({
        adminTelegramId: options.adminTelegramId,
        calendar: options.calendar,
        logger: options.logger,
        repositories: options.repositories,
      }),
    repositories: options.repositories,
  };
}

export function createTelegramBot(options: TelegramBotOptions): Bot<Context> {
  const bot = new Bot(options.token);
  const drafts = new Map<string, BookingDraft>();

  bot.use(async (context, next) => {
    const correlationId = `telegram:${context.update.update_id}`;
    options.logger.info({
      chatType: context.chat?.type ?? "unknown",
      correlationId,
      event: "telegram.update.received",
      module: "telegram",
      result: "received",
      updateId: context.update.update_id,
      updateType: getUpdateType(context),
    });
    await next();
  });

  bot.chatType("private").command("start", async (context) => {
    const telegramId = context.from.id.toString();
    drafts.delete(telegramId);
    if (options.repositories !== undefined) {
      await options.repositories.users.upsertTelegramProfile({
        firstName: context.from.first_name,
        ...(context.from.last_name === undefined ? {} : { lastName: context.from.last_name }),
        telegramId,
        ...(context.from.username === undefined ? {} : { username: context.from.username }),
      });
    }
    await context.reply(START_REPLY, {
      reply_markup: mainMenu(telegramId === options.adminTelegramId),
    });
    options.logger.info({
      correlationId: `telegram:${context.update.update_id}`,
      event: "telegram.start.replied",
      module: "telegram",
      result: "success",
    });
  });

  bot.callbackQuery("book", async (context) => {
    requireServices(options);
    drafts.delete(context.from.id.toString());
    await context.answerCallbackQuery();
    await context.reply("Сколько времени займёт встреча?", { reply_markup: durationMenu() });
  });

  bot.callbackQuery(/^dur:(15|30|45|60|90)$/u, async (context) => {
    const telegramId = context.from.id.toString();
    const duration = Number(context.match[1]) as MeetingDurationMinutes;
    await context.answerCallbackQuery({ text: "Ищу свободное время…" });
    const { meetingService } = requireServices(options);
    const slots = await meetingService.getUpcomingSlots(
      actorFromContext(context),
      duration,
      `telegram:${context.update.update_id}`,
    );
    if (slots.length === 0) {
      await context.reply("Свободных слотов пока нет. Попробуйте другую длительность.", {
        reply_markup: durationMenu(),
      });
      return;
    }
    drafts.set(telegramId, { durationMinutes: duration, slots });
    await context.reply("Выберите удобное свободное время:", { reply_markup: slotMenu(slots) });
  });

  bot.callbackQuery(/^slot:(\d+)$/u, async (context) => {
    const telegramId = context.from.id.toString();
    const draft = drafts.get(telegramId);
    const slotIndex = Number(context.match[1]);
    const selectedSlot = draft?.slots[slotIndex];
    await context.answerCallbackQuery();
    if (draft === undefined || selectedSlot === undefined) {
      await context.reply("Эта кнопка устарела. Начните запись заново.", {
        reply_markup: mainMenu(telegramId === options.adminTelegramId),
      });
      return;
    }
    draft.selectedSlot = selectedSlot;
    draft.step = "subject";
    await context.reply("Напишите тему встречи (например: «Консультация по проекту»):");
  });

  bot.callbackQuery("cancel", async (context) => {
    const telegramId = context.from.id.toString();
    drafts.delete(telegramId);
    await context.answerCallbackQuery({ text: "Запись отменена" });
    await context.reply("Хорошо, черновик удалён.", {
      reply_markup: mainMenu(telegramId === options.adminTelegramId),
    });
  });

  bot.callbackQuery("confirm", async (context) => {
    const telegramId = context.from.id.toString();
    const draft = drafts.get(telegramId);
    const { adminTelegramId, meetingService } = requireServices(options);
    await context.answerCallbackQuery();
    if (
      draft?.selectedSlot === undefined ||
      draft.subject === undefined ||
      draft.description === undefined ||
      draft.email === undefined ||
      draft.step !== undefined
    ) {
      await context.reply("Черновик неполный или устарел. Начните запись заново.");
      return;
    }
    const request = await meetingService.createMeetingRequest(
      actorFromContext(context),
      {
        description: draft.description,
        durationMinutes: draft.durationMinutes,
        guestEmail: draft.email,
        startsAtUtc: draft.selectedSlot.startUtc,
        subject: draft.subject,
      },
      `telegram:${context.update.update_id}`,
    );
    drafts.delete(telegramId);
    await context.reply(
      `Заявка №${request.id} отправлена на согласование ✅\n${requestDate(request)}\n${request.durationMinutes} минут`,
      { reply_markup: mainMenu(telegramId === adminTelegramId) },
    );
    await bot.api.sendMessage(
      adminTelegramId,
      `Новая заявка №${request.id}\n\n📌 ${request.subject}\n🗓 ${requestDate(request)}\n⏱ ${request.durationMinutes} минут\n\nПодтвердить встречу?`,
      {
        reply_markup: new InlineKeyboard()
          .text("✅ Подтвердить", `approve:${request.id.toString()}`)
          .text("🚫 Отклонить", `reject:${request.id.toString()}`),
      },
    );
  });

  bot.callbackQuery("mine", async (context) => {
    const { meetingService } = requireServices(options);
    const telegramId = context.from.id.toString();
    await context.answerCallbackQuery();
    const requests = await meetingService.listOwnRequests(actorFromContext(context));
    const text =
      requests.length === 0
        ? "У вас пока нет заявок."
        : requests
            .map(
              (request) =>
                `№${request.id} · ${statusLabel(request.status)}\n${requestDate(request)} · ${request.subject}`,
            )
            .join("\n\n");
    await context.reply(text, { reply_markup: mainMenu(telegramId === options.adminTelegramId) });
  });

  bot.callbackQuery("admin:pending", async (context) => {
    const { adminTelegramId, meetingService } = requireServices(options);
    await context.answerCallbackQuery();
    if (context.from.id.toString() !== adminTelegramId) {
      await context.reply("Доступ запрещён.");
      return;
    }
    const pending = await meetingService.listPending(actorFromContext(context));
    if (pending.length === 0) {
      await context.reply("Ожидающих заявок нет.");
      return;
    }
    for (const request of pending) {
      await context.reply(
        `Заявка №${request.id}\n📌 ${request.subject}\n🗓 ${requestDate(request)}\n⏱ ${request.durationMinutes} минут`,
        {
          reply_markup: new InlineKeyboard()
            .text("✅ Подтвердить", `approve:${request.id.toString()}`)
            .text("🚫 Отклонить", `reject:${request.id.toString()}`),
        },
      );
    }
  });

  bot.callbackQuery(/^approve:(\d+)$/u, async (context) => {
    const { adminTelegramId, meetingService } = requireServices(options);
    await context.answerCallbackQuery({ text: "Подтверждаю…" });
    if (context.from.id.toString() !== adminTelegramId) {
      await context.reply("Доступ запрещён.");
      return;
    }
    const requestId = Number(context.match[1]);
    const request = await meetingService.approveRequest(actorFromContext(context), requestId);
    if (request.status === RequestStatus.SLOT_CONFLICT) {
      await context.reply(`Заявка №${request.id}: слот уже занят.`);
      return;
    }
    const user = await meetingService.findRequestUser(request);
    const targetTelegramId = user?.telegramId ?? context.from.id.toString();
    await bot.api.sendMessage(
      targetTelegramId,
      `Встреча согласована 🎉\n\n📌 ${request.subject}\n🗓 ${requestDate(request)}\n${request.googleMeetUrl === null ? "Meet создаётся" : `🎥 ${request.googleMeetUrl}`}`,
    );
    await context.reply(`Заявка №${request.id} подтверждена. Событие создано в Google Calendar ✅`);
  });

  bot.callbackQuery(/^reject:(\d+)$/u, async (context) => {
    const { adminTelegramId, meetingService } = requireServices(options);
    await context.answerCallbackQuery();
    if (context.from.id.toString() !== adminTelegramId) {
      await context.reply("Доступ запрещён.");
      return;
    }
    const requestId = Number(context.match[1]);
    const request = await meetingService.rejectRequest(actorFromContext(context), requestId);
    const user = await meetingService.findRequestUser(request);
    if (user !== null) {
      await bot.api.sendMessage(
        user.telegramId,
        `Заявка №${request.id} отклонена.${request.rejectionReason === null ? "" : `\nПричина: ${request.rejectionReason}`}`,
      );
    }
    await context.reply(`Заявка №${request.id} отклонена.`);
  });

  bot.chatType("private").on("message:text", async (context) => {
    const telegramId = context.from.id.toString();
    const draft = drafts.get(telegramId);
    if (draft?.step === undefined) return;
    const text = context.message.text.trim();

    if (draft.step === "subject") {
      if (text.length < 3 || text.length > 120) {
        await context.reply("Тема должна содержать от 3 до 120 символов.");
        return;
      }
      draft.subject = text;
      draft.step = "description";
      await context.reply("Добавьте короткое описание или отправьте «-», чтобы пропустить:");
      return;
    }

    if (draft.step === "description") {
      draft.description = text === "-" ? "" : text.slice(0, 1000);
      draft.step = "email";
      const { repositories } = requireServices(options);
      const user = await repositories.users.findByTelegramId(telegramId);
      await context.reply(
        user?.lastEmail === null || user?.lastEmail === undefined
          ? "Укажите e-mail гостя для приглашения:"
          : `Укажите e-mail гостя или отправьте сохранённый адрес ещё раз: ${user.lastEmail}`,
      );
      return;
    }

    if (!EMAIL_PATTERN.test(text)) {
      await context.reply("Похоже, e-mail введён неверно. Например: name@example.com");
      return;
    }
    draft.email = text;
    delete draft.step;
    const slot = draft.selectedSlot;
    if (slot === undefined || draft.subject === undefined || draft.description === undefined) {
      drafts.delete(telegramId);
      await context.reply("Черновик устарел. Начните запись заново.");
      return;
    }
    const date = DateTime.fromJSDate(slot.startUtc, { zone: "utc" })
      .setZone(slot.timeZone)
      .setLocale("ru")
      .toFormat("dd LLLL yyyy, HH:mm");
    await context.reply(
      `Проверьте заявку:\n\n📌 ${draft.subject}\n🗓 ${date}\n⏱ ${draft.durationMinutes} минут\n📧 ${text}\n📝 ${draft.description || "Без описания"}\n\nОтправить администратору?`,
      { reply_markup: confirmationMenu() },
    );
  });

  bot.catch((botError) => {
    options.logger.error({
      correlationId: `telegram:${botError.ctx.update.update_id}`,
      error: toSafeError(botError.error, ERROR_CODES.telegramHandlerFailed),
      event: "telegram.update.failed",
      module: "telegram",
      result: "failed",
    });
  });

  return bot;
}

export function createTelegramRuntime(options: TelegramRuntimeOptions): TelegramRuntime {
  let pollingPromise: Promise<void> | undefined;
  return {
    async start(): Promise<void> {
      try {
        await options.bot.init();
        pollingPromise = options.bot.start({
          allowed_updates: ["message", "callback_query"],
          onStart: (botInfo) => {
            options.logger.info({
              botId: botInfo.id,
              event: "telegram.polling.ready",
              module: "telegram",
              result: "ready",
            });
          },
        });
        void pollingPromise.catch((error: unknown) => {
          options.logger.error({
            error: toSafeError(error, ERROR_CODES.telegramStartFailed),
            event: "telegram.polling.failed",
            module: "telegram",
            result: "failed",
          });
          options.onFatalError?.(error);
        });
      } catch (error) {
        throw new AppError(
          "Telegram long polling failed to start",
          ERROR_CODES.telegramStartFailed,
          {
            cause: error,
          },
        );
      }
    },
    async stop(): Promise<void> {
      if (options.bot.isRunning()) await options.bot.stop();
      if (pollingPromise !== undefined) await pollingPromise.catch(() => undefined);
      options.logger.info({
        event: "telegram.polling.stopped",
        module: "telegram",
        result: "stopped",
      });
    },
  };
}

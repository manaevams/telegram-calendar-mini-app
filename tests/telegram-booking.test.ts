import type { Update, UserFromGetMe } from "grammy/types";

import { createRepositories } from "../src/database/repositories/index.js";
import { RequestStatus } from "../src/generated/prisma/client.js";
import type {
  CalendarEventResult,
  CalendarGateway,
  CreateCalendarEventInput,
} from "../src/google/types.js";
import { createTelegramBot } from "../src/telegram/bot.js";
import {
  createMigratedTestDatabase,
  removeTestDatabase,
  type TestDatabase,
} from "./database/helpers.js";
import { createSilentLogger, TEST_BOT_TOKEN } from "./helpers.js";

const ADMIN_ID = 1_234_567_890;
const USER = { first_name: "Maria", id: ADMIN_ID, is_bot: false } as const;
const CHAT = { first_name: "Maria", id: ADMIN_ID, type: "private" } as const;
const BOT_INFO: UserFromGetMe = {
  allows_users_to_create_topics: false,
  can_join_groups: true,
  can_connect_to_business: false,
  can_manage_bots: false,
  can_read_all_group_messages: false,
  first_name: "Calendar Test",
  has_main_web_app: false,
  has_topics_enabled: false,
  id: 8_968_208_748,
  is_bot: true,
  supports_join_request_queries: false,
  supports_inline_queries: false,
  username: "testcalendar626_bot",
};

function messageUpdate(updateId: number, text: string): Update {
  return {
    message: {
      chat: CHAT,
      date: 1_785_500_000,
      from: USER,
      message_id: updateId,
      text,
      ...(text.startsWith("/")
        ? { entities: [{ length: text.length, offset: 0, type: "bot_command" as const }] }
        : {}),
    },
    update_id: updateId,
  };
}

function callbackUpdate(updateId: number, data: string): Update {
  return {
    callback_query: {
      chat_instance: "test-chat",
      data,
      from: USER,
      id: `callback-${updateId.toString()}`,
      message: {
        chat: CHAT,
        date: 1_785_500_000,
        from: BOT_INFO,
        message_id: updateId,
        text: "Keyboard",
      },
    },
    update_id: updateId,
  };
}

describe.sequential("Telegram booking flow", () => {
  let database: TestDatabase;

  beforeAll(async () => {
    database = await createMigratedTestDatabase();
  }, 30_000);

  afterAll(async () => {
    await database.client.$disconnect();
    await removeTestDatabase(database.databasePath);
  });

  it("creates a pending request and approves it through Telegram", async () => {
    const logger = createSilentLogger();
    const repositories = createRepositories(database.client, logger);
    const createEventMock = vi.fn((input: CreateCalendarEventInput): Promise<CalendarEventResult> =>
      Promise.resolve({
        endUtc: input.endUtc,
        eventId: `calendarbot${input.requestId.toString(32)}`,
        meetStatus: "SUCCESS",
        meetUrl: "https://meet.google.com/demo-test-link",
        startUtc: input.startUtc,
        status: "confirmed",
      }),
    );
    const calendar: CalendarGateway = {
      cancelEvent: vi.fn(() => Promise.resolve("cancelled" as const)),
      createEvent: createEventMock,
      getBusyIntervals: vi.fn(() => Promise.resolve([])),
      getEvent: vi.fn(() => Promise.resolve(null)),
      verifyAccess: vi.fn(() => Promise.resolve()),
    };
    const bot = createTelegramBot({
      adminTelegramId: ADMIN_ID.toString(),
      calendar,
      logger,
      repositories,
      token: TEST_BOT_TOKEN,
    });
    bot.botInfo = BOT_INFO;
    const sentMessages: Array<{ chat_id?: unknown; text?: unknown }> = [];
    bot.api.config.use((previous, method, payload, signal) => {
      if (method === "sendMessage") {
        sentMessages.push(payload as { chat_id?: unknown; text?: unknown });
        return Promise.resolve({ ok: true, result: {} } as never);
      }
      if (method === "answerCallbackQuery") {
        return Promise.resolve({ ok: true, result: true } as never);
      }
      return previous(method, payload, signal);
    });

    await bot.handleUpdate(messageUpdate(1, "/start"));
    await bot.handleUpdate(callbackUpdate(2, "book"));
    await bot.handleUpdate(callbackUpdate(3, "dur:30"));
    await bot.handleUpdate(callbackUpdate(4, "slot:0"));
    await bot.handleUpdate(messageUpdate(5, "Демо через Telegram"));
    await bot.handleUpdate(messageUpdate(6, "Проверка полного сценария"));
    await bot.handleUpdate(messageUpdate(7, "demo@example.test"));
    await bot.handleUpdate(callbackUpdate(8, "confirm"));

    const pending = await repositories.requests.listPending();
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({ status: RequestStatus.PENDING });

    await bot.handleUpdate(callbackUpdate(9, `approve:${pending[0]?.id.toString() ?? "0"}`));

    const approved = await repositories.requests.findById(pending[0]?.id ?? 0);
    expect(approved?.status).toBe(RequestStatus.APPROVED);
    expect(approved?.googleEventId).toMatch(/^calendarbot/u);
    expect(createEventMock).toHaveBeenCalledOnce();
    expect(
      sentMessages.some((message) => String(message.text).includes("Встреча согласована")),
    ).toBe(true);
  });
});

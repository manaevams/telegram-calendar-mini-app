import type { Update, UserFromGetMe } from "grammy/types";

import { createTelegramBot, START_REPLY } from "../src/telegram/bot.js";
import { createSilentLogger, TEST_BOT_TOKEN } from "./helpers.js";

const BOT_INFO: UserFromGetMe = {
  allows_users_to_create_topics: false,
  can_join_groups: true,
  can_connect_to_business: false,
  can_manage_bots: false,
  can_read_all_group_messages: false,
  first_name: "Test Calendar",
  has_main_web_app: false,
  has_topics_enabled: false,
  id: 8_968_208_748,
  is_bot: true,
  supports_join_request_queries: false,
  supports_inline_queries: false,
  username: "testcalendar626_bot",
};

function privateStartUpdate(updateId: number): Update {
  return {
    message: {
      chat: { first_name: "Test", id: 1_001, type: "private" },
      date: 1_785_500_000,
      entities: [{ length: 6, offset: 0, type: "bot_command" }],
      from: { first_name: "Test", id: 1_001, is_bot: false },
      message_id: updateId,
      text: "/start",
    },
    update_id: updateId,
  };
}

function groupStartUpdate(updateId: number): Update {
  return {
    message: {
      chat: { id: -1_001, title: "Test group", type: "group" },
      date: 1_785_500_000,
      entities: [{ length: 6, offset: 0, type: "bot_command" }],
      from: { first_name: "Test", id: 1_001, is_bot: false },
      message_id: updateId,
      text: "/start",
    },
    update_id: updateId,
  };
}

describe("Telegram /start", () => {
  it("replies in a private chat", async () => {
    const bot = createTelegramBot({ logger: createSilentLogger(), token: TEST_BOT_TOKEN });
    bot.botInfo = BOT_INFO;
    const sentMessages: unknown[] = [];

    bot.api.config.use((previous, method, payload, signal) => {
      if (method === "sendMessage") {
        sentMessages.push(payload);
        return Promise.resolve({ ok: true, result: {} } as never);
      }

      return previous(method, payload, signal);
    });

    await bot.handleUpdate(privateStartUpdate(1));

    expect(sentMessages).toHaveLength(1);
    expect(sentMessages[0]).toMatchObject({ chat_id: 1_001, text: START_REPLY });
  });

  it("does not reply in a group", async () => {
    const bot = createTelegramBot({ logger: createSilentLogger(), token: TEST_BOT_TOKEN });
    bot.botInfo = BOT_INFO;
    const sentMessages: unknown[] = [];

    bot.api.config.use((previous, method, payload, signal) => {
      if (method === "sendMessage") {
        sentMessages.push(payload);
        return Promise.resolve({ ok: true, result: {} } as never);
      }

      return previous(method, payload, signal);
    });

    await bot.handleUpdate(groupStartUpdate(2));

    expect(sentMessages).toHaveLength(0);
  });
});

import { loadGoogleCalendarConfig, loadGoogleOAuthConfig } from "../../src/google/config.js";
import {
  createGoogleOAuthClient,
  exchangeGoogleAuthorizationCode,
  generateGoogleAuthorizationUrl,
  type GoogleOAuthClient,
} from "../../src/google/oauth.js";
import { ERROR_CODES } from "../../src/shared/errors.js";
import { createMemoryLogger } from "../helpers.js";

const OAUTH_ENV = {
  GOOGLE_CLIENT_ID: "client-id.apps.googleusercontent.com",
  GOOGLE_CLIENT_SECRET: "private-client-secret",
  GOOGLE_REDIRECT_URI: "http://127.0.0.1:3000/oauth/google/callback",
};

describe("Google configuration and OAuth", () => {
  it("loads OAuth and calendar configuration only when explicitly requested", () => {
    expect(loadGoogleOAuthConfig(OAUTH_ENV)).toEqual({
      clientId: OAUTH_ENV.GOOGLE_CLIENT_ID,
      clientSecret: OAUTH_ENV.GOOGLE_CLIENT_SECRET,
      redirectUri: OAUTH_ENV.GOOGLE_REDIRECT_URI,
    });
    expect(
      loadGoogleCalendarConfig({
        ...OAUTH_ENV,
        GOOGLE_CALENDAR_ID: "test-calendar@example.test",
        GOOGLE_REFRESH_TOKEN: "private-refresh-token",
      }),
    ).toMatchObject({
      calendarId: "test-calendar@example.test",
      refreshToken: "private-refresh-token",
    });
  });

  it("reports only missing field names for invalid Google configuration", () => {
    try {
      loadGoogleCalendarConfig({ GOOGLE_CLIENT_ID: "visible-client-id" });
      throw new Error("Expected configuration error");
    } catch (error) {
      expect(error).toMatchObject({
        code: ERROR_CODES.googleConfigurationInvalid,
        fields: [
          "GOOGLE_CLIENT_SECRET",
          "GOOGLE_REDIRECT_URI",
          "GOOGLE_CALENDAR_ID",
          "GOOGLE_REFRESH_TOKEN",
        ],
      });
      expect(JSON.stringify(error)).not.toContain("visible-client-id");
    }
  });

  it("generates an offline consent URL with minimal scopes and no client secret", () => {
    const client = createGoogleOAuthClient(loadGoogleOAuthConfig(OAUTH_ENV));
    const url = new URL(generateGoogleAuthorizationUrl(client, "csrf-state-value-123456789"));

    expect(url.searchParams.get("access_type")).toBe("offline");
    expect(url.searchParams.get("prompt")).toBe("consent");
    expect(url.searchParams.get("state")).toBe("csrf-state-value-123456789");
    expect(url.searchParams.get("scope")).toContain("calendar.events");
    expect(url.searchParams.get("scope")).toContain("calendar.events.freebusy");
    expect(url.toString()).not.toContain(OAUTH_ENV.GOOGLE_CLIENT_SECRET);
  });

  it("exchanges a code without logging the code or refresh token", async () => {
    const memory = createMemoryLogger();
    const client = {
      getToken: vi.fn(() =>
        Promise.resolve({ tokens: { refresh_token: "private-refresh-token" } }),
      ),
    } as unknown as GoogleOAuthClient;

    await expect(
      exchangeGoogleAuthorizationCode(client, "private-authorization-code", memory.logger),
    ).resolves.toEqual({ refreshToken: "private-refresh-token" });
    const logs = memory.lines.join("\n");
    expect(logs).not.toContain("private-authorization-code");
    expect(logs).not.toContain("private-refresh-token");
  });
});

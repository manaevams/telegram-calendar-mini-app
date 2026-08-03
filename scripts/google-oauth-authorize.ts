import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFile, rename, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { resolve } from "node:path";

import { loadGoogleOAuthConfig } from "../src/google/config.js";
import {
  createGoogleOAuthClient,
  exchangeGoogleAuthorizationCode,
  generateGoogleAuthorizationUrl,
} from "../src/google/oauth.js";
import { createLogger } from "../src/observability/logger.js";

const environmentFile = resolve(process.cwd(), ".env");
const config = loadGoogleOAuthConfig();
const oauthClient = createGoogleOAuthClient(config);
const logger = createLogger(process.env["LOG_LEVEL"] ?? "info");
const expectedState = randomBytes(32).toString("hex");
const redirectUrl = new URL(config.redirectUri);

if (redirectUrl.protocol !== "http:" || redirectUrl.hostname !== "127.0.0.1") {
  throw new Error("GOOGLE_REDIRECT_URI must use http://127.0.0.1 for local authorization");
}

function isExpectedState(actualState: string): boolean {
  const expected = Buffer.from(expectedState);
  const actual = Buffer.from(actualState);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

async function saveRefreshToken(refreshToken: string): Promise<void> {
  const source = await readFile(environmentFile, "utf8");
  const line = `GOOGLE_REFRESH_TOKEN=${refreshToken}`;
  const updated = /^GOOGLE_REFRESH_TOKEN=.*$/m.test(source)
    ? source.replace(/^GOOGLE_REFRESH_TOKEN=.*$/m, line)
    : `${source.trimEnd()}\n${line}\n`;
  const temporaryFile = `${environmentFile}.oauth-tmp`;
  await writeFile(temporaryFile, updated, { encoding: "utf8", mode: 0o600 });
  await rename(temporaryFile, environmentFile);
}

const server = createServer((request, response) => {
  void (async () => {
    const requestUrl = new URL(request.url ?? "/", config.redirectUri);
    if (requestUrl.pathname !== redirectUrl.pathname) {
      response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      response.end("Not found");
      return;
    }

    const code = requestUrl.searchParams.get("code") ?? "";
    const state = requestUrl.searchParams.get("state") ?? "";
    const oauthError = requestUrl.searchParams.get("error");
    if (oauthError !== null || code.length === 0 || !isExpectedState(state)) {
      response.writeHead(400, { "content-type": "text/plain; charset=utf-8" });
      response.end("Google authorization was not completed. Return to Codex.");
      logger.warn({ event: "google.oauth.callback.rejected", result: "rejected" });
      return;
    }

    try {
      const { refreshToken } = await exchangeGoogleAuthorizationCode(oauthClient, code, logger);
      await saveRefreshToken(refreshToken);
      response.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
      response.end("Google Calendar connected. You can close this tab and return to Codex.");
      process.stdout.write("\nGOOGLE_OAUTH_COMPLETED\n");
      server.close();
    } catch {
      response.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
      response.end("Could not complete Google authorization. Return to Codex.");
      logger.error({ event: "google.oauth.callback.failed", result: "error" });
    }
  })();
});

const port = redirectUrl.port.length > 0 ? Number(redirectUrl.port) : 80;
server.listen(port, redirectUrl.hostname, () => {
  const authorizationUrl = generateGoogleAuthorizationUrl(oauthClient, expectedState);
  process.stdout.write(`GOOGLE_AUTHORIZATION_URL=${authorizationUrl}\n`);
  process.stdout.write(`Waiting for Google callback at ${config.redirectUri}\n`);
});

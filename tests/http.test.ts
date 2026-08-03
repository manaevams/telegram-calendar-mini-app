import { mkdir, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { buildHttpServer } from "../src/http/server.js";
import { ERROR_CODES } from "../src/shared/errors.js";
import { createSilentLogger } from "./helpers.js";

describe("HTTP server", () => {
  it("returns deterministic health information", async () => {
    const server = buildHttpServer({
      clock: { now: () => new Date("2026-07-31T12:00:00.000Z") },
      logger: createSilentLogger(),
    });

    const response = await server.inject({ method: "GET", url: "/health" });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      service: "calendar-meeting-bot",
      status: "ok",
      timestamp: "2026-07-31T12:00:00.000Z",
      version: "0.1.0",
    });

    await server.close();
  });

  it("returns a safe 404 response with the supplied correlation ID", async () => {
    const server = buildHttpServer({ logger: createSilentLogger() });

    const response = await server.inject({
      headers: { "x-correlation-id": "test-correlation-42" },
      method: "GET",
      url: "/missing",
    });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({
      correlationId: "test-correlation-42",
      error: {
        code: ERROR_CODES.routeNotFound,
        message: "Route not found",
      },
    });

    await server.close();
  });

  it("serves a built Mini App asset", async () => {
    const assetDirectory = join(process.cwd(), "dist-mini-app");
    const assetPath = join(assetDirectory, "http-test.txt");
    await mkdir(assetDirectory, { recursive: true });
    await writeFile(assetPath, "mini-app-ready", "utf8");
    const server = buildHttpServer({ logger: createSilentLogger() });

    try {
      const response = await server.inject({ method: "GET", url: "/mini-app/http-test.txt" });

      expect(response.statusCode).toBe(200);
      expect(response.body).toBe("mini-app-ready");
    } finally {
      await server.close();
      await unlink(assetPath);
    }
  });
});

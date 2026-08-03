import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";

import Fastify, { type FastifyInstance, LogController } from "fastify";

import { APP_NAME, APP_VERSION } from "../app-info.js";
import type { AppLogger } from "../observability/logger.js";
import { AppError, ERROR_CODES, toSafeError } from "../shared/errors.js";
import { registerMiniAppApi, type RegisterMiniAppApiOptions } from "./mini-app-api.js";

const CORRELATION_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/u;
const MINI_APP_DIRECTORY = join(process.cwd(), "dist-mini-app");
const MINI_APP_MIME_TYPES: Readonly<Record<string, string>> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
};

export interface Clock {
  now(): Date;
}

export interface BuildHttpServerOptions {
  clock?: Clock;
  logger: AppLogger;
  miniAppApi?: RegisterMiniAppApiOptions;
}

function errorStatus(error: AppError): number {
  if (
    error.code === ERROR_CODES.telegramInitDataRequired ||
    error.code === ERROR_CODES.telegramInitDataInvalid ||
    error.code === ERROR_CODES.telegramInitDataExpired
  ) {
    return 401;
  }
  if (error.code === ERROR_CODES.authorizationFailed) return 403;
  if (error.code === ERROR_CODES.entityNotFound) return 404;
  if (
    error.code === ERROR_CODES.slotReservationConflict ||
    error.code === ERROR_CODES.invalidStatusTransition ||
    error.code === ERROR_CODES.idempotencyConflict ||
    error.code === ERROR_CODES.requestStateConflict
  ) {
    return 409;
  }
  if (
    error.code === ERROR_CODES.validationFailed ||
    error.code === ERROR_CODES.scheduleInputInvalid
  ) {
    return 400;
  }
  if (
    error.code === ERROR_CODES.googleNetworkFailed ||
    error.code === ERROR_CODES.googleRateLimited
  ) {
    return 503;
  }
  if (error.code.startsWith("GOOGLE_")) return 502;
  return 500;
}

function correlationIdFromHeader(header: string | string[] | undefined): string {
  const candidate = Array.isArray(header) ? header[0] : header;
  return candidate !== undefined && CORRELATION_ID_PATTERN.test(candidate)
    ? candidate
    : randomUUID();
}

async function miniAppAsset(requestedPath: string) {
  const normalizedPath = requestedPath.replaceAll("\\", "/");
  const segments = normalizedPath.split("/").filter(Boolean);
  if (segments.some((segment) => segment === "..") || !/^[A-Za-z0-9._/-]*$/u.test(normalizedPath)) {
    return undefined;
  }
  const filePath = join(MINI_APP_DIRECTORY, ...(segments.length === 0 ? ["index.html"] : segments));
  try {
    return {
      contentType: MINI_APP_MIME_TYPES[extname(filePath).toLowerCase()],
      contents: await readFile(filePath),
    };
  } catch {
    return undefined;
  }
}

export function buildHttpServer(options: BuildHttpServerOptions) {
  const clock = options.clock ?? { now: () => new Date() };
  const server = Fastify({
    genReqId: (request) => correlationIdFromHeader(request.headers["x-correlation-id"]),
    logController: new LogController({ disableRequestLogging: true }),
    loggerInstance: options.logger,
  });

  server.addHook("onRequest", async (request) => {
    request.log.info({
      correlationId: request.id,
      event: "http.request.received",
      method: request.method,
      module: "http",
      result: "received",
    });

    await Promise.resolve();
  });

  server.addHook("onResponse", async (request, reply) => {
    request.log.info({
      correlationId: request.id,
      durationMs: Math.round(reply.elapsedTime),
      event: "http.request.completed",
      method: request.method,
      module: "http",
      result: "completed",
      route: request.routeOptions.url,
      statusCode: reply.statusCode,
    });
  });

  server.get("/health", () => ({
    service: APP_NAME,
    status: "ok",
    timestamp: clock.now().toISOString(),
    version: APP_VERSION,
  }));

  server.get("/mini-app", async (_request, reply) => {
    await reply.redirect("/mini-app/");
  });

  server.get<{ Params: { "*": string } }>("/mini-app/*", async (request, reply) => {
    const asset = await miniAppAsset(request.params["*"]);
    if (asset === undefined) {
      await reply.code(404).send({
        correlationId: request.id,
        error: { code: ERROR_CODES.routeNotFound, message: "Route not found" },
      });
      return;
    }
    if (asset.contentType !== undefined) reply.type(asset.contentType);
    await reply.send(asset.contents);
  });

  if (options.miniAppApi !== undefined) {
    registerMiniAppApi(server as unknown as FastifyInstance, options.miniAppApi);
  }

  server.setNotFoundHandler(async (request, reply) => {
    await reply.code(404).send({
      correlationId: request.id,
      error: {
        code: ERROR_CODES.routeNotFound,
        message: "Route not found",
      },
    });
  });

  server.setErrorHandler(async (error, request, reply) => {
    const safeError = toSafeError(error, ERROR_CODES.httpRequestFailed);

    request.log.error({
      correlationId: request.id,
      error: safeError,
      event: "http.request.failed",
      module: "http",
      result: "failed",
    });

    const statusCode = error instanceof AppError ? errorStatus(error) : 500;
    await reply.code(statusCode).send({
      correlationId: request.id,
      error: {
        code: safeError.code,
        message: "Internal server error",
      },
    });
  });

  return server;
}

export type HttpServer = ReturnType<typeof buildHttpServer>;

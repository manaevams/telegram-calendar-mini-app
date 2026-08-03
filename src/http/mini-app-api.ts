import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";

import type { MeetingService, TelegramActor } from "../application/meeting-service.js";
import type { MeetingRequest } from "../generated/prisma/client.js";
import type { MeetingDurationMinutes } from "../scheduling/types.js";
import { AppError, ERROR_CODES } from "../shared/errors.js";
import { verifyTelegramInitData } from "./telegram-init-data.js";

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/u);
const durationSchema = z.coerce.number().refine((value) => [15, 30, 45, 60, 90].includes(value));
const requestIdSchema = z.coerce.number().int().positive();
const uuidSchema = z.uuid();

const createRequestSchema = z
  .object({
    description: z.string().max(1_000).optional(),
    durationMinutes: durationSchema,
    guestEmail: z.email(),
    startsAtUtc: z.iso.datetime({ offset: true }),
    subject: z.string().trim().min(3).max(120),
  })
  .strict();

const rejectSchema = z
  .object({
    reason: z.string().trim().max(500).optional(),
  })
  .strict();

export interface MiniAppNotifier {
  adminNewRequest(request: MeetingRequest): Promise<void>;
  requestApproved(request: MeetingRequest, userTelegramId: string): Promise<void>;
  requestRejected(request: MeetingRequest, userTelegramId: string): Promise<void>;
}

export interface RegisterMiniAppApiOptions {
  botToken: string;
  meetingService: MeetingService;
  notifier?: MiniAppNotifier;
}

function actorFromRequest(request: FastifyRequest, botToken: string): TelegramActor {
  const authorization = request.headers.authorization;
  if (authorization === undefined || !authorization.startsWith("tma ")) {
    throw new AppError("Telegram authorization is required", ERROR_CODES.telegramInitDataRequired);
  }
  return verifyTelegramInitData(authorization.slice(4), { botToken }).actor;
}

function idempotencyKey(request: FastifyRequest): string {
  const value = request.headers["idempotency-key"];
  const key = Array.isArray(value) ? value[0] : value;
  const result = uuidSchema.safeParse(key);
  if (!result.success) {
    throw new AppError("Idempotency key is invalid", ERROR_CODES.validationFailed);
  }
  return result.data;
}

function requestDto(request: MeetingRequest) {
  return {
    description: request.description,
    durationMinutes: request.durationMinutes,
    endsAtUtc: request.endsAt.toISOString(),
    expiresAtUtc: request.expiresAt?.toISOString() ?? null,
    googleMeetUrl: request.googleMeetUrl,
    guestEmail: request.guestEmail,
    id: request.id,
    rejectionReason: request.rejectionReason,
    startsAtUtc: request.startsAt.toISOString(),
    status: request.status,
    subject: request.subject,
    timeZone: request.timeZone,
  };
}

function success<T>(correlationId: string, data: T) {
  return { data, meta: { correlationId } };
}

function parseOrThrow<T>(result: z.ZodSafeParseResult<T>): T {
  if (!result.success) {
    throw new AppError("Request validation failed", ERROR_CODES.validationFailed);
  }
  return result.data;
}

export function registerMiniAppApi(
  server: FastifyInstance,
  options: RegisterMiniAppApiOptions,
): void {
  server.get("/api/v1/bootstrap", async (request) => {
    const bootstrap = await options.meetingService.getBootstrap(
      actorFromRequest(request, options.botToken),
    );
    return success(request.id, {
      booking: bootstrap.booking,
      capabilities: {
        canBook: !bootstrap.blocked,
        canViewAdminQueue: bootstrap.role === "ADMIN",
      },
      user: {
        displayName:
          [bootstrap.user.firstName, bootstrap.user.lastName].filter(Boolean).join(" ") ||
          bootstrap.user.username ||
          "Пользователь Telegram",
        role: bootstrap.role,
      },
    });
  });

  server.get("/api/v1/booking/weeks", async (request) => {
    const query = parseOrThrow(
      z.object({ anchorDate: dateSchema }).strict().safeParse(request.query),
    );
    const week = await options.meetingService.getWeek(
      actorFromRequest(request, options.botToken),
      query.anchorDate,
    );
    return success(request.id, week);
  });

  server.get("/api/v1/booking/availability", async (request) => {
    const query = parseOrThrow(
      z
        .object({ durationMinutes: durationSchema, localDate: dateSchema })
        .strict()
        .safeParse(request.query),
    );
    const availability = await options.meetingService.getAvailableSlots(
      actorFromRequest(request, options.botToken),
      query.localDate,
      query.durationMinutes as MeetingDurationMinutes,
      request.id,
    );
    return success(request.id, {
      reason: availability.reason ?? null,
      slots: availability.slots.map((slot) => ({
        endsAtUtc: slot.endUtc.toISOString(),
        localDate: slot.localDate,
        localEndTime: slot.localEndTime,
        localStartTime: slot.localStartTime,
        startsAtUtc: slot.startUtc.toISOString(),
        timeZone: slot.timeZone,
        timeZoneLabel: slot.timeZoneLabel,
      })),
    });
  });

  server.post("/api/v1/meeting-requests", async (request, reply) => {
    const body = parseOrThrow(createRequestSchema.safeParse(request.body));
    const actor = actorFromRequest(request, options.botToken);
    const requestResult = await options.meetingService.createMeetingRequest(
      actor,
      {
        clientActionId: idempotencyKey(request),
        ...(body.description === undefined ? {} : { description: body.description }),
        durationMinutes: body.durationMinutes as MeetingDurationMinutes,
        guestEmail: body.guestEmail,
        startsAtUtc: new Date(body.startsAtUtc),
        subject: body.subject,
      },
      request.id,
    );
    await options.notifier?.adminNewRequest(requestResult);
    await reply.code(201).send(success(request.id, requestDto(requestResult)));
  });

  server.get("/api/v1/meeting-requests", async (request) => {
    const query = parseOrThrow(
      z
        .object({ limit: z.coerce.number().int().min(1).max(50).default(20) })
        .safeParse(request.query),
    );
    const requests = await options.meetingService.listOwnRequests(
      actorFromRequest(request, options.botToken),
      query.limit,
    );
    return success(request.id, { items: requests.map(requestDto) });
  });

  server.get("/api/v1/meeting-requests/:id", async (request) => {
    const params = parseOrThrow(z.object({ id: requestIdSchema }).safeParse(request.params));
    const meetingRequest = await options.meetingService.getRequest(
      actorFromRequest(request, options.botToken),
      params.id,
    );
    return success(request.id, requestDto(meetingRequest));
  });

  server.get("/api/v1/admin/meeting-requests", async (request) => {
    const actor = actorFromRequest(request, options.botToken);
    const requests = await options.meetingService.listPending(actor);
    return success(request.id, { items: requests.map(requestDto) });
  });

  server.post("/api/v1/admin/meeting-requests/:id/approve", async (request) => {
    idempotencyKey(request);
    const params = parseOrThrow(z.object({ id: requestIdSchema }).safeParse(request.params));
    const meetingRequest = await options.meetingService.approveRequest(
      actorFromRequest(request, options.botToken),
      params.id,
    );
    const user = await options.meetingService.findRequestUser(meetingRequest);
    if (user !== null) {
      await options.notifier?.requestApproved(meetingRequest, user.telegramId);
    }
    return success(request.id, requestDto(meetingRequest));
  });

  server.post("/api/v1/admin/meeting-requests/:id/reject", async (request) => {
    idempotencyKey(request);
    const params = parseOrThrow(z.object({ id: requestIdSchema }).safeParse(request.params));
    const body = parseOrThrow(rejectSchema.safeParse(request.body ?? {}));
    const meetingRequest = await options.meetingService.rejectRequest(
      actorFromRequest(request, options.botToken),
      params.id,
      body.reason,
    );
    const user = await options.meetingService.findRequestUser(meetingRequest);
    if (user !== null) {
      await options.notifier?.requestRejected(meetingRequest, user.telegramId);
    }
    return success(request.id, requestDto(meetingRequest));
  });
}

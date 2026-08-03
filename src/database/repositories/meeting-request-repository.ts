import { RequestStatus, type MeetingRequest } from "../../generated/prisma/client.js";
import type { AppLogger } from "../../observability/logger.js";
import { AppError, ERROR_CODES } from "../../shared/errors.js";
import type { DatabaseClient } from "../client.js";
import { executeDatabaseOperation } from "./support.js";

export interface MeetingRequestInput {
  clientActionId?: string;
  description?: string;
  durationMinutes: number;
  endsAt: Date;
  guestEmail: string;
  startsAt: Date;
  subject: string;
  timeZone: string;
  userId: string;
}

export interface TransitionOptions {
  expiresAt?: Date;
  googleEventId?: string;
  googleMeetUrl?: string;
  rejectionReason?: string;
}

const allowedTransitions: Readonly<Record<RequestStatus, ReadonlyArray<RequestStatus>>> = {
  [RequestStatus.DRAFT]: [RequestStatus.PENDING, RequestStatus.CANCELLED],
  [RequestStatus.PENDING]: [
    RequestStatus.APPROVED,
    RequestStatus.REJECTED,
    RequestStatus.EXPIRED,
    RequestStatus.CANCELLED,
    RequestStatus.SLOT_CONFLICT,
  ],
  [RequestStatus.APPROVED]: [RequestStatus.CANCELLED, RequestStatus.RESCHEDULED],
  [RequestStatus.REJECTED]: [],
  [RequestStatus.EXPIRED]: [],
  [RequestStatus.CANCELLED]: [],
  [RequestStatus.SLOT_CONFLICT]: [],
  [RequestStatus.RESCHEDULED]: [],
};

function validateMeetingInput(input: MeetingRequestInput): void {
  const durationMilliseconds = input.endsAt.getTime() - input.startsAt.getTime();

  if (
    input.durationMinutes <= 0 ||
    durationMilliseconds !== input.durationMinutes * 60_000 ||
    input.subject.trim().length === 0 ||
    input.guestEmail.trim().length === 0 ||
    (input.clientActionId !== undefined &&
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(
        input.clientActionId,
      ))
  ) {
    throw new AppError(
      "Meeting request data violates local invariants",
      ERROR_CODES.databaseConstraintViolation,
    );
  }

  try {
    new Intl.DateTimeFormat("en", { timeZone: input.timeZone }).format();
  } catch {
    throw new AppError("Meeting time zone is invalid", ERROR_CODES.databaseConstraintViolation);
  }
}

function createData(input: MeetingRequestInput) {
  return {
    clientActionId: input.clientActionId ?? null,
    description: input.description ?? null,
    durationMinutes: input.durationMinutes,
    endsAt: input.endsAt,
    guestEmail: input.guestEmail,
    startsAt: input.startsAt,
    subject: input.subject,
    timeZone: input.timeZone,
    userId: input.userId,
  };
}

export class MeetingRequestRepository {
  public constructor(
    private readonly client: DatabaseClient,
    private readonly logger: AppLogger,
  ) {}

  public findById(requestId: number): Promise<MeetingRequest | null> {
    return executeDatabaseOperation(this.logger, "database.request.find.failed", () =>
      this.client.meetingRequest.findUnique({ where: { id: requestId } }),
    );
  }

  public listByUser(userId: string, limit = 10): Promise<MeetingRequest[]> {
    return executeDatabaseOperation(this.logger, "database.request.user-list.failed", () =>
      this.client.meetingRequest.findMany({
        orderBy: { createdAt: "desc" },
        take: limit,
        where: { userId },
      }),
    );
  }

  public listPending(limit = 20): Promise<MeetingRequest[]> {
    return executeDatabaseOperation(this.logger, "database.request.pending-list.failed", () =>
      this.client.meetingRequest.findMany({
        orderBy: { createdAt: "asc" },
        take: limit,
        where: { status: RequestStatus.PENDING },
      }),
    );
  }

  public findByUserAndClientActionId(
    userId: string,
    clientActionId: string,
  ): Promise<MeetingRequest | null> {
    return executeDatabaseOperation(this.logger, "database.request.idempotency.find.failed", () =>
      this.client.meetingRequest.findUnique({
        where: { userId_clientActionId: { clientActionId, userId } },
      }),
    );
  }

  public listBlockingBetween(startUtc: Date, endUtc: Date): Promise<MeetingRequest[]> {
    return executeDatabaseOperation(this.logger, "database.request.blocking-list.failed", () =>
      this.client.meetingRequest.findMany({
        orderBy: { startsAt: "asc" },
        where: {
          endsAt: { gt: startUtc },
          OR: [{ status: RequestStatus.APPROVED }, { reservationActive: true }],
          startsAt: { lt: endUtc },
        },
      }),
    );
  }

  public createDraft(input: MeetingRequestInput): Promise<MeetingRequest> {
    validateMeetingInput(input);
    return executeDatabaseOperation(this.logger, "database.request.create.failed", async () => {
      const request = await this.client.meetingRequest.create({ data: createData(input) });
      this.logSuccess("database.request.created", request);
      return request;
    });
  }

  public reservePending(input: MeetingRequestInput, expiresAt: Date): Promise<MeetingRequest> {
    validateMeetingInput(input);

    if (expiresAt <= new Date()) {
      throw new AppError(
        "Pending request expiration must be in the future",
        ERROR_CODES.databaseConstraintViolation,
      );
    }

    return executeDatabaseOperation(this.logger, "database.request.reserve.failed", async () => {
      const request = await this.client.$transaction(async (transaction) => {
        if (input.clientActionId !== undefined) {
          const existing = await transaction.meetingRequest.findUnique({
            where: {
              userId_clientActionId: {
                clientActionId: input.clientActionId,
                userId: input.userId,
              },
            },
          });
          if (existing !== null) {
            const samePayload =
              existing.startsAt.getTime() === input.startsAt.getTime() &&
              existing.endsAt.getTime() === input.endsAt.getTime() &&
              existing.durationMinutes === input.durationMinutes &&
              existing.subject === input.subject &&
              existing.description === (input.description ?? null) &&
              existing.guestEmail === input.guestEmail &&
              existing.timeZone === input.timeZone;
            if (!samePayload) {
              throw new AppError(
                "Idempotency key was already used for another request",
                ERROR_CODES.idempotencyConflict,
              );
            }
            return existing;
          }
        }

        const conflict = await transaction.meetingRequest.findFirst({
          select: { id: true },
          where: {
            endsAt: { gt: input.startsAt },
            OR: [{ reservationActive: true }, { status: RequestStatus.APPROVED }],
            startsAt: { lt: input.endsAt },
          },
        });

        if (conflict !== null) {
          throw new AppError(
            "Requested slot is already reserved",
            ERROR_CODES.slotReservationConflict,
          );
        }

        return transaction.meetingRequest.create({
          data: {
            ...createData(input),
            expiresAt,
            reservationActive: true,
            status: RequestStatus.PENDING,
          },
        });
      });
      this.logSuccess("database.request.reserved", request);
      return request;
    });
  }

  public transitionStatus(
    requestId: number,
    expectedStatus: RequestStatus,
    nextStatus: RequestStatus,
    options: TransitionOptions = {},
    now = new Date(),
  ): Promise<MeetingRequest> {
    if (!allowedTransitions[expectedStatus].includes(nextStatus)) {
      throw new AppError(
        "Request status transition is not allowed",
        ERROR_CODES.invalidStatusTransition,
      );
    }

    if (nextStatus === RequestStatus.PENDING && options.expiresAt === undefined) {
      throw new AppError(
        "Pending request requires expiration",
        ERROR_CODES.databaseConstraintViolation,
      );
    }

    return executeDatabaseOperation(this.logger, "database.request.transition.failed", async () => {
      const updateResult = await this.client.meetingRequest.updateMany({
        data: {
          ...(options.expiresAt === undefined ? {} : { expiresAt: options.expiresAt }),
          ...(options.googleEventId === undefined ? {} : { googleEventId: options.googleEventId }),
          ...(options.googleMeetUrl === undefined ? {} : { googleMeetUrl: options.googleMeetUrl }),
          ...(options.rejectionReason === undefined
            ? {}
            : { rejectionReason: options.rejectionReason }),
          reservationActive: nextStatus === RequestStatus.PENDING,
          status: nextStatus,
          statusChangedAt: now,
        },
        where: { id: requestId, status: expectedStatus },
      });

      if (updateResult.count === 0) {
        const current = await this.client.meetingRequest.findUnique({
          select: { id: true, status: true },
          where: { id: requestId },
        });
        throw new AppError(
          current === null ? "Meeting request was not found" : "Request status has changed",
          current === null ? ERROR_CODES.entityNotFound : ERROR_CODES.invalidStatusTransition,
        );
      }

      const request = await this.client.meetingRequest.findUnique({ where: { id: requestId } });
      if (request === null) {
        throw new AppError("Meeting request was not found", ERROR_CODES.entityNotFound);
      }
      this.logSuccess("database.request.transitioned", request);
      return request;
    });
  }

  public listExpiredPending(now = new Date()): Promise<MeetingRequest[]> {
    return executeDatabaseOperation(this.logger, "database.request.expired.list.failed", () =>
      this.client.meetingRequest.findMany({
        orderBy: { expiresAt: "asc" },
        where: {
          expiresAt: { lte: now },
          reservationActive: true,
          status: RequestStatus.PENDING,
        },
      }),
    );
  }

  private logSuccess(event: string, request: MeetingRequest): void {
    this.logger.info({
      event,
      module: "database",
      requestId: request.id,
      requestStatus: request.status,
      result: "success",
    });
  }
}

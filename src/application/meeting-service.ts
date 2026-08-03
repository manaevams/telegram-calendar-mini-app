import { DateTime } from "luxon";

import type { Repositories } from "../database/repositories/index.js";
import {
  RequestStatus,
  type MeetingRequest,
  type ScheduleSettings,
  type User,
} from "../generated/prisma/client.js";
import type { CalendarGateway } from "../google/types.js";
import type { AppLogger } from "../observability/logger.js";
import { calculateAvailability } from "../scheduling/availability.js";
import { getBookingDateRange, getBookingWeek } from "../scheduling/weeks.js";
import type {
  AvailabilityResult,
  AvailableSlot,
  BookingWeek,
  MeetingDurationMinutes,
  ScheduleExceptionRule,
  ScheduleRules,
} from "../scheduling/types.js";
import { MEETING_DURATIONS } from "../scheduling/types.js";
import { AppError, ERROR_CODES } from "../shared/errors.js";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;

export interface TelegramActor {
  firstName?: string;
  lastName?: string;
  telegramId: string;
  username?: string;
}

export interface BookingBootstrap {
  blocked: boolean;
  booking: {
    durationsMinutes: readonly MeetingDurationMinutes[];
    earliestLocalDate: string;
    latestLocalDate: string;
    timeZone: string;
  };
  role: "ADMIN" | "USER";
  user: User;
}

export interface CreateMeetingRequestCommand {
  clientActionId?: string;
  description?: string;
  durationMinutes: MeetingDurationMinutes;
  guestEmail: string;
  startsAtUtc: Date;
  subject: string;
}

export interface MeetingServiceOptions {
  adminTelegramId: string;
  calendar: CalendarGateway;
  clock?: { now(): Date };
  logger: AppLogger;
  repositories: Repositories;
}

function scheduleRules(settings: ScheduleSettings): ScheduleRules {
  const workDays = Array.isArray(settings.workDays)
    ? settings.workDays.filter((value): value is number => typeof value === "number")
    : [];

  return {
    bookingHorizonDays: settings.bookingHorizonDays,
    bufferAfterMinutes: settings.bufferAfterMinutes,
    bufferBeforeMinutes: settings.bufferBeforeMinutes,
    dailyMeetingLimit: settings.dailyMeetingLimit,
    minimumLeadMinutes: settings.minimumLeadMinutes,
    slotStepMinutes: settings.slotStepMinutes,
    timeZone: settings.timeZone,
    workDays,
    workEndMinute: settings.workEndMinute,
    workStartMinute: settings.workStartMinute,
  };
}

function exceptionRule(
  exception: Awaited<ReturnType<Repositories["scheduleExceptions"]["listForDate"]>>[number],
): ScheduleExceptionRule {
  if (exception.isUnavailable) {
    return { isUnavailable: true, localDate: exception.localDate };
  }
  if (exception.startMinute === null || exception.endMinute === null) {
    throw new AppError("Schedule exception is incomplete", ERROR_CODES.scheduleInputInvalid);
  }
  return {
    endMinute: exception.endMinute,
    isUnavailable: false,
    localDate: exception.localDate,
    startMinute: exception.startMinute,
  };
}

function validateCommand(command: CreateMeetingRequestCommand): void {
  if (
    !MEETING_DURATIONS.includes(command.durationMinutes) ||
    Number.isNaN(command.startsAtUtc.getTime()) ||
    command.subject.trim().length < 3 ||
    command.subject.trim().length > 120 ||
    (command.description?.length ?? 0) > 1_000 ||
    !EMAIL_PATTERN.test(command.guestEmail)
  ) {
    throw new AppError("Meeting request input is invalid", ERROR_CODES.validationFailed);
  }
}

export class MeetingService {
  private readonly clock: { now(): Date };

  public constructor(private readonly options: MeetingServiceOptions) {
    this.clock = options.clock ?? { now: () => new Date() };
  }

  public isAdmin(actor: TelegramActor): boolean {
    return actor.telegramId === this.options.adminTelegramId;
  }

  public async getBootstrap(actor: TelegramActor): Promise<BookingBootstrap> {
    const [user, settings] = await Promise.all([
      this.upsertActor(actor),
      this.options.repositories.settings.getOrCreate(),
    ]);
    const blocked = (await this.options.repositories.blacklist.findActive(user.id)) !== null;
    const range = getBookingDateRange(this.clock.now(), scheduleRules(settings));

    return {
      blocked,
      booking: {
        durationsMinutes: MEETING_DURATIONS,
        earliestLocalDate: range.earliestDate,
        latestLocalDate: range.latestDate,
        timeZone: settings.timeZone,
      },
      role: this.isAdmin(actor) ? "ADMIN" : "USER",
      user,
    };
  }

  public async getWeek(actor: TelegramActor, anchorLocalDate: string): Promise<BookingWeek> {
    await this.requireCanBook(actor);
    const settings = await this.options.repositories.settings.getOrCreate();
    return getBookingWeek(anchorLocalDate, this.clock.now(), scheduleRules(settings));
  }

  public async getAvailableSlots(
    actor: TelegramActor,
    localDate: string,
    durationMinutes: MeetingDurationMinutes,
    correlationId?: string,
    excludeRequestId?: number,
  ): Promise<AvailabilityResult> {
    await this.requireCanBook(actor);
    return this.calculateDateAvailability(
      localDate,
      durationMinutes,
      correlationId,
      excludeRequestId,
    );
  }

  public async getUpcomingSlots(
    actor: TelegramActor,
    durationMinutes: MeetingDurationMinutes,
    correlationId?: string,
    dayCount = 14,
    limit = 8,
  ): Promise<AvailableSlot[]> {
    await this.requireCanBook(actor);
    const settings = await this.options.repositories.settings.getOrCreate();
    const rules = scheduleRules(settings);
    const firstDay = DateTime.fromJSDate(this.clock.now(), { zone: "utc" })
      .setZone(rules.timeZone)
      .startOf("day");
    const slots: AvailableSlot[] = [];

    for (
      let offset = 0;
      offset < Math.min(dayCount, rules.bookingHorizonDays + 1) && slots.length < limit;
      offset += 1
    ) {
      const localDate = firstDay.plus({ days: offset }).toISODate();
      if (localDate === null) continue;
      const result = await this.calculateDateAvailability(
        localDate,
        durationMinutes,
        correlationId,
      );
      slots.push(...result.slots.slice(0, limit - slots.length));
    }

    return slots;
  }

  public async createMeetingRequest(
    actor: TelegramActor,
    command: CreateMeetingRequestCommand,
    correlationId?: string,
  ): Promise<MeetingRequest> {
    validateCommand(command);
    const user = await this.upsertActor(actor);

    if (command.clientActionId !== undefined) {
      const existing = await this.options.repositories.requests.findByUserAndClientActionId(
        user.id,
        command.clientActionId,
      );
      if (existing !== null) {
        return this.options.repositories.requests.reservePending(
          {
            ...this.requestInput(user.id, command, existing.timeZone),
            clientActionId: command.clientActionId,
          },
          existing.expiresAt ?? new Date(this.clock.now().getTime() + 60_000),
        );
      }
    }

    await this.requireUserNotBlocked(user.id);
    const settings = await this.options.repositories.settings.getOrCreate();
    const rules = scheduleRules(settings);
    const localDate = DateTime.fromJSDate(command.startsAtUtc, { zone: "utc" })
      .setZone(rules.timeZone)
      .toISODate();
    if (localDate === null) {
      throw new AppError("Meeting start is invalid", ERROR_CODES.validationFailed);
    }

    const availability = await this.calculateDateAvailability(
      localDate,
      command.durationMinutes,
      correlationId,
    );
    const selectedSlot = availability.slots.find(
      (slot) => slot.startUtc.getTime() === command.startsAtUtc.getTime(),
    );
    if (selectedSlot === undefined) {
      throw new AppError("Requested slot is unavailable", ERROR_CODES.slotReservationConflict);
    }

    await this.options.repositories.users.updateLastEmail(user.id, command.guestEmail);
    return this.options.repositories.requests.reservePending(
      {
        ...this.requestInput(user.id, command, selectedSlot.timeZone),
        ...(command.clientActionId === undefined ? {} : { clientActionId: command.clientActionId }),
      },
      new Date(this.clock.now().getTime() + settings.approvalTtlHours * 60 * 60_000),
    );
  }

  public async listOwnRequests(actor: TelegramActor, limit = 20): Promise<MeetingRequest[]> {
    const user = await this.options.repositories.users.findByTelegramId(actor.telegramId);
    return user === null ? [] : this.options.repositories.requests.listByUser(user.id, limit);
  }

  public async getRequest(actor: TelegramActor, requestId: number): Promise<MeetingRequest> {
    const request = await this.options.repositories.requests.findById(requestId);
    if (request === null) {
      throw new AppError("Meeting request was not found", ERROR_CODES.entityNotFound);
    }
    if (this.isAdmin(actor)) return request;
    const user = await this.options.repositories.users.findByTelegramId(actor.telegramId);
    if (user === null || request.userId !== user.id) {
      throw new AppError("Meeting request was not found", ERROR_CODES.entityNotFound);
    }
    return request;
  }

  public async listPending(actor: TelegramActor, limit = 50): Promise<MeetingRequest[]> {
    this.requireAdmin(actor);
    return this.options.repositories.requests.listPending(limit);
  }

  public async approveRequest(actor: TelegramActor, requestId: number): Promise<MeetingRequest> {
    this.requireAdmin(actor);
    const request = await this.options.repositories.requests.findById(requestId);
    if (request === null) {
      throw new AppError("Meeting request was not found", ERROR_CODES.entityNotFound);
    }
    if (request.status === RequestStatus.APPROVED) return request;
    if (request.status !== RequestStatus.PENDING) {
      throw new AppError("Meeting request is already processed", ERROR_CODES.requestStateConflict);
    }
    if (request.expiresAt === null || request.expiresAt <= this.clock.now()) {
      await this.options.repositories.requests.transitionStatus(
        request.id,
        RequestStatus.PENDING,
        RequestStatus.EXPIRED,
      );
      throw new AppError("Meeting request has expired", ERROR_CODES.requestStateConflict);
    }

    const localDate = DateTime.fromJSDate(request.startsAt, { zone: "utc" })
      .setZone(request.timeZone)
      .toISODate();
    if (localDate === null) {
      throw new AppError("Meeting start is invalid", ERROR_CODES.validationFailed);
    }
    const availability = await this.calculateDateAvailability(
      localDate,
      request.durationMinutes as MeetingDurationMinutes,
      undefined,
      request.id,
    );
    if (
      !availability.slots.some(
        (slot) =>
          slot.startUtc.getTime() === request.startsAt.getTime() &&
          slot.endUtc.getTime() === request.endsAt.getTime(),
      )
    ) {
      return this.options.repositories.requests.transitionStatus(
        request.id,
        RequestStatus.PENDING,
        RequestStatus.SLOT_CONFLICT,
      );
    }

    const event = await this.options.calendar.createEvent({
      ...(request.description === null ? {} : { description: request.description }),
      endUtc: request.endsAt,
      guestEmail: request.guestEmail,
      requestId: request.id,
      startUtc: request.startsAt,
      subject: request.subject,
      timeZone: request.timeZone,
    });

    return this.options.repositories.requests.transitionStatus(
      request.id,
      RequestStatus.PENDING,
      RequestStatus.APPROVED,
      {
        googleEventId: event.eventId,
        ...(event.meetUrl === undefined ? {} : { googleMeetUrl: event.meetUrl }),
      },
    );
  }

  public async rejectRequest(
    actor: TelegramActor,
    requestId: number,
    reason?: string,
  ): Promise<MeetingRequest> {
    this.requireAdmin(actor);
    if ((reason?.length ?? 0) > 500) {
      throw new AppError("Rejection reason is too long", ERROR_CODES.validationFailed);
    }
    const request = await this.options.repositories.requests.findById(requestId);
    if (request === null) {
      throw new AppError("Meeting request was not found", ERROR_CODES.entityNotFound);
    }
    if (request.status === RequestStatus.REJECTED) return request;
    if (request.status !== RequestStatus.PENDING) {
      throw new AppError("Meeting request is already processed", ERROR_CODES.requestStateConflict);
    }
    return this.options.repositories.requests.transitionStatus(
      request.id,
      RequestStatus.PENDING,
      RequestStatus.REJECTED,
      { rejectionReason: reason?.trim() || "Отклонено администратором" },
    );
  }

  public async findRequestUser(request: MeetingRequest): Promise<User | null> {
    return this.options.repositories.users.findById(request.userId);
  }

  private requestInput(userId: string, command: CreateMeetingRequestCommand, timeZone: string) {
    return {
      ...(command.description === undefined ? {} : { description: command.description }),
      durationMinutes: command.durationMinutes,
      endsAt: new Date(command.startsAtUtc.getTime() + command.durationMinutes * 60_000),
      guestEmail: command.guestEmail,
      startsAt: command.startsAtUtc,
      subject: command.subject.trim(),
      timeZone,
      userId,
    };
  }

  private async calculateDateAvailability(
    localDate: string,
    durationMinutes: MeetingDurationMinutes,
    correlationId?: string,
    excludeRequestId?: number,
  ): Promise<AvailabilityResult> {
    const settings = await this.options.repositories.settings.getOrCreate();
    const rules = scheduleRules(settings);
    const localDay = DateTime.fromISO(localDate, { zone: rules.timeZone }).startOf("day");
    if (!localDay.isValid) {
      throw new AppError("Local date is invalid", ERROR_CODES.validationFailed);
    }
    const startUtc = localDay.toUTC().toJSDate();
    const endUtc = localDay.plus({ days: 1 }).toUTC().toJSDate();
    const [busyIntervals, localMeetings, exceptions] = await Promise.all([
      this.options.calendar.getBusyIntervals({ endUtc, startUtc }),
      this.options.repositories.requests.listBlockingBetween(startUtc, endUtc),
      this.options.repositories.scheduleExceptions.listForDate(localDate),
    ]);

    return calculateAvailability({
      busyIntervals,
      ...(correlationId === undefined ? {} : { correlationId }),
      durationMinutes,
      exceptions: exceptions.map(exceptionRule),
      localDate,
      localMeetings: localMeetings
        .filter((meeting) => meeting.id !== excludeRequestId)
        .map((meeting) => ({
          ...(meeting.expiresAt === null ? {} : { expiresAtUtc: meeting.expiresAt }),
          endUtc: meeting.endsAt,
          startUtc: meeting.startsAt,
          status: meeting.status === RequestStatus.APPROVED ? "APPROVED" : "PENDING",
        })),
      logger: this.options.logger,
      nowUtc: this.clock.now(),
      rules,
    });
  }

  private async requireCanBook(actor: TelegramActor): Promise<User> {
    const user = await this.upsertActor(actor);
    await this.requireUserNotBlocked(user.id);
    return user;
  }

  private async requireUserNotBlocked(userId: string): Promise<void> {
    if ((await this.options.repositories.blacklist.findActive(userId)) !== null) {
      throw new AppError("User is blocked from booking", ERROR_CODES.authorizationFailed);
    }
  }

  private requireAdmin(actor: TelegramActor): void {
    if (!this.isAdmin(actor)) {
      throw new AppError("Administrator access is required", ERROR_CODES.authorizationFailed);
    }
  }

  private upsertActor(actor: TelegramActor): Promise<User> {
    return this.options.repositories.users.upsertTelegramProfile({
      ...(actor.firstName === undefined ? {} : { firstName: actor.firstName }),
      ...(actor.lastName === undefined ? {} : { lastName: actor.lastName }),
      telegramId: actor.telegramId,
      ...(actor.username === undefined ? {} : { username: actor.username }),
    });
  }
}

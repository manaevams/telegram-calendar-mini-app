import { telegram } from "./telegram";

export type Role = "ADMIN" | "USER";
export type RequestStatus =
  | "APPROVED"
  | "CANCELLED"
  | "DRAFT"
  | "EXPIRED"
  | "PENDING"
  | "REJECTED"
  | "RESCHEDULED"
  | "SLOT_CONFLICT";

export interface Bootstrap {
  booking: {
    durationsMinutes: number[];
    earliestLocalDate: string;
    latestLocalDate: string;
    timeZone: string;
  };
  capabilities: {
    canBook: boolean;
    canViewAdminQueue: boolean;
  };
  user: {
    displayName: string;
    role: Role;
  };
}

export interface Week {
  dates: Array<{ inBookingHorizon: boolean; localDate: string }>;
  hasNext: boolean;
  hasPrevious: boolean;
  weekEndDate: string;
  weekStartDate: string;
}

export interface Slot {
  endsAtUtc: string;
  localDate: string;
  localEndTime: string;
  localStartTime: string;
  startsAtUtc: string;
  timeZone: string;
  timeZoneLabel: string;
}

export interface MeetingRequest {
  description: string | null;
  durationMinutes: number;
  endsAtUtc: string;
  expiresAtUtc: string | null;
  googleMeetUrl: string | null;
  guestEmail: string;
  id: number;
  rejectionReason: string | null;
  startsAtUtc: string;
  status: RequestStatus;
  subject: string;
  timeZone: string;
}

interface ApiEnvelope<T> {
  data: T;
}

interface CreateRequest {
  description?: string;
  durationMinutes: number;
  guestEmail: string;
  startsAtUtc: string;
  subject: string;
}

const isLocalDemo = ["127.0.0.1", "localhost"].includes(window.location.hostname);
const demoAdmin = new URLSearchParams(window.location.search).get("admin") === "1";
let mockRequests: MeetingRequest[] = [
  {
    description: "Обсудить структуру и следующие шаги",
    durationMinutes: 30,
    endsAtUtc: new Date(Date.now() + 86_400_000 + 1_800_000).toISOString(),
    expiresAtUtc: new Date(Date.now() + 172_800_000).toISOString(),
    googleMeetUrl: null,
    guestEmail: "maria@example.com",
    id: 24,
    rejectionReason: null,
    startsAtUtc: new Date(Date.now() + 86_400_000).toISOString(),
    status: "PENDING",
    subject: "Консультация по проекту",
    timeZone: "Asia/Yekaterinburg",
  },
];

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function monday(date: Date): Date {
  const copy = new Date(date);
  const day = copy.getUTCDay() || 7;
  copy.setUTCDate(copy.getUTCDate() - day + 1);
  return copy;
}

function mockWeek(anchor: string): Week {
  const start = monday(new Date(`${anchor}T12:00:00Z`));
  const dates = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(start);
    date.setUTCDate(start.getUTCDate() + index);
    return { inBookingHorizon: date >= monday(new Date()), localDate: isoDate(date) };
  });
  return {
    dates,
    hasNext: true,
    hasPrevious: start > monday(new Date()),
    weekEndDate: dates[6]?.localDate ?? anchor,
    weekStartDate: dates[0]?.localDate ?? anchor,
  };
}

function mockSlots(localDate: string, durationMinutes: number): Slot[] {
  const weekday = new Date(`${localDate}T12:00:00Z`).getUTCDay();
  if (weekday === 0 || weekday === 6) return [];
  return ["10:00", "11:30", "14:00", "16:30"].map((time) => {
    const start = new Date(`${localDate}T${time}:00+05:00`);
    const end = new Date(start.getTime() + durationMinutes * 60_000);
    const localEnd = new Date(`1970-01-01T${time}:00Z`);
    localEnd.setUTCMinutes(localEnd.getUTCMinutes() + durationMinutes);
    return {
      endsAtUtc: end.toISOString(),
      localDate,
      localEndTime: localEnd.toISOString().slice(11, 16),
      localStartTime: time,
      startsAtUtc: start.toISOString(),
      timeZone: "Asia/Yekaterinburg",
      timeZoneLabel: "Екатеринбург · МСК+2",
    };
  });
}

async function realRequest<T>(
  path: string,
  init?: RequestInit & { idempotent?: boolean },
): Promise<T> {
  if (telegram?.initData === undefined || telegram.initData.length === 0) {
    throw new Error("Откройте приложение из Telegram");
  }
  const headers = new Headers(init?.headers);
  headers.set("Authorization", `tma ${telegram.initData}`);
  if (init?.body !== undefined) headers.set("Content-Type", "application/json");
  if (init?.idempotent === true) headers.set("Idempotency-Key", crypto.randomUUID());
  const response = await fetch(path, { ...init, headers });
  const payload = (await response.json()) as
    ApiEnvelope<T> | { error: { code: string; message: string } };
  if (!response.ok || !("data" in payload)) {
    throw new Error("error" in payload ? payload.error.message : "Не удалось выполнить запрос");
  }
  return payload.data;
}

export const api = {
  async bootstrap(): Promise<Bootstrap> {
    if (!isLocalDemo) return realRequest("/api/v1/bootstrap");
    const today = isoDate(new Date());
    const latest = new Date();
    latest.setUTCDate(latest.getUTCDate() + 30);
    return {
      booking: {
        durationsMinutes: [15, 30, 45, 60, 90],
        earliestLocalDate: today,
        latestLocalDate: isoDate(latest),
        timeZone: "Asia/Yekaterinburg",
      },
      capabilities: { canBook: true, canViewAdminQueue: demoAdmin },
      user: { displayName: "Мария", role: demoAdmin ? "ADMIN" : "USER" },
    };
  },

  async getWeek(anchorDate: string): Promise<Week> {
    return isLocalDemo
      ? mockWeek(anchorDate)
      : realRequest(`/api/v1/booking/weeks?anchorDate=${encodeURIComponent(anchorDate)}`);
  },

  async getSlots(localDate: string, durationMinutes: number): Promise<Slot[]> {
    if (isLocalDemo) return mockSlots(localDate, durationMinutes);
    const result = await realRequest<{ slots: Slot[] }>(
      `/api/v1/booking/availability?localDate=${encodeURIComponent(localDate)}&durationMinutes=${durationMinutes.toString()}`,
    );
    return result.slots;
  },

  async createMeeting(input: CreateRequest): Promise<MeetingRequest> {
    if (isLocalDemo) {
      const request: MeetingRequest = {
        description: input.description ?? null,
        durationMinutes: input.durationMinutes,
        endsAtUtc: new Date(
          new Date(input.startsAtUtc).getTime() + input.durationMinutes * 60_000,
        ).toISOString(),
        expiresAtUtc: new Date(Date.now() + 172_800_000).toISOString(),
        googleMeetUrl: null,
        guestEmail: input.guestEmail,
        id: Math.max(24, ...mockRequests.map(({ id }) => id)) + 1,
        rejectionReason: null,
        startsAtUtc: input.startsAtUtc,
        status: "PENDING",
        subject: input.subject,
        timeZone: "Asia/Yekaterinburg",
      };
      mockRequests = [request, ...mockRequests];
      return request;
    }
    return realRequest("/api/v1/meeting-requests", {
      body: JSON.stringify(input),
      idempotent: true,
      method: "POST",
    });
  },

  async listMine(): Promise<MeetingRequest[]> {
    if (isLocalDemo) return mockRequests;
    return (await realRequest<{ items: MeetingRequest[] }>("/api/v1/meeting-requests")).items;
  },

  async listPending(): Promise<MeetingRequest[]> {
    if (isLocalDemo) return mockRequests.filter(({ status }) => status === "PENDING");
    return (await realRequest<{ items: MeetingRequest[] }>("/api/v1/admin/meeting-requests")).items;
  },

  async approve(id: number): Promise<MeetingRequest> {
    if (isLocalDemo) {
      const request = mockRequests.find((item) => item.id === id);
      if (request === undefined) throw new Error("Заявка не найдена");
      request.status = "APPROVED";
      request.googleMeetUrl = "https://meet.google.com/demo-meet";
      return request;
    }
    return realRequest(`/api/v1/admin/meeting-requests/${id.toString()}/approve`, {
      idempotent: true,
      method: "POST",
    });
  },

  async reject(id: number): Promise<MeetingRequest> {
    if (isLocalDemo) {
      const request = mockRequests.find((item) => item.id === id);
      if (request === undefined) throw new Error("Заявка не найдена");
      request.status = "REJECTED";
      request.rejectionReason = "Время не подходит";
      return request;
    }
    return realRequest(`/api/v1/admin/meeting-requests/${id.toString()}/reject`, {
      body: JSON.stringify({ reason: "Время не подходит" }),
      idempotent: true,
      method: "POST",
    });
  },
};

export const demoMode = isLocalDemo;

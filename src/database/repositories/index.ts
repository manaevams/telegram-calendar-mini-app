import type { AppLogger } from "../../observability/logger.js";
import type { DatabaseClient } from "../client.js";
import { AuditLogRepository } from "./audit-log-repository.js";
import { BlacklistRepository } from "./blacklist-repository.js";
import { MeetingRequestRepository } from "./meeting-request-repository.js";
import { ScheduleExceptionRepository } from "./schedule-exception-repository.js";
import { SettingsRepository } from "./settings-repository.js";
import { UserRepository } from "./user-repository.js";

export interface Repositories {
  auditLogs: AuditLogRepository;
  blacklist: BlacklistRepository;
  requests: MeetingRequestRepository;
  scheduleExceptions: ScheduleExceptionRepository;
  settings: SettingsRepository;
  users: UserRepository;
}

export function createRepositories(client: DatabaseClient, logger: AppLogger): Repositories {
  return {
    auditLogs: new AuditLogRepository(client, logger),
    blacklist: new BlacklistRepository(client, logger),
    requests: new MeetingRequestRepository(client, logger),
    scheduleExceptions: new ScheduleExceptionRepository(client, logger),
    settings: new SettingsRepository(client, logger),
    users: new UserRepository(client, logger),
  };
}

export { AuditLogRepository } from "./audit-log-repository.js";
export { BlacklistRepository } from "./blacklist-repository.js";
export { MeetingRequestRepository } from "./meeting-request-repository.js";
export { ScheduleExceptionRepository } from "./schedule-exception-repository.js";
export { SettingsRepository } from "./settings-repository.js";
export { UserRepository } from "./user-repository.js";

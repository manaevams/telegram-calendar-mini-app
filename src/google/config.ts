import { z } from "zod";

import { AppError, ERROR_CODES } from "../shared/errors.js";

const oauthSchema = z.object({
  GOOGLE_CLIENT_ID: z.string().trim().min(1),
  GOOGLE_CLIENT_SECRET: z.string().trim().min(1),
  GOOGLE_REDIRECT_URI: z.url(),
});

const calendarSchema = oauthSchema.extend({
  GOOGLE_CALENDAR_ID: z.string().trim().min(1),
  GOOGLE_REFRESH_TOKEN: z.string().trim().min(1),
});

export interface GoogleOAuthConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

export interface GoogleCalendarConfig extends GoogleOAuthConfig {
  calendarId: string;
  refreshToken: string;
}

export class GoogleConfigurationError extends AppError {
  public readonly fields: ReadonlyArray<string>;

  public constructor(fields: ReadonlyArray<string>) {
    super("Google configuration is invalid", ERROR_CODES.googleConfigurationInvalid);
    this.fields = fields;
  }
}

function invalidFields(error: z.ZodError): string[] {
  return error.issues.map((issue) => issue.path.join("."));
}

export function loadGoogleOAuthConfig(
  environment: NodeJS.ProcessEnv = process.env,
): Readonly<GoogleOAuthConfig> {
  const result = oauthSchema.safeParse(environment);
  if (!result.success) {
    throw new GoogleConfigurationError(invalidFields(result.error));
  }

  return Object.freeze({
    clientId: result.data.GOOGLE_CLIENT_ID,
    clientSecret: result.data.GOOGLE_CLIENT_SECRET,
    redirectUri: result.data.GOOGLE_REDIRECT_URI,
  });
}

export function loadGoogleCalendarConfig(
  environment: NodeJS.ProcessEnv = process.env,
): Readonly<GoogleCalendarConfig> {
  const result = calendarSchema.safeParse(environment);
  if (!result.success) {
    throw new GoogleConfigurationError(invalidFields(result.error));
  }

  return Object.freeze({
    calendarId: result.data.GOOGLE_CALENDAR_ID,
    clientId: result.data.GOOGLE_CLIENT_ID,
    clientSecret: result.data.GOOGLE_CLIENT_SECRET,
    redirectUri: result.data.GOOGLE_REDIRECT_URI,
    refreshToken: result.data.GOOGLE_REFRESH_TOKEN,
  });
}

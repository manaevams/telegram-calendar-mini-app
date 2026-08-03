import { google } from "googleapis";

import type { AppLogger } from "../observability/logger.js";
import { AppError, ERROR_CODES } from "../shared/errors.js";
import type { GoogleOAuthConfig } from "./config.js";

export const GOOGLE_CALENDAR_SCOPES = [
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/calendar.events.freebusy",
] as const;

export type GoogleOAuthClient = InstanceType<typeof google.auth.OAuth2>;

export function createGoogleOAuthClient(config: GoogleOAuthConfig): GoogleOAuthClient {
  return new google.auth.OAuth2(config.clientId, config.clientSecret, config.redirectUri);
}

export function generateGoogleAuthorizationUrl(client: GoogleOAuthClient, state: string): string {
  if (state.length < 16) {
    throw new AppError("OAuth state is too short", ERROR_CODES.googleValidationFailed);
  }

  return client.generateAuthUrl({
    access_type: "offline",
    include_granted_scopes: true,
    prompt: "consent",
    scope: [...GOOGLE_CALENDAR_SCOPES],
    state,
  });
}

export async function exchangeGoogleAuthorizationCode(
  client: GoogleOAuthClient,
  authorizationCode: string,
  logger: AppLogger,
): Promise<{ refreshToken: string }> {
  if (authorizationCode.trim().length === 0) {
    throw new AppError("OAuth authorization code is empty", ERROR_CODES.googleValidationFailed);
  }

  logger.info({
    event: "google.oauth.exchange.started",
    module: "google-calendar",
    result: "started",
  });

  try {
    const response = await client.getToken(authorizationCode);
    const refreshToken = response.tokens.refresh_token;
    if (refreshToken === null || refreshToken === undefined || refreshToken.length === 0) {
      throw new AppError(
        "Google did not return a refresh token",
        ERROR_CODES.googleAuthenticationFailed,
      );
    }
    logger.info({
      event: "google.oauth.exchange.completed",
      module: "google-calendar",
      refreshTokenReceived: true,
      result: "success",
    });
    return { refreshToken };
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    throw new AppError("Google OAuth exchange failed", ERROR_CODES.googleAuthenticationFailed, {
      cause: error,
    });
  }
}

export function configureGoogleRefreshToken(client: GoogleOAuthClient, refreshToken: string): void {
  if (refreshToken.trim().length === 0) {
    throw new AppError("Google refresh token is empty", ERROR_CODES.googleValidationFailed);
  }
  client.setCredentials({ refresh_token: refreshToken });
}

import { mapGoogleError } from "../../src/google/errors.js";
import { ERROR_CODES } from "../../src/shared/errors.js";
import { fakeGoogleError } from "./helpers.js";

describe("Google API error mapping", () => {
  it.each([
    [401, undefined, ERROR_CODES.googleAuthenticationFailed],
    [403, "rateLimitExceeded", ERROR_CODES.googleRateLimited],
    [404, undefined, ERROR_CODES.googleCalendarNotFound],
    [409, undefined, ERROR_CODES.googleConflict],
    [400, undefined, ERROR_CODES.googleValidationFailed],
    [429, undefined, ERROR_CODES.googleRateLimited],
    [503, undefined, ERROR_CODES.googleNetworkFailed],
    [418, undefined, ERROR_CODES.googleOperationFailed],
  ] as const)("maps HTTP %i to a safe category", (status, reason, expectedCode) => {
    const error = mapGoogleError(fakeGoogleError(status, reason));

    expect(error.code).toBe(expectedCode);
    expect(error.message).not.toContain(String(status));
    expect(error.message).not.toContain(reason ?? "private-google-error");
  });
});

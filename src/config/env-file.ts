import { AppError, ERROR_CODES } from "../shared/errors.js";

type LoadEnvFile = (path?: string) => void;

function isMissingFileError(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

export function loadLocalEnvironmentFile(
  path = ".env",
  loadEnvFile: LoadEnvFile = (pathToLoad) => process.loadEnvFile(pathToLoad),
): boolean {
  try {
    loadEnvFile(path);
    return true;
  } catch (error) {
    if (isMissingFileError(error)) {
      return false;
    }

    throw new AppError(
      "Local environment file could not be loaded",
      ERROR_CODES.configurationInvalid,
      { cause: error },
    );
  }
}

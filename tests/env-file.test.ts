import { loadLocalEnvironmentFile } from "../src/config/env-file.js";
import { AppError, ERROR_CODES } from "../src/shared/errors.js";

describe("loadLocalEnvironmentFile", () => {
  it("loads the requested file when it exists", () => {
    const loader = vi.fn<(path?: string) => void>();

    expect(loadLocalEnvironmentFile("custom.env", loader)).toBe(true);
    expect(loader).toHaveBeenCalledWith("custom.env");
  });

  it("allows a missing local file so strict configuration can report missing fields", () => {
    const loader = (): never => {
      const error = new Error("missing") as NodeJS.ErrnoException;
      error.code = "ENOENT";
      throw error;
    };

    expect(loadLocalEnvironmentFile(".env", loader)).toBe(false);
  });

  it("converts other file failures into a safe configuration error", () => {
    const loader = (): never => {
      throw new Error("unreadable");
    };

    expect.assertions(2);

    try {
      loadLocalEnvironmentFile(".env", loader);
    } catch (error) {
      expect(error).toBeInstanceOf(AppError);
      expect((error as AppError).code).toBe(ERROR_CODES.configurationInvalid);
    }
  });
});

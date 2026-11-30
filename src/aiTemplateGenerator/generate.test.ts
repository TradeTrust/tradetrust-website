import { generateTemplate } from "./generate";
import { shrinkForUpload } from "./shrinkForUpload";
import { UPLOAD_CAP_BYTES } from "./types";

jest.mock("./shrinkForUpload", () => {
  class PdfPageLimitError extends Error {
    constructor() {
      super("PDF_TOO_MANY_PAGES");
      this.name = "PdfPageLimitError";
    }
  }
  return {
    PdfPageLimitError,
    shrinkForUpload: jest.fn(),
  };
});

const shrink = shrinkForUpload as jest.MockedFunction<typeof shrinkForUpload>;
const { PdfPageLimitError } = jest.requireMock("./shrinkForUpload") as {
  PdfPageLimitError: new () => Error;
};

describe("generateTemplate upload checks", () => {
  const file = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], "scan.pdf", { type: "application/pdf" });

  beforeEach(() => {
    shrink.mockReset();
    (global.fetch as jest.Mock).mockClear();
  });

  it("returns the page-limit error and does not call generate", async () => {
    shrink.mockRejectedValue(new PdfPageLimitError());
    await expect(generateTemplate("token", file)).resolves.toEqual({ ok: false, code: "PDF_TOO_MANY_PAGES" });
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("keeps the size rejection when the reduced file still cannot fit", async () => {
    shrink.mockResolvedValue(new File([new Uint8Array(UPLOAD_CAP_BYTES + 1)], "scan.pdf", { type: "application/pdf" }));
    await expect(generateTemplate("token", file)).resolves.toEqual({ ok: false, code: "FILE_TOO_LARGE" });
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("reports an unreadable file when reduction fails for another reason", async () => {
    shrink.mockRejectedValue(new Error("boom"));
    await expect(generateTemplate("token", file)).resolves.toEqual({ ok: false, code: "UNREADABLE_FILE" });
    expect(global.fetch).not.toHaveBeenCalled();
  });
});

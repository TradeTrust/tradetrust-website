import { PdfPageLimitError, shrinkForUpload } from "./shrinkForUpload";
import { MAX_PDF_PAGES, UPLOAD_CAP_BYTES } from "./types";

const mockPdf = {
  numPages: 1,
  pagesRead: [] as number[],
  destroy: jest.fn(async () => undefined),
};

jest.mock(
  "!!file-loader!pdfjs-dist/legacy/build/pdf.worker.min.js",
  () => ({
    __esModule: true,
    default: "pdf.worker.min.js",
  }),
  { virtual: true }
);

jest.mock("pdfjs-dist/legacy/build/pdf", () => ({
  GlobalWorkerOptions: { workerSrc: "" },
  getDocument: () => ({
    promise: Promise.resolve({
      get numPages() {
        return mockPdf.numPages;
      },
      getPage: (page: number) => {
        mockPdf.pagesRead.push(page);
        return Promise.resolve({
          getViewport: () => ({ width: 8, height: 8 }),
          render: () => ({ promise: Promise.resolve() }),
        });
      },
      destroy: () => mockPdf.destroy(),
    }),
  }),
}));

function oversized(name: string): File {
  const bytes = new Uint8Array(UPLOAD_CAP_BYTES + 1);
  const file = new File([bytes], name, { type: "application/pdf" });
  if (typeof file.arrayBuffer !== "function") {
    Object.defineProperty(file, "arrayBuffer", { value: async () => bytes.buffer });
  }
  return file;
}

describe("shrinkForUpload", () => {
  beforeEach(() => {
    mockPdf.numPages = 1;
    mockPdf.pagesRead = [];
    mockPdf.destroy.mockClear();
  });

  it("leaves a file under 4 MB unchanged", async () => {
    const file = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "scan.png", { type: "image/png" });
    await expect(shrinkForUpload(file)).resolves.toBe(file);
    expect(UPLOAD_CAP_BYTES).toBe(4 * 1024 * 1024);
  });

  it("rejects a PDF over the page limit before any page is dropped", async () => {
    mockPdf.numPages = MAX_PDF_PAGES + 1;
    await expect(shrinkForUpload(oversized("long.pdf"))).rejects.toBeInstanceOf(PdfPageLimitError);
    expect(mockPdf.pagesRead).toEqual([]);
    expect(mockPdf.destroy).toHaveBeenCalledTimes(1);
  });

  it("does not reject a PDF that is within the page limit", async () => {
    mockPdf.numPages = MAX_PDF_PAGES;
    const error = await shrinkForUpload(oversized("three.pdf")).then(
      () => null,
      (caught: unknown) => caught
    );
    expect(error).not.toBeInstanceOf(PdfPageLimitError);
    expect(mockPdf.pagesRead[0]).toBe(1);
  });
});

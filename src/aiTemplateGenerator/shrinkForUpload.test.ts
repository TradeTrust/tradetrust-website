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

  it("returns a PDF within the upload cap when the page count is within the limit", async () => {
    mockPdf.numPages = MAX_PDF_PAGES;
    const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x08, 0x08, 0x00, 0x01, 0x00, 0x01, 0x01]);
    const getContext = HTMLCanvasElement.prototype.getContext;
    const toBlob = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.getContext = jest.fn(() => ({})) as unknown as typeof getContext;
    HTMLCanvasElement.prototype.toBlob = jest.fn((callback: BlobCallback) => {
      callback(new Blob([jpeg], { type: "image/jpeg" }));
    }) as unknown as typeof toBlob;
    try {
      const file = await shrinkForUpload(oversized("three.pdf"));
      expect(file.type).toBe("application/pdf");
      expect(file.name).toBe("three.pdf");
      expect(file.size).toBeGreaterThan(0);
      expect(file.size).toBeLessThanOrEqual(UPLOAD_CAP_BYTES);
      expect(new TextDecoder().decode(new Uint8Array(await file.arrayBuffer()).slice(0, 5))).toBe("%PDF-");
      expect(mockPdf.pagesRead.slice(0, MAX_PDF_PAGES)).toEqual(
        Array.from({ length: MAX_PDF_PAGES }, (_, index) => index + 1)
      );
    } finally {
      HTMLCanvasElement.prototype.getContext = getContext;
      HTMLCanvasElement.prototype.toBlob = toBlob;
    }
  });
});

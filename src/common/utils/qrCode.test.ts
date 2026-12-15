import { decodeQrCode, encodeQrCode } from "./qrCode";

const payload = {
  type: "DOCUMENT",
  payload: { uri: "https://example.com/storage/1?a=b", key: "abc", redirect: "https://ref.tradetrust.io/" },
};

describe("qrCode", () => {
  it("decodes what it encodes", () => {
    const qrCode = encodeQrCode(payload);
    expect(qrCode.startsWith("https://actions.tradetrust.io?q=")).toBe(true);
    expect(decodeQrCode(qrCode)).toEqual(payload);
  });

  it("accepts a slash before the query", () => {
    expect(decodeQrCode(encodeQrCode(payload).replace("io?q=", "io/?q="))).toEqual(payload);
  });

  it("rejects a QR code made for another environment", () => {
    const devQrCode = encodeQrCode(payload).replace("actions.tradetrust.io", "actions.dev.tradetrust.io");
    expect(() => decodeQrCode(devQrCode)).toThrow("QR Code is not formatted to TradeTrust specifications");
  });
});

import { Blob as NodeBlob } from "buffer";
import { execFileSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { ReadableStream, WritableStream } from "stream/web";
import zlib from "zlib";
import { compressTemplate, decompressInlineHtmlTemplate, DocumentBuilder, RenderMethod } from "@trustvc/trustvc";
import { TemplateFiles } from "./generate";
import { draftFromFiles, templateZip } from "./templateFiles";

const files: TemplateFiles = {
  documentType: "certificate-of-origin",
  template:
    '<h1>Certificate of Origin</h1><span data-field="exporterName"></span><img data-field="institutionSeal" alt="seal">',
  stylesheet: ".page { color: #424448; }",
  credentialSubject: {
    exporterName: { key: "Name", value: "Treasury Wine Estates" },
    institutionSeal: { key: "Seal", value: "" },
  },
  context: {
    "@context": {
      exporterName: "https://example.test/exporterName",
      institutionSeal: "https://example.test/institutionSeal",
    },
  },
  fields: [],
  attemptsRemaining: 2,
};

const renderer: RenderMethod = {
  id: "https://generic-templates.tradetrust.io",
  type: "EMBEDDED_RENDERER",
  templateName: "certificate-of-origin",
};

/** Published TrustVC test key. It signs fixtures only and does not control funds. */
const testKey = {
  "@context": "https://w3id.org/security/multikey/v1",
  id: "did:web:trustvc.github.io:did:1#multikey-1",
  type: "Multikey",
  controller: "did:web:trustvc.github.io:did:1",
  publicKeyMultibase: "zDnaemDNwi4G5eTzGfRooFFu5Kns3be6yfyVNtiaMhWkZbwtc",
  secretKeyMultibase: "z42tmUXTVn3n9BihE6NhdMpvVBTnFTgmb6fw18o5Ud6puhRW",
};

function unzip(bytes: Uint8Array): Record<string, string> {
  const found: Record<string, string> = {};
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 0;
  while (offset + 30 <= bytes.length && view.getUint32(offset, true) === 0x04034b50) {
    const nameLength = view.getUint16(offset + 26, true);
    const extraLength = view.getUint16(offset + 28, true);
    const size = view.getUint32(offset + 18, true);
    const nameAt = offset + 30;
    const dataAt = nameAt + nameLength + extraLength;
    const name = new TextDecoder().decode(bytes.slice(nameAt, nameAt + nameLength));
    found[name] = new TextDecoder().decode(bytes.slice(dataAt, dataAt + size));
    offset = dataAt + size;
  }
  return found;
}

async function downloadedFiles(): Promise<Record<string, string>> {
  const blob = templateZip(files.documentType, draftFromFiles(files));
  return unzip(new Uint8Array(await blob.arrayBuffer()));
}

function credentialFrom(archive: Record<string, string>, compressed: string): string {
  const subject = JSON.parse(archive["credentialSubject.json"]) as {
    credentialSubject: Record<string, { value: string }>;
  };
  const values: Record<string, string> = {};
  Object.entries(subject.credentialSubject).forEach(([name, entry]) => {
    values[name] = entry.value;
  });
  const builder = new DocumentBuilder(JSON.parse(archive["context.json"]))
    .credentialSubject(values)
    .renderMethod(renderer)
    .inlineHtmlTemplate(compressed);
  return builder.toString();
}

function codecStream(format: "gzip" | "gunzip"): { readable: ReadableStream; writable: WritableStream } {
  const codec = format === "gzip" ? zlib.createGzip() : zlib.createGunzip();
  let controller: ReadableStreamDefaultController<Uint8Array>;
  const readable = new ReadableStream<Uint8Array>({
    start(next) {
      controller = next;
      codec.on("data", (chunk: Buffer) => controller.enqueue(new Uint8Array(chunk)));
      codec.on("end", () => controller.close());
      codec.on("error", (error) => controller.error(error));
    },
  });
  const writable = new WritableStream<Uint8Array>({
    write(chunk) {
      return new Promise((resolve, reject) => {
        codec.write(Buffer.from(chunk), (error) => (error ? reject(error) : resolve()));
      });
    },
    close() {
      codec.end();
    },
  });
  return { readable, writable };
}

/** jsdom has no CompressionStream and its Blob cannot be read back. Node's Blob and zlib cover both. */
function installCompression(): void {
  global.Blob = NodeBlob as typeof Blob;
  const streams = global as typeof globalThis & {
    CompressionStream?: new (format: string) => { readable: ReadableStream; writable: WritableStream };
    DecompressionStream?: new (format: string) => { readable: ReadableStream; writable: WritableStream };
  };
  if (!streams.CompressionStream) {
    streams.CompressionStream = class CompressionStream {
      readable: ReadableStream;
      writable: WritableStream;
      constructor(format: string) {
        if (format !== "gzip") throw new Error(format);
        const stream = codecStream("gzip");
        this.readable = stream.readable;
        this.writable = stream.writable;
      }
    };
  }
  if (!streams.DecompressionStream) {
    streams.DecompressionStream = class DecompressionStream {
      readable: ReadableStream;
      writable: WritableStream;
      constructor(format: string) {
        if (format !== "gzip") throw new Error(format);
        const stream = codecStream("gunzip");
        this.readable = stream.readable;
        this.writable = stream.writable;
      }
    };
  }
}

describe("downloaded template with TrustVC", () => {
  beforeAll(() => {
    installCompression();
  });
  it("round-trips the zip through the TrustVC SDK", async () => {
    const archive = await downloadedFiles();
    expect(archive["certificate-of-origin.template.html"]).toContain('data-field="exporterName"');
    expect(archive["certificate-of-origin.template.html"]).toContain('data-field-src="institutionSeal"');
    expect(archive["certificate-of-origin.template.html"]).not.toContain('data-field="institutionSeal"');
    expect(JSON.parse(archive["credentialSubject.json"]).credentialSubject.exporterName.value).toBe("");

    const compressed = await compressTemplate({
      templateName: "certificate-of-origin",
      html: archive["certificate-of-origin.template.html"],
      css: archive["certificate-of-origin.template.css"],
    });
    const credential = JSON.parse(credentialFrom(archive, compressed)) as {
      renderMethod: Array<{ type: string; template?: string }>;
    };
    expect(credential.renderMethod.map((entry) => entry.type)).toEqual(["EMBEDDED_RENDERER", "INLINE_HTML_TEMPLATE"]);

    const restored = await decompressInlineHtmlTemplate(credential);
    const inline = restored.renderMethod.find((entry) => entry.type === "INLINE_HTML_TEMPLATE");
    expect(inline?.template).toMatchObject({
      templateName: "certificate-of-origin",
      html: archive["certificate-of-origin.template.html"],
      css: archive["certificate-of-origin.template.css"],
    });
  });

  const cliRoot = path.resolve(__dirname, "../../../../trustvc-cli");
  const cliMain = path.join(cliRoot, "dist/main.js");
  const cliSdk = path.join(cliRoot, "node_modules/@trustvc/trustvc");
  const signWithCli = fs.existsSync(cliMain) && fs.existsSync(cliSdk) ? it : it.skip;

  signWithCli(
    "is a credential the TrustVC CLI can sign",
    async () => {
      const help = execFileSync(process.execPath, [cliMain, "--help"], { encoding: "utf8" });
      expect(help).toContain("w3c-sign");

      const archive = await downloadedFiles();
      const compressed = await compressTemplate({
        templateName: "certificate-of-origin",
        html: archive["certificate-of-origin.template.html"],
        css: archive["certificate-of-origin.template.css"],
      });
      const credential = JSON.parse(credentialFrom(archive, compressed)) as { issuer?: string };
      credential.issuer = testKey.controller;
      const directory = fs.mkdtempSync(path.join(os.tmpdir(), "tt-cli-"));
      const credentialPath = path.join(directory, "credential.json");
      const signedPath = path.join(directory, "signed.json");
      fs.writeFileSync(credentialPath, JSON.stringify(credential));
      const sdk = path.resolve(__dirname, "../../node_modules/@trustvc/trustvc");
      // w3c-sign reads this JSON and passes it to signW3C, and /renderMethod stays in the proof.
      const runner = `
        const { signW3C } = require(process.argv[1]);
        const fs = require("fs");
        const credential = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
        const key = JSON.parse(process.argv[3]);
        signW3C(credential, key, "ecdsa-sd-2023", { mandatoryPointers: ["/renderMethod"] })
          .then((result) => {
            if (result.error || !result.signed) {
              console.error(result.error || "unsigned");
              process.exit(1);
            }
            fs.writeFileSync(process.argv[4], JSON.stringify(result.signed));
          })
          .catch((error) => {
            console.error(error && error.stack ? error.stack : error);
            process.exit(1);
          });
      `;
      execFileSync(process.execPath, ["-e", runner, sdk, credentialPath, JSON.stringify(testKey), signedPath], {
        encoding: "utf8",
      });
      const signed = JSON.parse(fs.readFileSync(signedPath, "utf8")) as {
        renderMethod?: Array<{ type: string; template?: string }>;
      };
      expect(signed.renderMethod?.map((entry) => entry.type)).toEqual(["EMBEDDED_RENDERER", "INLINE_HTML_TEMPLATE"]);
      const restored = await decompressInlineHtmlTemplate(signed);
      const inline = restored.renderMethod?.find((entry) => entry.type === "INLINE_HTML_TEMPLATE");
      expect(inline?.template).toMatchObject({
        html: archive["certificate-of-origin.template.html"],
        css: archive["certificate-of-origin.template.css"],
      });
    },
    120000
  );
});

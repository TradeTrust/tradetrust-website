import { ClientFunction, RequestMock, Selector } from "testcafe";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { location } from "./helper";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const pngPath = path.join(os.tmpdir(), "ai-template-sample.png");
const textPath = path.join(os.tmpdir(), "ai-template-notes.txt");
fs.writeFileSync(pngPath, Buffer.from(PNG, "base64"));
fs.writeFileSync(textPath, "not a document");

function testToken(): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "HS256", typ: "JWT" })}.${encode({
    exp: Math.floor(Date.now() / 1000) + 60 * 60,
    email: "lead@example.com",
    email_verified: true,
    sub: "e2e-user",
    iss: "https://accounts.google.com",
    aud: "test-client",
  })}.e2e-signature`;
}

const token = testToken();

const generated = {
  documentType: "certificate-of-origin",
  template: '<h1>Certificate of Origin</h1><span data-field="exporterName"></span>',
  stylesheet: ".page { color: #424448; }",
  credentialSubject: { exporterName: { key: "Name", value: "Treasury Wine Estates" } },
  context: { "@context": { exporterName: "https://example.test/exporterName" } },
  fields: [
    { id: "exporterName", label: "Name", name: "exporterName", group: "Exporter", type: "string", confidence: 0.95 },
  ],
  attemptsRemaining: 2,
};

function gisStub(): string {
  return `window.google = { accounts: { id: {
    initialize(config) { this._callback = config.callback; },
    renderButton(parent) {
      parent.replaceChildren();
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = "Sign in with Google";
      button.addEventListener("click", () => this._callback({ credential: ${JSON.stringify(token)} }));
      parent.appendChild(button);
    },
    prompt(listener) {
      if (!listener) return;
      listener({
        isNotDisplayed() { return true; },
        isSkippedMoment() { return false; },
        isDismissedMoment() { return false; },
        getDismissedReason() { return ""; },
        getMomentType() { return "skipped"; }
      });
    },
    disableAutoSelect() {},
    cancel() {}
  } } };`;
}

function allowCors(res: {
  headers: Record<string, string>;
  statusCode: number;
  setBody: (body: string) => void;
}): void {
  res.headers["access-control-allow-origin"] = "*";
  res.headers["access-control-allow-headers"] = "authorization, content-type, accept";
  res.headers["access-control-allow-methods"] = "GET, POST, OPTIONS";
}

function apiMock(
  respond: (
    req: { method: string; url: string; headers: Record<string, string> },
    res: {
      headers: Record<string, string>;
      statusCode: number;
      setBody: (body: string) => void;
    }
  ) => void
): RequestMock {
  return RequestMock()
    .onRequestTo(/accounts\.google\.com\/gsi\/client/)
    .respond((_req, res) => {
      res.headers["content-type"] = "application/javascript";
      res.statusCode = 200;
      res.setBody(gisStub());
    })
    .onRequestTo(/template-generator\/(quota|generate)/)
    .respond((req, res) => {
      allowCors(res);
      if (req.method === "OPTIONS") {
        res.statusCode = 204;
        res.setBody("");
        return;
      }
      respond(req, res);
    });
}

function json(
  res: { headers: Record<string, string>; statusCode: number; setBody: (body: string) => void },
  status: number,
  body: unknown
): void {
  res.headers["content-type"] = "application/json";
  res.statusCode = status;
  res.setBody(JSON.stringify(body));
}

const happyApi = apiMock((req, res) => {
  if (req.headers.authorization !== `Bearer ${token}`) {
    json(res, 401, { code: "AUTH_REQUIRED" });
    return;
  }
  if (req.url.includes("/quota")) json(res, 200, { attemptsRemaining: 3, unlimited: false });
  else json(res, 200, generated);
});

const deniedApi = apiMock((_req, res) => {
  json(res, 401, { code: "AUTH_REQUIRED" });
});

const unavailableApi = apiMock((req, res) => {
  if (req.url.includes("/quota")) json(res, 200, { attemptsRemaining: 3, unlimited: false });
  else json(res, 503, { code: "SERVICE_DOWN" });
});

const exhaustedApi = apiMock((req, res) => {
  if (req.url.includes("/quota")) json(res, 200, { attemptsRemaining: 0, unlimited: false });
  else json(res, 429, { code: "RATE_LIMITED" });
});

const stepTitle = Selector("[data-testid='step-title']");
const generateButton = Selector("[data-testid='generate-template']");
const signInButton = Selector("[data-testid='google-sign-in'] button");
const utilityBox = Selector("label").withText("reference utility").find("input");
const confidentialBox = Selector("label").withText("no personal data").find("input");
const BREAKPOINTS = [375, 475, 640, 768, 1024, 1280, 1536];

const setEditor = ClientFunction((label: string, value: string) => {
  const area = document.querySelector(`textarea[aria-label='${label}']`) as HTMLTextAreaElement | null;
  if (!area) return false;
  const descriptor = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value");
  descriptor?.set?.call(area, value);
  area.dispatchEvent(new Event("input", { bubbles: true }));
  return true;
});

const previewSource = ClientFunction(
  () => document.querySelector("[data-testid='inline-template-preview'] iframe")?.getAttribute("srcdoc") || ""
);

const armDownloadCapture = ClientFunction(() => {
  const browserWindow = window as Window & { __ttZip?: string };
  const original = URL.createObjectURL.bind(URL);
  URL.createObjectURL = (blob: Blob) => {
    const reader = new FileReader();
    reader.onload = () => {
      browserWindow.__ttZip = String(reader.result || "");
    };
    reader.readAsDataURL(blob);
    return original(blob);
  };
});

const pathname = ClientFunction(() => window.location.pathname);

const capturedZip = ClientFunction(() => (window as Window & { __ttZip?: string }).__ttZip || "");

const screenSize = ClientFunction(() => {
  const frameWidth = Math.max(0, window.outerWidth - window.innerWidth);
  const frameHeight = Math.max(0, window.outerHeight - window.innerHeight);
  return {
    width: window.screen.availWidth - frameWidth,
    height: window.screen.availHeight - frameHeight,
  };
});

const titleFits = ClientFunction(() => {
  const el = document.querySelector("[data-testid='page-title']");
  if (!el) return null;
  const box = el.getBoundingClientRect();
  return { x: box.x, right: box.right, width: document.documentElement.clientWidth };
});

const dialogFits = ClientFunction(() => {
  const dialog = document.querySelector("[role='dialog']");
  if (!dialog) return null;
  const box = dialog.getBoundingClientRect();
  return {
    x: box.x,
    y: box.y,
    right: box.right,
    bottom: box.bottom,
    width: window.innerWidth,
    height: window.innerHeight,
  };
});

function unzip(bytes: Buffer): Record<string, string> {
  const found: Record<string, string> = {};
  let offset = 0;
  while (offset + 30 <= bytes.length && bytes.readUInt32LE(offset) === 0x04034b50) {
    const nameLength = bytes.readUInt16LE(offset + 26);
    const extraLength = bytes.readUInt16LE(offset + 28);
    const size = bytes.readUInt32LE(offset + 18);
    const nameAt = offset + 30;
    const dataAt = nameAt + nameLength + extraLength;
    const name = bytes.slice(nameAt, nameAt + nameLength).toString("utf8");
    found[name] = bytes.slice(dataAt, dataAt + size).toString("utf8");
    offset = dataAt + size;
  }
  return found;
}

async function clearNotices(t: TestController): Promise<void> {
  const close = Selector("button").withExactText("Close");
  const dismiss = Selector("button").withExactText("Dismiss");
  // A notice can still be closing from an earlier call, so wait until it is gone after each click.
  if (await close.exists) await t.click(close).expect(close.exists).notOk();
  if (await dismiss.exists) await t.click(dismiss).expect(dismiss.exists).notOk();
}

async function signIn(t: TestController): Promise<void> {
  await clearNotices(t);
  await t.expect(signInButton.hasAttribute("disabled")).notOk({ timeout: 20000 });
  await t.click(signInButton);
  await t.expect(Selector("[data-testid='signed-in-email']").innerText).contains("lead@example.com");
}

async function uploadSample(t: TestController): Promise<void> {
  await t.setFilesToUpload("[data-testid='template-file-input']", pngPath);
  await t.expect(Selector("[data-testid='upload-file-0']").exists).ok();
}

async function acknowledge(t: TestController): Promise<void> {
  await t.click(utilityBox).click(confidentialBox);
}

async function generate(t: TestController): Promise<void> {
  await t.click(generateButton);
  await t.expect(stepTitle.innerText).eql("Check & rename the fields", { timeout: 20000 });
}

fixture("AI template generator").page`${location}/ai-template-generator`.requestHooks(happyApi);

test("Generate stays off until sign-in, a document, and both acknowledgements", async (t) => {
  await clearNotices(t);
  await t.expect(generateButton.hasAttribute("disabled")).ok();
  await t.expect(Selector("p").withText("Sign in with Google to continue.").exists).ok();
  await signIn(t);
  await t.expect(Selector("p").withText("Add your document to continue.").exists).ok();
  await uploadSample(t);
  await t.expect(Selector("p").withText("Tick both boxes to continue.").exists).ok();
  await t.click(utilityBox);
  await t.expect(generateButton.hasAttribute("disabled")).ok();
  await t.click(confidentialBox);
  await t.expect(generateButton.hasAttribute("disabled")).notOk();
  await t.click(Selector("[data-testid='remove-uploaded-file-0']"));
  await t.expect(generateButton.hasAttribute("disabled")).ok();
});

test("A text file is rejected without using an attempt", async (t) => {
  await signIn(t);
  await t.setFilesToUpload("[data-testid='template-file-input']", textPath);
  const error = Selector("[data-testid='step1-error']");
  await t.expect(error.innerText).contains("This file type isn't supported");
  await t.expect(error.innerText).contains("Please upload a PDF, PNG or JPG.");
  await t.expect(error.innerText).contains("This didn't use an attempt.");
  await t.expect(generateButton.hasAttribute("disabled")).ok();
});

test("Sign-in reaches download, and an edit is in the preview and the zip", async (t) => {
  await signIn(t);
  await uploadSample(t);
  await acknowledge(t);
  await generate(t);
  const downloads = Selector("button").withText("Download files");
  await t.expect(downloads.count).eql(2);
  await t.expect(downloads.nth(0).hasAttribute("disabled")).notOk();
  await t.expect(downloads.nth(1).hasAttribute("disabled")).notOk();

  const html = await Selector("textarea[aria-label='HTML template (editable)']").value;
  await t.expect(setEditor("HTML template (editable)", `${html}<p>Edited Certificate</p>`)).ok();
  await t.expect(previewSource()).contains("Edited Certificate", { timeout: 5000 });
  await t.expect(previewSource()).contains("Treasury Wine Estates");

  await armDownloadCapture();
  await t.click(downloads.nth(1));
  await t.expect(stepTitle.innerText).eql("Download and end session");
  await t.click(Selector("label").withText("not be retained").find("input"));
  await t.click(Selector("button").withExactText("Download"));
  await t.expect(capturedZip()).match(/^data:application\/zip;base64,/, { timeout: 15000 });
  const archive = unzip(Buffer.from((await capturedZip()).split(",")[1], "base64"));
  await t.expect(archive["certificate-of-origin.template.html"]).contains("Edited Certificate");
  await t.expect(archive["credentialSubject.json"]).contains("exporterName");
  await t.expect(archive["context.json"]).contains("exporterName");
});

test("A broken template blocks download, and the error and leave warning fit every breakpoint", async (t) => {
  await signIn(t);
  await uploadSample(t);
  await acknowledge(t);
  await generate(t);
  await t.click(Selector("[role='tab']").withText("@context"));
  await t.expect(setEditor("@context (editable)", "{")).ok();
  await t.expect(Selector("[role='alert']").innerText).contains("Download is paused until they are fixed.");
  const downloads = Selector("button").withText("Download files");
  await t.expect(downloads.nth(0).hasAttribute("disabled")).ok();
  await t.expect(downloads.nth(1).hasAttribute("disabled")).ok();

  const available = await screenSize();
  // macOS refuses a window larger than the screen. CI's display fits every breakpoint.
  const height = Math.min(900, available.height);
  const widths = BREAKPOINTS.filter((width) => width <= available.width && height <= available.height);
  for (const width of widths) {
    await t.resizeWindow(width, height);
    const title = await titleFits();
    await t.expect(title).ok();
    await t.expect(title?.x).gte(0);
    await t.expect(title?.right).lte((title?.width || 0) + 1);
    await t.expect(Selector("[role='tab']").withAttribute("aria-label", /@context, \d+ error/).visible).ok();
    await t
      .expect(Selector("textarea[aria-label='@context (editable)']").parent().getStyleProperty("border-top-color"))
      .eql("rgb(229, 103, 90)");
    if (width < 640) await t.click(Selector("button[aria-label='Menu']"));
    await t.click(Selector("a").withExactText("Verify Doc").filterVisible());
    const dialog = Selector("[role='dialog']");
    await t.expect(dialog.find("h2").withText("Leave without downloading?").exists).ok();
    const box = await dialogFits();
    await t.expect(box).ok();
    await t.expect(box?.x).gte(0);
    await t.expect(box?.y).gte(0);
    await t.expect(box?.right).lte((box?.width || 0) + 1);
    await t.expect(box?.bottom).lte((box?.height || 0) + 1);
    await t.click(dialog.find("button").withExactText("Stay on this page"));
    await t.expect(dialog.exists).notOk();
  }

  const restoreWidth = Math.min(1280, available.width);
  const restoreHeight = height;
  await t.resizeWindow(restoreWidth, restoreHeight);
  if (restoreWidth < 640) await t.click(Selector("button[aria-label='Menu']"));
  await t.click(Selector("a").withExactText("Verify Doc").filterVisible());
  await t.click(Selector("button").withExactText("Leave anyway"));
  await t.expect(pathname()).eql("/");
  await t.expect(stepTitle.exists).notOk();
});

fixture("AI template generator rejects a refused sign-in").page`${location}/ai-template-generator`.requestHooks(
  deniedApi
);

test("A refused quota check asks to sign in again", async (t) => {
  await signIn(t);
  await t
    .expect(Selector("[data-testid='step1-error']").innerText)
    .contains("Sign in with Google to continue.", { timeout: 10000 });
  await t.expect(generateButton.hasAttribute("disabled")).ok();
});

fixture("AI template generator shows a generation failure").page`${location}/ai-template-generator`.requestHooks(
  unavailableApi
);

test("A service failure stays on the reading step", async (t) => {
  await signIn(t);
  await uploadSample(t);
  await acknowledge(t);
  await t.click(generateButton);
  const error = Selector("[data-testid='reading-error']");
  await t.expect(error.innerText).contains("Please try again later.", { timeout: 20000 });
  await t.expect(stepTitle.innerText).eql("Reading your document");
  await t.expect(Selector("button").withExactText("Try again").exists).ok();
});

fixture("AI template generator stops at the daily attempt limit").page`${location}/ai-template-generator`.requestHooks(
  exhaustedApi
);

test("No attempts left keeps Generate disabled", async (t) => {
  await signIn(t);
  await t.expect(Selector("[data-testid='attempts-remaining']").innerText).contains("0 AI attempts left today");
  await uploadSample(t);
  await acknowledge(t);
  await t.expect(generateButton.hasAttribute("disabled")).ok();
});

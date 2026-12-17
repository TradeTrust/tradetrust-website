const fs = require("fs");
const os = require("os");
const path = require("path");
const { onPostBuild } = require("./index");
const { syncPreviewRedirects, PREVIEW_REDIRECTS, PREVIEW_REDIRECTS_MARKER } = require("./redirects");

const NETLIFY_EVENTS = ["onPreBuild", "onBuild", "onPostBuild", "onSuccess", "onError", "onEnd", "onPreDev", "onDev"];

function tempPublishDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "preview-redirects-"));
}

describe("preview _redirects", () => {
  it("exports only Netlify event handlers", () => {
    const plugin = require("./index");
    expect(Object.keys(plugin).every((name) => NETLIFY_EVENTS.includes(name))).toBe(true);
    expect(Object.values(plugin).every((handler) => typeof handler === "function")).toBe(true);
    expect(typeof plugin.onPostBuild).toBe("function");
  });

  it("writes the template-generator proxy and SPA fallback only for deploy previews", () => {
    const publishDir = tempPublishDir();
    syncPreviewRedirects(publishDir, "deploy-preview");
    const text = fs.readFileSync(path.join(publishDir, "_redirects"), "utf8");
    expect(text).toBe(PREVIEW_REDIRECTS);
    const rules = text.split("\n").filter((line) => line && !line.startsWith("#"));
    expect(rules[0]).toBe(
      "/template-generator/*  https://ai-backend.dev.tradetrust.io/template-generator/:splat  200!"
    );
    expect(rules.indexOf("/resources  /learn")).toBeLessThan(rules.indexOf("/*  /index.html  200"));
    expect(rules.indexOf("/contact  https://www.form.gov.sg/635f32c5001b2d0011fff09b")).toBeLessThan(
      rules.indexOf("/*  /index.html  200")
    );
    expect(rules.some((line) => line.startsWith("/*") && line.endsWith("200!"))).toBe(false);
  });

  it("leaves production and branch deploys on the netlify.toml rules", () => {
    ["production", "branch-deploy", "dev", undefined].forEach((context) => {
      const publishDir = tempPublishDir();
      syncPreviewRedirects(publishDir, context);
      expect(fs.existsSync(path.join(publishDir, "_redirects"))).toBe(false);
    });
  });

  it("removes a preview file from a later production build and keeps any other _redirects", () => {
    const publishDir = tempPublishDir();
    syncPreviewRedirects(publishDir, "deploy-preview");
    syncPreviewRedirects(publishDir, "production");
    expect(fs.existsSync(path.join(publishDir, "_redirects"))).toBe(false);

    const kept = path.join(publishDir, "_redirects");
    fs.writeFileSync(kept, "/old  /new\n");
    syncPreviewRedirects(publishDir, "branch-deploy");
    expect(fs.readFileSync(kept, "utf8")).toBe("/old  /new\n");
    expect(PREVIEW_REDIRECTS.startsWith(PREVIEW_REDIRECTS_MARKER)).toBe(true);
  });

  it("reads CONTEXT when the Netlify build finishes", () => {
    const publishDir = tempPublishDir();
    const previous = process.env.CONTEXT;
    process.env.CONTEXT = "deploy-preview";
    try {
      onPostBuild({ constants: { PUBLISH_DIR: publishDir } });
      expect(fs.readFileSync(path.join(publishDir, "_redirects"), "utf8")).toBe(PREVIEW_REDIRECTS);
    } finally {
      if (previous === undefined) delete process.env.CONTEXT;
      else process.env.CONTEXT = previous;
    }
  });
});

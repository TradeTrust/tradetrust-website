const fs = require("fs");
const path = require("path");

const PREVIEW_REDIRECTS_MARKER = "# Generated for Netlify deploy-preview builds.";

// _redirects is applied before netlify.toml. Repeat /resources and /contact
// so the preview SPA catch-all does not hide them.
const PREVIEW_REDIRECTS = [
  PREVIEW_REDIRECTS_MARKER,
  "/template-generator/*  https://ai-backend.dev.tradetrust.io/template-generator/:splat  200!",
  "/resources  /learn",
  "/contact  https://www.form.gov.sg/635f32c5001b2d0011fff09b",
  "/*  /index.html  200",
  "",
].join("\n");

function syncPreviewRedirects(publishDir, context) {
  const target = path.join(publishDir, "_redirects");
  if (context === "deploy-preview") {
    fs.mkdirSync(publishDir, { recursive: true });
    fs.writeFileSync(target, PREVIEW_REDIRECTS);
    return;
  }
  if (!fs.existsSync(target)) return;
  if (fs.readFileSync(target, "utf8").startsWith(PREVIEW_REDIRECTS_MARKER)) fs.unlinkSync(target);
}

function onPostBuild({ constants }) {
  if (!constants || !constants.PUBLISH_DIR) return;
  syncPreviewRedirects(constants.PUBLISH_DIR, process.env.CONTEXT);
}

module.exports = {
  onPostBuild,
  syncPreviewRedirects,
  PREVIEW_REDIRECTS,
  PREVIEW_REDIRECTS_MARKER,
};

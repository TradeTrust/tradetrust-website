const { syncPreviewRedirects } = require("./redirects");

function onPostBuild({ constants }) {
  if (!constants || !constants.PUBLISH_DIR) return;
  syncPreviewRedirects(constants.PUBLISH_DIR, process.env.CONTEXT);
}

// Netlify validates every export as an event handler. Keep helpers out of this object.
module.exports = {
  onPostBuild,
};

const GOOGLE = "https://accounts.google.com";

function allowGoogleSignIn(policy) {
  if (!policy || policy.includes(GOOGLE)) return policy;
  return policy
    .replace("script-src ", `script-src ${GOOGLE} `)
    .replace("style-src ", `style-src ${GOOGLE} `);
}

// The published header rules still omit accounts.google.com, so the browser
// blocks https://accounts.google.com/gsi/client. Patch the HTML response here.
export default async (request, context) => {
  const response = await context.next();
  const type = response.headers.get("content-type") || "";
  if (!type.includes("text/html")) return response;

  const headers = new Headers(response.headers);
  const policy = headers.get("content-security-policy");
  const nextPolicy = allowGoogleSignIn(policy);
  if (nextPolicy && nextPolicy !== policy) headers.set("content-security-policy", nextPolicy);
  headers.set("cross-origin-opener-policy", "same-origin-allow-popups");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
};

export const config = {
  path: "/*",
  onError: "bypass",
};

const GOOGLE = "https://accounts.google.com";
const GOOGLE_HOST = "accounts.google.com";

function hasGoogleSource(sourceList) {
  return sourceList.some((source) => {
    if (source === GOOGLE) return true;
    try {
      const parsed = new URL(source);
      return parsed.protocol === "https:" && parsed.hostname === GOOGLE_HOST;
    } catch {
      return false;
    }
  });
}

function allowGoogleSignIn(policy) {
  if (!policy) return policy;

  const directives = policy
    .split(";")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const [name, ...sources] = part.split(/\s+/);
      return { name, sources };
    });

  let changed = false;
  const nextDirectives = directives.map((directive) => {
    if (directive.name !== "script-src" && directive.name !== "style-src") return directive;
    if (hasGoogleSource(directive.sources)) return directive;
    changed = true;
    return { ...directive, sources: [GOOGLE, ...directive.sources] };
  });

  if (!changed) return policy;
  return nextDirectives.map(({ name, sources }) => [name, ...sources].join(" ")).join("; ");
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

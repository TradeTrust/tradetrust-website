import { getSnapshot, resetGoogleSessionForTests, setIdToken, signOutSession } from "./googleSession";
import { getQuota } from "./quota";

function jwt(payload: Record<string, unknown>): string {
  const encode = (value: Record<string, unknown>) =>
    btoa(JSON.stringify(value)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `${encode({ alg: "none", typ: "JWT" })}.${encode(payload)}.sig`;
}

function sessionResponse(session: string | null) {
  return {
    ok: true,
    status: 200,
    headers: { get: (name: string) => (name === "x-session-token" ? session : null) },
    json: async () => ({ attemptsRemaining: 2 }),
  };
}

describe("getQuota", () => {
  const fetchMock = window.fetch as jest.Mock;

  beforeEach(() => {
    fetchMock.mockReset();
    resetGoogleSessionForTests();
  });

  it("returns the attempts remaining from GET /template-generator/quota", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ attemptsRemaining: 2, message: "do not show" }),
    });

    await expect(getQuota("token-a")).resolves.toEqual({ ok: true, attemptsRemaining: 2, unlimited: false });
    expect(fetchMock).toHaveBeenCalledWith("/template-generator/quota", {
      method: "GET",
      headers: { Accept: "application/json", Authorization: "Bearer token-a" },
    });
  });

  it("maps known codes and a bare 401, and drops any raw message", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 429,
      json: async () => ({ code: "RATE_LIMITED", message: "raw rate text" }),
    });
    await expect(getQuota("token-a")).resolves.toEqual({ ok: false, code: "RATE_LIMITED" });

    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 401,
      json: async () => ({ message: "raw auth text" }),
    });
    await expect(getQuota("token-a")).resolves.toEqual({ ok: false, code: "AUTH_REQUIRED" });

    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 500,
      json: async () => ({ code: "SOMETHING_ELSE", message: "stack" }),
    });
    await expect(getQuota("token-a")).resolves.toEqual({ ok: false, code: "UNKNOWN" });
  });

  it("does not surface a network failure", async () => {
    fetchMock.mockRejectedValue(new Error("socket hang up"));
    await expect(getQuota("token-a")).resolves.toEqual({ ok: false, code: "UNKNOWN" });
  });

  it("adopts the issued session when that sign-in is still current", async () => {
    const current = jwt({ exp: Math.floor(Date.now() / 1000) + 3600, email: "lead@example.com" });
    const issued = jwt({ exp: Math.floor(Date.now() / 1000) + 7200, email: "lead@example.com" });
    setIdToken(current);
    fetchMock.mockResolvedValue(sessionResponse(issued));

    await expect(getQuota(current, () => true)).resolves.toEqual({
      ok: true,
      attemptsRemaining: 2,
      unlimited: false,
    });
    expect(getSnapshot().idToken).toBe(issued);
  });

  it("does not adopt the issued session after sign-out", async () => {
    const current = jwt({ exp: Math.floor(Date.now() / 1000) + 3600, email: "lead@example.com" });
    const issued = jwt({ exp: Math.floor(Date.now() / 1000) + 7200, email: "lead@example.com" });
    setIdToken(current);
    let release: (value: ReturnType<typeof sessionResponse>) => void = () => undefined;
    fetchMock.mockReturnValue(
      new Promise((resolve) => {
        release = resolve;
      })
    );

    const pending = getQuota(current, () => true);
    signOutSession();
    release(sessionResponse(issued));

    await expect(pending).resolves.toEqual({ ok: true, attemptsRemaining: 2, unlimited: false });
    expect(getSnapshot().idToken).toBeNull();
    expect(getSnapshot().autoSignInDisabled).toBe(true);
  });

  it("does not adopt the issued session after an account change", async () => {
    const first = jwt({ exp: Math.floor(Date.now() / 1000) + 3600, email: "lead@example.com" });
    const second = jwt({ exp: Math.floor(Date.now() / 1000) + 3600, email: "other@example.com" });
    const issued = jwt({ exp: Math.floor(Date.now() / 1000) + 7200, email: "lead@example.com" });
    setIdToken(first);
    let release: (value: ReturnType<typeof sessionResponse>) => void = () => undefined;
    fetchMock.mockReturnValue(
      new Promise((resolve) => {
        release = resolve;
      })
    );

    const pending = getQuota(first, () => true);
    setIdToken(second);
    release(sessionResponse(issued));

    await expect(pending).resolves.toEqual({ ok: true, attemptsRemaining: 2, unlimited: false });
    expect(getSnapshot().idToken).toBe(second);
    expect(getSnapshot().email).toBe("other@example.com");
  });

  it("does not adopt the issued session when the caller marks the request stale", async () => {
    const current = jwt({ exp: Math.floor(Date.now() / 1000) + 3600, email: "lead@example.com" });
    const issued = jwt({ exp: Math.floor(Date.now() / 1000) + 7200, email: "lead@example.com" });
    setIdToken(current);
    fetchMock.mockResolvedValue(sessionResponse(issued));

    await getQuota(current, () => false);
    expect(getSnapshot().idToken).toBe(current);
  });
});

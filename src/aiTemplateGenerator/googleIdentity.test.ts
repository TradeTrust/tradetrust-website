import { acceptCredential, mountGoogleSignIn, requestSignIn, resetGoogleIdentityForTests } from "./googleIdentity";
import { getSnapshot, resetGoogleSessionForTests } from "./googleSession";

function jwt(expSecondsFromNow: number): string {
  const encode = (value: Record<string, unknown>) => btoa(JSON.stringify(value));
  const exp = Math.floor(Date.now() / 1000) + expSecondsFromNow;
  return `${encode({ alg: "none" })}.${encode({ exp, email: "lead@example.com" })}.sig`;
}

type Listener = (notification: {
  isNotDisplayed?: () => boolean;
  isSkippedMoment?: () => boolean;
  isDismissedMoment?: () => boolean;
  getDismissedReason?: () => string;
  getMomentType?: () => string;
}) => void;

function installGoogle(prompt: (listener?: Listener) => void) {
  const initialize = jest.fn();
  window.google = {
    accounts: {
      id: {
        initialize,
        renderButton: jest.fn(),
        prompt,
        disableAutoSelect: jest.fn(),
        cancel: jest.fn(),
      },
    },
  };
  return { initialize };
}

describe("requestSignIn", () => {
  beforeEach(() => {
    resetGoogleSessionForTests();
    resetGoogleIdentityForTests();
  });

  afterEach(() => {
    delete window.google;
  });

  it("resolves when One Tap is not displayed", async () => {
    installGoogle((listener) => {
      listener?.({ isNotDisplayed: () => true, getMomentType: () => "display" });
    });

    await expect(requestSignIn()).resolves.toBeNull();
    expect(getSnapshot().idToken).toBeNull();
  });

  it("resolves when One Tap is skipped or dismissed without a credential", async () => {
    installGoogle((listener) => {
      listener?.({ isSkippedMoment: () => true, getMomentType: () => "skipped" });
    });
    await expect(requestSignIn()).resolves.toBeNull();

    installGoogle((listener) => {
      listener?.({
        isDismissedMoment: () => true,
        getDismissedReason: () => "cancel_called",
        getMomentType: () => "dismissed",
      });
    });
    await expect(requestSignIn()).resolves.toBeNull();
  });

  it("completes a returned credential only from the credential callback", async () => {
    const credential = jwt(3600);
    let listener: Listener | undefined;
    installGoogle((next) => {
      listener = next;
    });

    const pending = requestSignIn();
    listener?.({
      isDismissedMoment: () => true,
      getDismissedReason: () => "credential_returned",
      getMomentType: () => "dismissed",
    });
    let settled = false;
    const result = pending.then((token) => {
      settled = true;
      return token;
    });
    await Promise.resolve();
    expect(settled).toBe(false);

    acceptCredential(credential);
    await expect(result).resolves.toBe(credential);
    expect(getSnapshot().idToken).toBe(credential);
  });

  it("lets the explicit button callback complete an open One Tap attempt", async () => {
    const credential = jwt(3600);
    let oneTap: Listener | undefined;
    const { initialize } = installGoogle((next) => {
      oneTap = oneTap ?? next;
    });

    const host = document.createElement("div");
    const pending = requestSignIn();
    await mountGoogleSignIn(host, "test-client");
    oneTap?.({
      isDismissedMoment: () => true,
      getDismissedReason: () => "credential_returned",
    });
    let settled = false;
    const result = pending.then((token) => {
      settled = true;
      return token;
    });
    await Promise.resolve();
    expect(settled).toBe(false);

    initialize.mock.calls[0][0].callback({ credential });
    await expect(result).resolves.toBe(credential);
  });

  it("completes the pending flow when the credential callback fails", async () => {
    let listener: Listener | undefined;
    installGoogle((next) => {
      listener = next;
    });

    const pending = requestSignIn();
    listener?.({
      isDismissedMoment: () => true,
      getDismissedReason: () => "credential_returned",
    });
    acceptCredential(undefined);

    await expect(pending).resolves.toBeNull();
    expect(getSnapshot().idToken).toBeNull();
  });

  it("completes the pending flow when the prompt throws", async () => {
    installGoogle(() => {
      throw new Error("prompt failed");
    });

    await expect(requestSignIn()).resolves.toBeNull();
  });

  it("does not let an older prompt settle the current attempt", async () => {
    let firstListener: Listener | undefined;
    installGoogle((listener) => {
      firstListener = listener;
    });
    const first = requestSignIn();

    let secondListener: Listener | undefined;
    installGoogle((listener) => {
      secondListener = listener;
    });
    const second = requestSignIn();
    await expect(first).resolves.toBeNull();

    firstListener?.({ isDismissedMoment: () => true, getDismissedReason: () => "cancel_called" });
    let settled = false;
    const result = second.then((token) => {
      settled = true;
      return token;
    });
    await Promise.resolve();
    expect(settled).toBe(false);

    secondListener?.({ isNotDisplayed: () => true });
    await expect(result).resolves.toBeNull();
  });
});

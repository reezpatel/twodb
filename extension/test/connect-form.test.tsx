import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ConnectForm } from "../src/popup/Popup.js";
import { Window } from "happy-dom";
import type { Identity } from "../src/auth/console.js";
import type { BackgroundStatus } from "../src/browser.js";

const browser = new Window({ url: "chrome-extension://extension-id/options.html" });
Object.assign(globalThis, {
  window: browser, document: browser.document, IS_REACT_ACT_ENVIRONMENT: true,
  Event: browser.Event, MouseEvent: browser.MouseEvent, HTMLInputElement: browser.HTMLInputElement,
});

const flush = async () => {
  for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve(); });
};

describe("Inkeep ConnectForm user gestures", () => {
  let container: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });


  it("calls launchWebAuthFlow synchronously before any await or worker message", async () => {
    const calls: string[] = [];
    let releaseIdentity!: (url: string) => void;
    const identity: Identity = {
      getRedirectURL: () => "https://extension-id.chromiumapp.org/",
      launchWebAuthFlow: (details) => {
        calls.push("identity");
        assert.equal(details.interactive, true);
        const url = new URL(details.url);
        assert.equal(url.searchParams.get("redirect_uri"), "https://extension-id.chromiumapp.org/");
        assert.match(url.searchParams.get("code_challenge")!, /^[A-Za-z0-9_-]{43}$/);
        return new Promise((resolve) => { releaseIdentity = () => resolve("https://extension-id.chromiumapp.org/?code=single-use"); });
      },
    };
    const sendMessage = async (message: Record<string, unknown>): Promise<BackgroundStatus> => {
      calls.push("worker");
      assert.equal(message.type, "finishSignIn");
      const authorization = message.authorization as { code: string; codeVerifier: string };
      assert.equal(authorization.code, "single-use");
      assert.match(authorization.codeVerifier, /^[A-Za-z0-9_-]{43}$/);
      assert.equal((message as { apiKey?: unknown }).apiKey, undefined, "API keys are never sent back to the page");
      return { ok: true };
    };
    await act(async () => root.render(<ConnectForm initialBase="https://console.example" identity={identity} sendMessage={sendMessage} onConnected={() => calls.push("connected")} />));
    await flush();
    const form = container.querySelector("form")!;
    const button = Array.from(container.querySelectorAll("button")).find((item) => item.textContent === "Continue to Console")!;
    assert.equal((button as HTMLButtonElement).disabled, false);

    let submit!: Promise<void>;
    await act(async () => {
      // Capture the handler's synchronous work before awaiting its returned promise.
      submit = (async () => {
        const event = new Event("submit", { bubbles: true, cancelable: true });
        form.dispatchEvent(event);
        assert.deepEqual(calls, ["identity"], "identity must run in the original event task");
        assert.equal(event.defaultPrevented, true);
      })();
      await submit;
    });
    assert.deepEqual(calls, ["identity"]);
    await act(async () => releaseIdentity());
    await flush();
    assert.deepEqual(calls, ["identity", "worker", "connected"]);
    assert.equal(container.textContent?.includes("user gesture"), false);
  });

  it("requests missing host access in a separate gesture and retries the same authorization", async () => {
    const calls: string[] = [];
    const redirect = "https://extension-id.chromiumapp.org/?code=kept-until-permission";
    const identity: Identity = {
      getRedirectURL: () => "https://extension-id.chromiumapp.org/",
      launchWebAuthFlow: async () => { calls.push("identity"); return redirect; },
    };
    let hostAccess = false;
    let authorizationAttempts = 0;
    const sendMessage = async (message: Record<string, unknown>): Promise<BackgroundStatus> => {
      if (message.type !== "finishSignIn") return { ok: true };
      calls.push("worker");
      authorizationAttempts++;
      if (!hostAccess) return { ok: false, error: "permission_required", needsPermission: true };
      assert.equal((message.authorization as { code: string }).code, "kept-until-permission");
      return { ok: true };
    };
    const permissions = {
      contains: async () => hostAccess,
      request: async () => { calls.push("permission"); hostAccess = true; return true; },
    };
    await act(async () => root.render(<ConnectForm initialBase="https://console.example" identity={identity} sendMessage={sendMessage} permissions={permissions} onConnected={() => calls.push("connected")} />));
    await flush();
    await act(async () => { container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await flush();
    assert.deepEqual(calls, ["identity", "worker"]);
    assert.equal(authorizationAttempts, 1, "the code is not consumed before permission is checked");
    const allow = Array.from(container.querySelectorAll("button")).find((item) => item.textContent === "Allow access")!;
    await act(async () => { allow.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })); });
    await flush();
    assert.deepEqual(calls, ["identity", "worker", "permission", "worker", "connected"]);
    assert.equal(authorizationAttempts, 2);
  });

  it("leaves manual API-key permission behavior in its existing worker flow", async () => {
    const messages: Record<string, unknown>[] = [];
    const identity: Identity = {
      getRedirectURL: () => "https://extension-id.chromiumapp.org/",
      launchWebAuthFlow: async () => { throw new Error("manual mode must not launch identity"); },
    };
    await act(async () => root.render(<ConnectForm initialBase="https://console.example" identity={identity} sendMessage={async (message) => { messages.push(message); return { ok: true }; }} onConnected={() => undefined} />));
    await flush();
    const manual = Array.from(container.querySelectorAll("button")).find((item) => item.textContent === "API key")!;
    await act(async () => { manual.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })); });
    const inputs = container.querySelectorAll("input");
    const values = ["https://console.example", "workspace-id", "Workspace", "twodb_sk_test"];
    for (let i = 0; i < values.length; i++) {
      const input = inputs[i] as HTMLInputElement;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      await act(async () => { setter.call(input, values[i]); input.dispatchEvent(new Event("input", { bubbles: true })); });
    }
    await act(async () => { container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await flush();
    assert.equal(messages[0]?.type, "connectManual");
    assert.equal(messages.some((message) => message.type === "finishSignIn"), false);
  });
});

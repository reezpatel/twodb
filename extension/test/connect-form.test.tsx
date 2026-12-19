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
  React,
  window: browser,
  document: browser.document,
  IS_REACT_ACT_ENVIRONMENT: true,
  Event: browser.Event,
  MouseEvent: browser.MouseEvent,
  HTMLInputElement: browser.HTMLInputElement,
});

const flush = async () => {
  for (let i = 0; i < 5; i++)
    await act(async () => {
      await Promise.resolve();
    });
};
const click = async (element: Element) =>
  act(async () => {
    element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });

describe("Inkeep ConnectForm user gestures", () => {
  let container: HTMLDivElement;
  let root: Root;
  const identity: Pick<Identity, "getRedirectURL"> = { getRedirectURL: () => "https://extension-id.chromiumapp.org/" };
  beforeEach(() => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it("hands prepared PKCE to the worker synchronously, without an API key or authorization code", async () => {
    const calls: string[] = [];
    const sendMessage = async (message: Record<string, unknown>): Promise<BackgroundStatus> => {
      calls.push("worker");
      assert.equal(message.type, "signIn");
      const prepared = message.prepared as { redirectUri: string; challenge: string; codeVerifier: string };
      assert.equal(prepared.redirectUri, "https://extension-id.chromiumapp.org/");
      assert.match(prepared.challenge, /^[A-Za-z0-9_-]{43}$/);
      assert.match(prepared.codeVerifier, /^[A-Za-z0-9_-]{43}$/);
      assert.equal("code" in message, false);
      assert.equal("apiKey" in message, false);
      return { ok: true };
    };
    await act(async () =>
      root.render(
        <ConnectForm initialBase="https://console.example" identity={identity} sendMessage={sendMessage} onConnected={() => calls.push("connected")} />,
      ),
    );
    await flush();
    const button = Array.from(container.querySelectorAll("button")).find((item) => item.textContent === "Continue to Console")!;
    assert.equal((button as HTMLButtonElement).disabled, false);
    const event = new Event("submit", { bubbles: true, cancelable: true });
    container.querySelector("form")!.dispatchEvent(event);
    assert.deepEqual(calls, ["worker"], "the worker receives the click without an async boundary");
    assert.equal(event.defaultPrevented, true);
    await flush();
    assert.deepEqual(calls, ["worker", "connected"]);
  });

  it("requests missing access and finishes the worker-persisted grant without returning it to the page", async () => {
    const messages: Record<string, unknown>[] = [];
    const permissionCalls: string[] = [];
    await act(async () =>
      root.render(
        <ConnectForm
          initialBase="https://console.example"
          initialPendingAuthorization
          permissions={{
            contains: async () => {
              permissionCalls.push("contains");
              return false;
            },
            request: async () => {
              permissionCalls.push("request");
              return true;
            },
          }}
          identity={identity}
          sendMessage={async (message) => {
            messages.push(message);
            return { ok: true };
          }}
          onConnected={() => messages.push({ type: "connected" })}
        />,
      ),
    );
    await flush();
    assert.equal(container.querySelectorAll('input[type="password"]').length, 0);
    const finish = Array.from(container.querySelectorAll("button")).find((item) => item.textContent === "Finish connection")!;
    await click(finish);
    await flush();
    assert.deepEqual(permissionCalls, ["contains", "request"]);
    assert.deepEqual(
      messages.map((message) => message.type),
      ["finishConsoleSignIn", "connected"],
    );
    assert.equal(
      messages.some((message) => "code" in message || "codeVerifier" in message),
      false,
    );
  });

  it("asks only for Console URL and API key, never caller-supplied workspace metadata", async () => {
    const messages: Record<string, unknown>[] = [];
    await act(async () =>
      root.render(
        <ConnectForm
          initialBase="https://console.example"
          identity={identity}
          sendMessage={async (message) => {
            messages.push(message);
            return { ok: true };
          }}
          onConnected={() => undefined}
        />,
      ),
    );
    await flush();
    await click(Array.from(container.querySelectorAll("button")).find((item) => item.textContent === "Use API key instead")!);
    assert.equal(container.querySelectorAll("input").length, 2);
    assert.equal(container.textContent?.includes("Workspace ID"), false);
    assert.equal(container.textContent?.includes("Workspace name"), false);
    const [base, key] = Array.from(container.querySelectorAll("input"));
    assert.equal((base as HTMLInputElement).type, "url");
    assert.equal((key as HTMLInputElement).type, "password");
    assert.equal((key as HTMLInputElement).required, true);
    assert.deepEqual(messages, [], "changing connection mode must not start OAuth or contact Console");
  });

  it("cancels only the worker-persisted grant and returns to Console sign-in", async () => {
    const messages: Record<string, unknown>[] = [];
    await act(async () =>
      root.render(
        <ConnectForm
          initialBase="https://console.example"
          initialPendingAuthorization
          identity={identity}
          sendMessage={async (message) => {
            messages.push(message);
            return { ok: true };
          }}
          onConnected={() => undefined}
        />,
      ),
    );
    await flush();
    await click(Array.from(container.querySelectorAll("button")).find((item) => item.textContent === "Cancel sign-in")!);
    await flush();
    assert.deepEqual(messages, [{ type: "cancelPendingSignIn" }]);
    assert.equal(container.textContent?.includes("Finish connection"), false);
    assert.ok(Array.from(container.querySelectorAll("button")).some((item) => item.textContent === "Continue to Console"));
    assert.equal(container.querySelector('input[type="url"]')?.hasAttribute("disabled"), false);
    assert.equal(
      messages.some((message) => "code" in message || "codeVerifier" in message),
      false,
    );
  });

  it("surfaces a worker rejection without treating it as a connection", async () => {
    let connected = 0;
    await act(async () =>
      root.render(
        <ConnectForm
          initialBase="https://console.example"
          identity={identity}
          sendMessage={async () => ({ ok: false, error: "API key is invalid or has been revoked" })}
          onConnected={() => {
            connected++;
          }}
        />,
      ),
    );
    await flush();
    await act(async () => {
      container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await flush();
    assert.match(container.textContent ?? "", /API key is invalid or has been revoked/);
    assert.equal(connected, 0);
  });
});

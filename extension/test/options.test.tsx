import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Window } from "happy-dom";
import { Options } from "../src/options/Options.js";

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

describe("Inkeep disconnected options", () => {
  let container: HTMLDivElement;
  let root: Root;
  const previousChrome = globalThis.chrome;
  const messages: Record<string, unknown>[] = [];
  const listeners = new Set<(...args: any[]) => void>();

  beforeEach(() => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    messages.length = 0;
    Object.assign(globalThis, {
      chrome: {
        runtime: {
          sendMessage: async (message: Record<string, unknown>) => {
            messages.push(message);
            return { ok: true, config: null, autoSync: true };
          },
        },
        storage: {
          local: { get: async () => ({}) },
          onChanged: {
            addListener: (listener: (...args: any[]) => void) => listeners.add(listener),
            removeListener: (listener: (...args: any[]) => void) => listeners.delete(listener),
          },
        },
      },
    });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    assert.equal(listeners.size, 0, "the production storage listener was removed on unmount");
    container.remove();
    if (previousChrome) Object.assign(globalThis, { chrome: previousChrome });
    else Reflect.deleteProperty(globalThis, "chrome");
  });

  it("shows only the popup-directed empty state and never starts a connection", async () => {
    await act(async () => root.render(<Options />));
    await flush();
    assert.match(container.textContent ?? "", /Connect to Inkeep/);
    assert.match(container.textContent ?? "", /Use the Inkeep extension popup to connect this browser/);
    assert.doesNotMatch(container.textContent ?? "", /Inkeep bookmark sync|Console URL|Safety backups/);
    assert.equal(container.querySelector("form"), null);
    assert.equal(container.querySelector("input"), null);
    assert.equal(container.querySelectorAll("button").length, 0);
    assert.deepEqual(messages, [{ type: "status" }]);
    assert.equal(listeners.size, 1, "storage changes reload the controlled options view");
  });
});

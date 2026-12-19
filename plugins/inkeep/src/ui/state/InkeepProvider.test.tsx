import assert from "node:assert/strict";
import { test } from "node:test";
import { Window } from "happy-dom";
import { createElement, type ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { InkeepProvider, useInkeep } from "./InkeepProvider";
import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";

const browser = new Window({ url: "http://localhost/inkeep" });
Object.assign(globalThis, {
  window: browser,
  document: browser.document,
  IS_REACT_ACT_ENVIRONMENT: true,
  Event: browser.Event,
  PopStateEvent: browser.PopStateEvent,
  MouseEvent: browser.MouseEvent,
});

const board = { id: "board-a", spaceId: null, name: "A", description: null, pinCount: 1, createdBy: null, createdAt: "" };
const pin = {
  id: "pin-a",
  boardId: board.id,
  url: "https://example.com",
  finalUrl: null,
  title: "Pin A",
  description: null,
  note: null,
  siteName: "Example",
  status: "ok",
  fetchError: null,
  fetchedAt: null,
  hasImage: false,
  hasFavicon: false,
  hasMedia: false,
  mediaContentType: null,
  mediaUrl: null,
  imageUrl: null,
  faviconUrl: null,
  assets: [],
  heroKind: null,
  heroContentType: null,
  tags: [],
  createdBy: null,
  createdAt: "2025-01-01",
};
const routes: string[] = [];
function host(routePath: string, call: ConsolePluginContext["call"]): ConsolePluginContext {
  return {
    pluginId: "inkeep",
    workspaceId: "workspace",
    spaceIds: [],
    userId: "user",
    basePath: "/inkeep",
    routePath,
    call,
    navigate: (path) => routes.push(path),
  } as ConsolePluginContext;
}

test("Console URL drives selection and updates preserve the RPC client", async () => {
  let latest: ReturnType<typeof useInkeep> | undefined;
  const calls: string[] = [];
  const call = (async (method: string): Promise<unknown> => {
    calls.push(method);
    if (method === "boards.list") return [board];
    if (method === "pins.list") return [pin];
    if (method === "pins.get") return pin;
    throw new Error(`Unexpected RPC ${method}`);
  }) as ConsolePluginContext["call"];
  const container = browser.document.createElement("div") as unknown as HTMLDivElement;
  browser.document.body.append(container as never);
  const root = createRoot(container);
  const render = (current: ConsolePluginContext) =>
    createElement(
      InkeepProvider,
      { host: current, children: null as ReactNode },
      createElement(function Probe(): null {
        latest = useInkeep();
        return null;
      }),
    );
  await act(async () => {
    root.render(render(host("/boards/board-a", call)));
  });
  assert.equal(latest?.view.kind, "board");
  assert.equal(latest?.selectedPinId, null);
  assert.equal(latest?.selectedPin, null);
  await act(async () => {
    latest?.openPin("pin-a");
  });
  assert.deepEqual(routes, ["/inkeep/boards/board-a?pin=pin-a"]);
  const client = latest?.client;
  const listCalls = calls.filter((method) => method === "pins.list").length;
  await act(async () => {
    root.render(render(host("/boards/board-a?pin=pin-a", call)));
  });
  assert.equal(latest?.client, client);
  assert.equal((latest as unknown as { selectedPin: { id: string } }).selectedPin.id, "pin-a");
  assert.equal(calls.filter((method) => method === "pins.list").length, listCalls, "query-only navigation must not refetch the grid");
  await act(async () => {
    latest?.closePin();
  });
  assert.equal(browser.location.pathname + browser.location.search, "/inkeep/boards/board-a");
  await act(async () => {
    root.render(render(host("/boards/board-a", call)));
  });
  assert.equal(latest?.selectedPinId, null);
  await act(async () => {
    root.unmount();
  });
});

// React regression for the first selected photo: the zero-delay upload must not read
// a pending-state ref before React has committed it.
import assert from "node:assert/strict";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";
import { JSDOM } from "jsdom";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const dom = new JSDOM("<div id='root'></div>", { url: "https://app.twodb.io/unpack/items/test", pretendToBeVisual: true });
for (const key of ["window", "document", "navigator", "HTMLElement", "HTMLInputElement", "Element", "Node", "Event", "File", "Blob", "MutationObserver", "getComputedStyle", "DocumentFragment", "SVGElement", "localStorage", "sessionStorage"]) {
  Object.defineProperty(globalThis, key, { value: dom.window[key], configurable: true, writable: true });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.requestAnimationFrame = (f) => setTimeout(f, 0);
globalThis.cancelAnimationFrame = clearTimeout;
globalThis.createImageBitmap = async () => ({ width: 2, height: 2, close() {} });
window.HTMLCanvasElement.prototype.getContext = () => ({ fillRect() {}, drawImage() {} });
window.HTMLCanvasElement.prototype.toBlob = (done, type) => done(new window.Blob([new Uint8Array([1, 2, 3])], { type }));
window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.ResizeObserver = class { observe() {} disconnect() {} };
const objectUrl = () => "blob:test";
window.URL.createObjectURL = objectUrl;
window.URL.revokeObjectURL = () => {};
globalThis.URL.createObjectURL = objectUrl;
globalThis.URL.revokeObjectURL = () => {};

const calls = [];
const data = {
  photos: async () => [],
  addPhoto: async () => calls.push("metadata"),
  uploadLink: async () => { calls.push("link"); return { url: "https://example.test", headers: [] }; },
  sendFile: async (_link, file) => { assert.equal(file.size, 5); calls.push("bytes"); },
  finishUpload: async () => calls.push("finish"),
};
const vite = await createServer({ root: new URL("..", import.meta.url).pathname, configFile: false, logLevel: "warn", server: { middlewareMode: true, watch: null }, appType: "custom", plugins: [react()], resolve: { dedupe: ["react", "react-dom", "@tanstack/react-query"] } });
let root;
let queryClient;
try {
  const { PhotoManager } = await vite.ssrLoadModule("/src/parts/Photos.tsx");
  const { UnpackProvider } = await vite.ssrLoadModule("/src/context.tsx");
  const { ToastProvider } = await vite.ssrLoadModule("/@fs" + new URL("../../app-kit/src/toasts.tsx", import.meta.url).pathname);
  const host = { call: async () => ({}), onChange: () => () => {} };
  const item = { id: "i", name: "Test", quantity: 1, unit: "piece", archived: false, code: null, created_at: 0, created_by: "u", description: "", edited_at: 0, location_id: null, note: "" };
  queryClient = new QueryClient();
  const tree = React.createElement(QueryClientProvider, { client: queryClient }, React.createElement(UnpackProvider, { host, data, me: { user: "test" } }, React.createElement(ToastProvider, null, React.createElement(PhotoManager, { item }))));
  root = createRoot(document.getElementById("root"));
  await act(async () => root.render(tree));
  for (let i = 0; i < 100 && !document.querySelector("input[type=file]"); i++) await act(async () => new Promise((r) => setTimeout(r, 20)));
  const input = document.querySelector("input[type=file]");
  assert.ok(input, "photo picker should render");
  const file = new File([new Uint8Array([137, 80, 78, 71, 1])], "test.png", { type: "image/png" });
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
  await act(async () => new Promise((r) => setTimeout(r, 100)));
  assert.deepEqual(calls, ["metadata", "link", "bytes", "finish"], "the first queued photo must reach upload completion");
  console.log("First photo: metadata → upload link → bytes → finish");
} finally {
  if (root) await act(async () => root.unmount());
  queryClient?.clear();
  await vite.close();
  await vite.ssrClose?.();
  dom.window.close();
}

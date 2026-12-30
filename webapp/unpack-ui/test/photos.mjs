import assert from "node:assert/strict";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";
import { JSDOM } from "jsdom";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const dom = new JSDOM("<div id='root'></div>", { url: "https://app.twodb.io/w/test/unpack/items/i", pretendToBeVisual: true });
for (const key of ["window", "document", "navigator", "HTMLElement", "HTMLInputElement", "HTMLFormElement", "HTMLSelectElement", "HTMLButtonElement", "HTMLTextAreaElement", "HTMLImageElement", "Element", "Node", "Event", "File", "Blob", "MutationObserver", "getComputedStyle", "DocumentFragment", "SVGElement", "localStorage", "sessionStorage"]) Object.defineProperty(globalThis, key, { value: dom.window[key], configurable: true, writable: true });
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.requestAnimationFrame = (f) => setTimeout(f, 0); globalThis.cancelAnimationFrame = clearTimeout;
globalThis.createImageBitmap = async () => ({ width: 2, height: 2, close() {} });
window.HTMLCanvasElement.prototype.getContext = () => ({ fillRect() {}, drawImage() {} });
window.HTMLCanvasElement.prototype.toBlob = (done, type) => done(new window.Blob([new Uint8Array([1, 2, 3])], { type }));
window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
const objectUrl = () => "blob:test"; window.URL.createObjectURL = objectUrl; window.URL.revokeObjectURL = () => {}; globalThis.URL.createObjectURL = objectUrl; globalThis.URL.revokeObjectURL = () => {};
const details = { category: "other", label: null, min_quantity_milli: null, tags: [], barcodes: [], specs: {}, mpn: "", manufacturer: "", supplier: "", unit_cost_milli: null, purchase_url: "", datasheet_url: "", favorite: false };
const item = { id: "i", name: "Test", quantity: 1, quantity_milli: 0, unit: "pcs", archived: false, code: null, created_at: 0, created_by: "u", description: "", edited_at: 0, location_id: null, note: "", details };
const calls = [];
const host = {
  async call(method, params) {
    calls.push({ method, params });
    if (method === "unpack.inventory") return { items: [item], locations: [], photos: [], labels: [], batches: [], activity: [] };
    if (method === "unpack.photo.attach") return params.photo;
    if (method === "unpack.activity") return [];
    if (method === "kernel.file.upload_link") return { url: "https://example.test", headers: [] };
    return null;
  },
  onChange: () => () => {}, openFile() {}, openPage() {}, canWorkOffline: false, readFile: async () => new Blob(),
  async sendFile(_link, file) { assert.equal(file.size, 5); calls.push({ method: "bytes" }) },
};
const vite = await createServer({ root: new URL("..", import.meta.url).pathname, configFile: false, logLevel: "warn", server: { middlewareMode: true, watch: null }, appType: "custom", plugins: [react()], resolve: { dedupe: ["react", "react-dom", "@tanstack/react-query"] } });
let root, queryClient;
try {
  const { Unpack } = await vite.ssrLoadModule("/src/index.ts");
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  root = createRoot(document.getElementById("root"));
  await act(async () => root.render(React.createElement(QueryClientProvider, { client: queryClient }, React.createElement(Unpack, { host, me: { user: "u" }, base: "/w/test/unpack" }))));
  for (let i = 0; i < 100 && !document.querySelector("[data-slot=page-header]"); i++) await act(async () => new Promise((r) => setTimeout(r, 20)));
  assert.ok(document.body.textContent.includes("Test"), "base-prefixed item detail renders through surrounding host history");
  calls.length = 0;
  await act(async () => { window.history.pushState({}, "", "/w/test/unpack/items/i/edit"); window.dispatchEvent(new window.PopStateEvent("popstate")); });
  for (let i = 0; i < 100 && !document.querySelector("input[type=file]"); i++) await act(async () => new Promise((r) => setTimeout(r, 20)));
  const input = document.querySelector("input[type=file]"); assert.ok(input, "photo picker should render in item editor");
  const file = new File([new Uint8Array([137, 80, 78, 71, 1])], "test.png", { type: "image/png" });
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
  await act(async () => new Promise((r) => setTimeout(r, 150)));
  assert.deepEqual(calls.filter((c) => ["unpack.photo.attach", "kernel.file.upload_link", "bytes", "kernel.file.finish"].includes(c.method)).map((c) => c.method), ["unpack.photo.attach", "kernel.file.upload_link", "bytes", "kernel.file.finish"], "first photo: metadata → link → bytes → finish");
  // Also exercise the actual hub-style surrounding router, without BrowserRouter in the shared UI.
  await act(async () => root.unmount()); queryClient.clear();
  const { MemoryRouter } = await import("react-router");
  window.history.replaceState({}, "", "/w/test/unpack/items/i");
  root = createRoot(document.getElementById("root"));
  await act(async () => root.render(React.createElement(QueryClientProvider, { client: queryClient }, React.createElement(MemoryRouter, { initialEntries: ["/w/test/unpack/items/i"] }, React.createElement(Unpack, { host, me: { user: "u" }, base: "/w/test/unpack" })))));
  for (let i = 0; i < 100 && !document.querySelector("[data-slot=page-header]"); i++) await act(async () => new Promise((r) => setTimeout(r, 20)));
  assert.ok(document.body.textContent.includes("Test"), "hub-style MemoryRouter renders at the base-prefixed route");
  const edit = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes("Edit"));
  assert.ok(edit); await act(async () => edit.click());
  for (let i = 0; i < 100 && !document.querySelector("input[type=file]"); i++) await act(async () => new Promise((r) => setTimeout(r, 20)));
  assert.ok(document.querySelector("input[type=file]"), "outer-router Edit navigation reaches editor");
  console.log("Base-aware root and MemoryRouter flows, plus photo metadata → link → bytes → finish verified");
} finally {
  if (root) await act(async () => root.unmount()); queryClient?.clear(); await vite.close(); await vite.ssrClose?.(); dom.window.close();
}

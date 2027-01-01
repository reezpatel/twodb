import { useCallback, useEffect, useRef, useState } from "react";
import { messageOf, useToasts } from "@twodb/app-kit";
import { Badge, Button, Card, IconButton, Input, Tabs} from "@twodb/blocks";
import { ArrowRight, CameraOff, Check, Flashlight, FlashlightOff, Keyboard, MapPin, Package, Plus, RefreshCcw, ScanLine, Search, Trash2, Undo2, X } from "lucide-react";
import { read, useUnpack, type ScanRequest } from "./context.tsx";
import { displayCode, millstock, nextScanUndo, scanReducer, stockUnits, wedgeKey, type ScanEntry, type ScanMode} from "./domain.ts";
import {} from "./common.tsx";
import type { ItemRow, LocationRow } from "./types.ts";

interface Detector { detect(source: CanvasImageSource): Promise<{ rawValue: string }[]> }
type NativeDetector = new (options: { formats: string[] }) => Detector;
const FORMATS = ["qr_code", "code_128", "ean_13", "ean_8", "upc_a", "upc_e", "code_39", "code_93", "itf", "data_matrix", "codabar", "pdf417", "aztec"];
let detectorPromise: Promise<Detector> | null = null;
async function getDetector(): Promise<Detector> {
  detectorPromise ??= (async () => {
    const Native = (window as unknown as { BarcodeDetector?: NativeDetector & { getSupportedFormats(): Promise<string[]> } }).BarcodeDetector;
    if (Native) { const supported = await Native.getSupportedFormats().catch(() => [] as string[]), formats = FORMATS.filter((f) => supported.includes(f)); if (formats.includes("qr_code")) return new Native({ formats }) }
    const [{ BarcodeDetector, prepareZXingModule }, wasm] = await Promise.all([import("barcode-detector/ponyfill"), import("zxing-wasm/reader/zxing_reader.wasm?url")]);
    prepareZXingModule({ overrides: { locateFile: () => wasm.default } });
    return new BarcodeDetector({ formats: FORMATS as never }) as unknown as Detector;
  })();
  return detectorPromise;
}

export function useCamera(onCode: (code: string) => void, active: boolean, repeatMs = 2200) {
  const video = useRef<HTMLVideoElement>(null), stream = useRef<MediaStream | null>(null), callback = useRef(onCode), activeRef = useRef(active), generation = useRef(0);
  callback.current = onCode; activeRef.current = active;
  const [status, setStatus] = useState<"idle" | "starting" | "scanning" | "error">("idle"), [error, setError] = useState(""), [torch, setTorch] = useState(false), [canTorch, setCanTorch] = useState(false), [cameras, setCameras] = useState<MediaDeviceInfo[]>([]), [device, setDevice] = useState(read("unpack.camera") ?? ""), [hit, setHit] = useState(0);
  const stop = useCallback(() => { generation.current++; stream.current?.getTracks().forEach((track) => track.stop()); stream.current = null; if (video.current) video.current.srcObject = null; setStatus("idle"); setTorch(false); setCanTorch(false) }, []);
  const start = useCallback(async (wanted = device) => {
    stop(); setError(""); setStatus("starting"); const gen = ++generation.current;
    if (!navigator.mediaDevices?.getUserMedia) { setStatus("error"); setError("Camera needs a secure HTTPS connection. Manual entry and USB/Bluetooth scanners still work."); return }
    let own: MediaStream | null = null;
    try {
      own = await navigator.mediaDevices.getUserMedia({ video: wanted ? { deviceId: { exact: wanted }, width: { ideal: 1920 }, height: { ideal: 1080 } } : { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
      if (gen !== generation.current || !video.current) { own.getTracks().forEach((t) => t.stop()); return }
      stream.current = own; video.current.srcObject = own; await video.current.play();
      if (gen !== generation.current) return;
      const track = own.getVideoTracks()[0], capabilities = track?.getCapabilities() as MediaTrackCapabilities & { torch?: boolean };
      setCanTorch(!!capabilities?.torch);
      void navigator.mediaDevices.enumerateDevices().then((devices) => setCameras(devices.filter((d) => d.kind === "videoinput"))).catch(() => undefined);
      const decode = await getDetector(); if (!decode) { setStatus("error"); setError("This browser has no BarcodeDetector. Chrome/Edge/Android support camera scanning; you can still type a code or use a USB/Bluetooth scanner here."); return }
      setStatus("scanning"); let last = { code: "", at: 0 }, busy = false;
      const tick = async () => {
        if (gen !== generation.current) return;
        requestAnimationFrame(() => void tick());
        const source = video.current; if (busy || !activeRef.current || !source || source.readyState < 2) return;
        busy = true;
        try { const found = await decode.detect(source), code = found[0]?.rawValue.trim(), now = Date.now(); if (code && (code !== last.code || now - last.at > repeatMs)) { last = { code, at: now }; setHit(now); callback.current(code) } else if (code) last.at = now } catch { /* normal between frames */ } finally { busy = false }
      };
      void tick();
    } catch (e) { own?.getTracks().forEach((t) => t.stop()); if (gen === generation.current) { setStatus("error"); setError(e instanceof DOMException && e.name === "NotAllowedError" ? "Camera permission was denied. Allow it in browser settings, or use manual/wedge entry." : messageOf(e)) } }
  }, [device, repeatMs, stop]);
  useEffect(() => { void start(); return stop }, []);
  const toggleTorch = async () => { const track = stream.current?.getVideoTracks()[0]; if (!track) return; const next = !torch; try { await track.applyConstraints({ advanced: [{ torch: next } as MediaTrackConstraintSet] }); setTorch(next) } catch { /* unsupported device */ } };
  return { video, status, error, start, stop, torch, canTorch, toggleTorch, cameras, canSwitch: cameras.length > 1, switchCamera: () => { const current = cameras.findIndex((c) => c.deviceId === device), next = cameras[(current + 1) % cameras.length]; if (next) { setDevice(next.deviceId); try { localStorage.setItem("unpack.camera", next.deviceId) } catch {} void start(next.deviceId) } }, hit };
}

export function feedback(kind: "ok" | "warn" | "error") {
  try { if (read("unpack.sound") !== "off") { const Audio = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext, context = new Audio(), oscillator = context.createOscillator(), gain = context.createGain(); oscillator.frequency.value = kind === "ok" ? 880 : kind === "warn" ? 440 : 180; gain.gain.setValueAtTime(.06, context.currentTime); gain.gain.exponentialRampToValueAtTime(.001, context.currentTime + .1); oscillator.connect(gain).connect(context.destination); oscillator.start(); oscillator.stop(context.currentTime + .1); oscillator.onended = () => void context.close() } } catch { /* audio not available */ }
  try { if (read("unpack.haptics") !== "off") navigator.vibrate?.(kind === "error" ? [50, 40, 50] : 30) } catch {}
}
export function useWedge(onCode: (code: string) => void, enabled = true) {
  const callback = useRef(onCode); callback.current = onCode;
  useEffect(() => {
    if (!enabled) return; let buffer = "", last = 0;
    const key = (event: KeyboardEvent) => {
      const target = document.activeElement; if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement || (target as HTMLElement | null)?.isContentEditable || event.ctrlKey || event.metaKey || event.altKey) return;
      const now = performance.now(), result = wedgeKey(buffer, event.key, now - last); buffer = result.buffer; last = now;
      if (result.scan) { event.preventDefault(); callback.current(result.scan) }
    };
    window.addEventListener("keydown", key, true); return () => window.removeEventListener("keydown", key, true);
  }, [enabled]);
}

export function Scanner({ request, close }: { request: ScanRequest; close(): void }) {
  const { data, refresh, go } = useUnpack(), { toast } = useToasts();
  const [mode, setMode] = useState<ScanMode>(request.mode ?? "lookup"), [target, setTarget] = useState<LocationRow | null>(request.target ?? null), [entries, setEntries] = useState<ScanEntry[]>([]), [manual, setManual] = useState(""), [busy, setBusy] = useState<number | null>(null);
  const sequence = useRef(0), pending = useRef(Promise.resolve()), modeRef = useRef(mode), targetRef = useRef(target); modeRef.current = mode; targetRef.current = target;
  const done = useRef(false), [scanning, setScanning] = useState(0);
  const resolveCode = useCallback(async (rawValue: string) => {
    const raw = rawValue.trim(); if (!raw) return;
    if (request.pick) { if (!done.current) { done.current = true; feedback("ok"); request.pick(raw); close() } return }
    const id = ++sequence.current; setEntries((old) => scanReducer(old, { type: "add", entry: { id, raw, at: Date.now(), status: "pending" } }));
    try {
      const found = await data.findCode(raw);
      if (found.locations.length && modeRef.current === "putaway" && !targetRef.current) { const place = found.locations[0]; if (!place) throw new Error("That code is not a place."); setTarget(place); feedback("ok"); setEntries((old) => scanReducer(old, { type: "patch", id, patch: { status: "done", matches: found, text: `Now putting away into ${place.name}` } })); return }
      const item = found.items[0];
      if (item && found.items.length === 1) {
        const undo = nextScanUndo(modeRef.current, item, targetRef.current?.id ?? null);
        if (undo && "error" in undo) { feedback("warn"); setEntries((old) => scanReducer(old, { type: "patch", id, patch: { status: "done", matches: found, text: undo.error } })); return }
        if (undo?.kind === "move") { await data.moveItems([item.id], targetRef.current?.id ?? null); feedback("ok"); setEntries((old) => scanReducer(old, { type: "patch", id, patch: { status: "done", matches: found, text: `Moved into ${targetRef.current?.name}`, undo } })) }
        else if (undo?.kind === "quantity") { const appliedDelta = modeRef.current === "stockIn" ? 1000 : -1000, next = await data.changeQuantity(item.id, appliedDelta, "scan"); feedback("warn"); setEntries((old) => scanReducer(old, { type: "patch", id, patch: { status: "done", matches: found, text: `${appliedDelta > 0 ? "+1" : "−1"} → ${stockUnits(next)} ${next.unit}`, undo } })) }
        else { feedback("ok"); setEntries((old) => scanReducer(old, { type: "patch", id, patch: { status: "done", matches: found, text: `Found ${item.name}` } })) }
      } else { feedback(found.items.length || found.locations.length || found.generated ? "ok" : "warn"); setEntries((old) => scanReducer(old, { type: "patch", id, patch: { status: "done", matches: found, text: found.items.length > 1 ? `${found.items.length} items share this code — choose one below.` : found.generated && !found.generated.target ? "Free generated label" : !found.items.length && !found.locations.length ? "No match" : "Code found" } })) }
      await refresh();
    } catch (e) { feedback("error"); setEntries((old) => scanReducer(old, { type: "patch", id, patch: { status: "error", text: messageOf(e) } })) }
  }, [data, request, close, refresh]);
  const onCode = useCallback((raw: string) => {
    // A camera or wedge can report again before the previous inventory mutation completes. Keep every
    // scan, but resolve and apply them in order so stock and the selected destination never go stale.
    setScanning((count) => count + 1);
    pending.current = pending.current.then(() => resolveCode(raw)).finally(() => setScanning((count) => count - 1));
    return pending.current;
  }, [resolveCode]);
  const camera = useCamera((code) => void onCode(code), !busy && !scanning, request.pick ? 99999 : 2200);
  useWedge((code) => void onCode(code), !busy && !scanning);
  const closedRef = useRef(false);
  const pushedHistory = useRef(false);
  const cancel = useCallback((fromPop = false) => {
    if (closedRef.current) return;
    closedRef.current = true;
    camera.stop();
    if (request.pick && !done.current) { done.current = true; request.pick(null) }
    if (!fromPop && pushedHistory.current) {
      pushedHistory.current = false;
      window.history.back();
    }
    close();
  }, [camera, close, request]);
  useEffect(() => {
    try {
      window.history.pushState({ unpackScanner: true }, "");
      pushedHistory.current = true;
    } catch { /* history unavailable */ }
    const key = (e: KeyboardEvent) => e.key === "Escape" && cancel();
    const pop = () => {
      if (!pushedHistory.current) return;
      pushedHistory.current = false;
      cancel(true);
    };
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", key);
    window.addEventListener("popstate", pop);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("popstate", pop);
      document.body.style.overflow = previous;
      camera.stop();
      if (request.pick && !done.current) request.pick(null);
    };
  }, []);
  const choose = async (entry: ScanEntry, item: ItemRow) => {
    setBusy(entry.id);
    try {
      const undo = nextScanUndo(modeRef.current, item, targetRef.current?.id ?? null);
      if (undo && "error" in undo) throw new Error(undo.error);
      if (undo?.kind === "move") await data.moveItems([item.id], targetRef.current?.id ?? null);
      if (undo?.kind === "quantity") await data.changeQuantity(item.id, modeRef.current === "stockIn" ? 1000 : -1000, "scan");
      setEntries((old) => scanReducer(old, { type: "patch", id: entry.id, patch: { text: `${item.name}: action applied`, undo: undo ?? undefined } })); await refresh();
    } catch (e) { toast(messageOf(e), { tone: "error" }) } finally { setBusy(null) }
  };
  const undo = async (entry: ScanEntry) => {
    if (!entry.undo) return; setBusy(entry.id);
    try { if (entry.undo.kind === "quantity") await data.changeQuantity(entry.undo.item as ItemRow["id"], entry.undo.deltaMilli, entry.undo.reason); else await data.moveItems(entry.undo.items as ItemRow["id"][], entry.undo.location as LocationRow["id"] | null); await refresh(); setEntries((old) => scanReducer(old, { type: "patch", id: entry.id, patch: { undo: undefined, text: "Undone" } })); feedback("ok") } catch (e) { toast(messageOf(e), { tone: "error" }) } finally { setBusy(null) }
  };
  const title = request.pick ? request.title : ({ lookup: "Scan anything", putaway: "Put away", stockIn: "Stock in (+1 per scan)", stockOut: "Stock out (−1 per scan)" } as Record<ScanMode, string>)[mode ?? "lookup"];
  return <div className="fixed inset-0 z-[70] flex flex-col bg-black md:flex-row" role="dialog" aria-modal="true" aria-label={title}>
    <div className="relative h-[46dvh] shrink-0 overflow-hidden md:h-full md:flex-1"><video ref={camera.video} muted playsInline className="size-full object-cover" /><div className="pointer-events-none absolute inset-0 grid place-items-center"><div className={`size-48 rounded-xl border-2 shadow-[0_0_0_9999px_rgba(0,0,0,.2)] transition ${camera.hit && Date.now() - camera.hit < 400 ? "border-success" : "border-white/70"}`} /></div><div className="absolute inset-x-0 top-0 z-20 flex items-start gap-2 bg-gradient-to-b from-black/85 via-black/50 to-transparent px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-6 text-white"><div className="min-w-0 flex-1"><h2 className="typ-base-strong text-white">{title}</h2><p className="typ-caption text-white/75">{request.hint ?? (mode === "lookup" ? "Labels, places, product barcodes & QR codes" : "Camera or keyboard-wedge scanner")}</p></div>{camera.canTorch ? <IconButton label={camera.torch ? "Torch off" : "Torch on"} variant="overlay" size="lg" onClick={() => void camera.toggleTorch()}>{camera.torch ? <FlashlightOff /> : <Flashlight />}</IconButton> : null}{camera.canSwitch ? <IconButton label="Switch camera" variant="overlay" size="lg" onClick={camera.switchCamera}><RefreshCcw /></IconButton> : null}<button type="button" aria-label="Close scanner" onClick={() => cancel()} className="typ-body-bold inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-white/30 bg-black/75 px-3 text-white backdrop-blur transition-colors hover:bg-black/90 active:scale-95 [&_svg]:size-4"><X /><span>Close</span></button></div>{camera.status !== "scanning" ? <div className="absolute inset-x-5 top-24 z-10 mx-auto max-w-md rounded-lg bg-black/75 p-4 text-center text-sm text-white"><CameraOff className="mx-auto mb-2" /><p>{camera.error || "Starting camera…"}</p><Button variant="light" size="compact" className="mt-3" onClick={() => void camera.start()}>Try camera again</Button></div> : null}{!request.pick ? <div className="absolute inset-x-3 bottom-5 z-20 mx-auto max-w-lg"><Tabs variant="pills" value={mode} onValueChange={(v) => setMode(v as ScanMode)} items={[{ value: "lookup", label: "Lookup" }, { value: "putaway", label: "Put away" }, { value: "stockIn", label: "Stock in" }, { value: "stockOut", label: "Stock out" }]} className="bg-paper" /></div> : null}</div>
    <div className="relative z-10 -mt-4 flex min-h-0 flex-1 flex-col rounded-t-xl bg-paper text-ink md:mt-0 md:w-[440px] md:flex-none md:rounded-none md:border-l md:border-outline"><div className="space-y-3 p-3">{!request.pick && mode === "putaway" ? <div className="flex items-center gap-2 rounded-lg border border-info/30 bg-info/10 p-3"><MapPin className="typ-info" /><div className="min-w-0 flex-1"><div className="typ-caption">Putting away into</div><div className="truncate typ-body-bold">{target?.name ?? "Scan a place label first"}</div></div>{target ? <IconButton label="Clear target" onClick={() => setTarget(null)}><X /></IconButton> : null}</div> : null}<form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (manual.trim()) { const value = manual; setManual(""); void onCode(value) } }}><Input value={manual} onChange={(e) => setManual(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && manual.trim()) { e.preventDefault(); const value = manual; setManual(""); void onCode(value) } }} startIcon={<Keyboard />} placeholder="Type or wedge-scan a code, then Enter" aria-label="Manual code" /><Button type="submit" variant="outline">Go</Button></form></div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">{request.pick ? <div className="flex flex-col items-center gap-3 py-8 text-center typ-body-muted"><ScanLine className="size-8" />Point the camera at the code — it will be filled in automatically.<p className="typ-caption">USB/Bluetooth scanners work too.</p></div> : !entries.length ? <div className="flex flex-col items-center gap-3 py-8 text-center typ-body-muted"><ScanLine className="size-8" /><p>{mode === "lookup" ? "Scan a label, a place, or a product's own barcode / QR." : mode === "putaway" ? "Scan the place, then each thing going into it. Fast sorting!" : mode === "stockIn" ? "Each scan adds one to that item's stock." : "Each scan takes one from that item's stock."}</p><p className="typ-caption">USB/Bluetooth scanners work without clicking the input.</p></div> : entries.map((entry) => <ScanEntryCard key={entry.id} entry={entry} mode={mode} busy={busy === entry.id} choose={choose} undo={undo} open={(path) => { closedRef.current = true; pushedHistory.current = false; camera.stop(); close(); go(path, true) }} />)}</div>{!request.pick && entries.length ? <div className="p-3"><Button variant="ghost" onClick={() => setEntries([])}><Trash2 /> Clear history</Button></div> : null}
    </div>
  </div>;
}
function ScanEntryCard({ entry, mode, busy, choose, undo, open }: { entry: ScanEntry; mode: ScanMode; busy: boolean; choose(entry: ScanEntry, item: ItemRow): void; undo(entry: ScanEntry): void; open(path: string): void }) {
  const { adjust, refresh, scan } = useUnpack(), { toast } = useToasts(), matches = entry.matches?.items ?? [], locations = entry.matches?.locations ?? [];
  const delta = async (item: ItemRow, amount: number) => { try { await adjust(item, amount, "scan result"); await refresh() } catch (e) { toast(messageOf(e), { tone: "error" }) } };
  const createQuery = entry.matches?.generated && !entry.matches.generated.target ? `code=${encodeURIComponent(entry.matches.generated.code)}` : `barcode=${encodeURIComponent(entry.raw)}`;
  return <Card className="space-y-3 p-3"><div className="flex items-center gap-2"><Badge tone={entry.status === "error" ? "danger" : entry.status === "pending" ? "info" : "neutral"}>{displayCode(entry.raw)}</Badge><span className="typ-caption">{new Date(entry.at).toLocaleTimeString()}</span>{entry.status === "done" ? <Check className="ml-auto typ-success" /> : null}</div><p className="typ-body">{entry.text ?? "Looking up code…"}</p>
    {matches.map((item) => <div key={item.id} className="space-y-2 rounded-sm bg-stone p-2"><div className="flex items-center gap-2"><Package /><button className="min-w-0 flex-1 text-left" onClick={() => open(`/items/${item.id}`)}><div className="truncate typ-body-bold">{item.name}</div><div className="typ-caption">{stockUnits(item)} {item.unit}</div></button>{mode !== "lookup" ? <Button size="compact" variant="outline" loading={busy} onClick={() => choose(entry, item)}>Choose</Button> : null}</div>{mode === "lookup" ? <div className="flex gap-2"><Button size="compact" variant="control" disabled={millstock(item) < 1000} onClick={() => void delta(item, -1000)}>− 1</Button><Button size="compact" variant="control" onClick={() => void delta(item, 1000)}>+ 1</Button><Button size="compact" variant="outline" onClick={() => { scan("putaway") }}><MapPin /> Put away</Button></div> : null}</div>)}
    {locations.map((location) => <div key={location.id} className="flex items-center gap-2 rounded-sm bg-stone p-2"><button className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={() => open(`/locations/${location.id}`)}><MapPin /><span className="typ-body-bold">{location.name}</span></button>{mode === "lookup" ? <Button size="compact" variant="outline" onClick={() => { scan("putaway", location) }}>Put away here</Button> : <ArrowRight />}</div>)}
    {!matches.length && !locations.length && entry.status === "done" && (entry.text === "No match" || entry.text === "Free generated label") ? <div className="flex flex-wrap gap-2"><Button size="compact" onClick={() => open(`/items/new?${createQuery}`)}><Plus /> New item</Button>{entry.matches?.generated && !entry.matches.generated.target ? <Button size="compact" variant="outline" onClick={() => open(`/locations/new?${createQuery}`)}><Plus /> New place</Button> : null}<Button size="compact" variant="outline" onClick={() => open(`/items?q=${encodeURIComponent(entry.raw)}`)}><Search /> Search</Button></div> : null}{entry.undo ? <Button size="compact" variant="outline" loading={busy} onClick={() => undo(entry)}><Undo2 /> Undo</Button> : null}</Card>;
}

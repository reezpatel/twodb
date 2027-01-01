import { useCallback, useEffect, useRef, useState } from "react";
import { messageOf } from "@twodb/app-kit";
import { Badge, Button, Card, Input } from "@twodb/blocks";
import { ArrowRight, CameraOff, Check, Flashlight, FlashlightOff, Keyboard, MapPin, Package, Plus, RefreshCcw, ScanLine, Search, Trash2, X } from "lucide-react";
import { read, useUnpack, type ScanRequest } from "./context.tsx";
import { displayCode, scanReducer, stockUnits, wedgeKey, type ScanEntry } from "./domain.ts";
import {} from "./common.tsx";

interface Detector { detect(source: CanvasImageSource): Promise<{ rawValue: string }[]> }
type NativeDetector = new (options: { formats: string[] }) => Detector;
const FORMATS = ["qr_code", "code_128", "ean_13", "ean_8", "upc_a", "upc_e", "code_39", "code_93", "itf", "data_matrix", "codabar", "pdf417", "aztec"];
const MAX_SCAN_EDGE = 1024;
const SCAN_INTERVAL_MS = 120;
let detectorPromise: Promise<Detector> | null = null;
async function getNativeDetector(): Promise<Detector | null> {
  const Native = (window as unknown as { BarcodeDetector?: NativeDetector & { getSupportedFormats(): Promise<string[]> } }).BarcodeDetector;
  if (!Native) return null;
  const supported = await Native.getSupportedFormats().catch(() => [] as string[]);
  const formats = FORMATS.filter((f) => supported.includes(f));
  return formats.includes("qr_code") ? new Native({ formats }) : null;
}
export async function getDetector(): Promise<Detector> {
  detectorPromise ??= (async () => {
    try {
      const [{ BarcodeDetector, prepareZXingModule }, wasm] = await Promise.all([
        import("barcode-detector/ponyfill"),
        import("zxing-wasm/reader/zxing_reader.wasm?url"),
      ]);
      const response = await fetch(wasm.default, { credentials: "same-origin" });
      if (!response.ok) throw new Error(`Failed to load barcode decoder (${response.status})`);
      const wasmBinary = await response.arrayBuffer();
      await prepareZXingModule({
        overrides: { locateFile: () => wasm.default, wasmBinary },
        fireImmediately: true,
      });
      return new BarcodeDetector({ formats: FORMATS as never }) as unknown as Detector;
    } catch (wasmError) {
      const native = await getNativeDetector();
      if (native) return native;
      throw wasmError;
    }
  })().catch((err) => {
    detectorPromise = null;
    throw err;
  });
  return detectorPromise;
}

function cameraErrorText(e: unknown): string {
  if (e instanceof DOMException && e.name === "NotAllowedError") {
    return "Camera permission was denied. Allow it in settings, or enter a code manually.";
  }
  return messageOf(e) || (e instanceof Error && e.name ? `Camera error (${e.name}).` : "Could not start camera.");
}

async function openCameraStream(wanted: string, onResetDevice: () => void): Promise<MediaStream> {
  const attempts: { constraints: MediaStreamConstraints; clearSaved?: boolean }[] = [];
  if (wanted) {
    attempts.push({
      constraints: { video: { deviceId: { exact: wanted }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false },
    });
  }
  attempts.push(
    { constraints: { video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false }, clearSaved: !!wanted },
    { constraints: { video: { facingMode: "environment" }, audio: false }, clearSaved: !!wanted },
    { constraints: { video: true, audio: false }, clearSaved: !!wanted },
  );
  let lastError: unknown;
  for (const attempt of attempts) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia(attempt.constraints);
      if (attempt.clearSaved) onResetDevice();
      return stream;
    } catch (e) {
      lastError = e;
      if (e instanceof DOMException && (e.name === "NotAllowedError" || e.name === "SecurityError")) throw e;
    }
  }
  throw lastError ?? new Error("Could not open camera.");
}

export function useCamera(onCode: (code: string) => void, active: boolean, repeatMs = 2200) {
  const video = useRef<HTMLVideoElement>(null), stream = useRef<MediaStream | null>(null), callback = useRef(onCode), activeRef = useRef(active), generation = useRef(0), timer = useRef<number | null>(null);
  callback.current = onCode; activeRef.current = active;
  const [status, setStatus] = useState<"idle" | "starting" | "scanning" | "error">("idle"), [error, setError] = useState(""), [torch, setTorch] = useState(false), [canTorch, setCanTorch] = useState(false), [cameras, setCameras] = useState<MediaDeviceInfo[]>([]), [device, setDevice] = useState(read("unpack.camera") ?? ""), [hit, setHit] = useState(0);
  const stop = useCallback(() => { generation.current++; if (timer.current !== null) { window.clearTimeout(timer.current); timer.current = null } stream.current?.getTracks().forEach((track) => track.stop()); stream.current = null; if (video.current) video.current.srcObject = null; setStatus("idle"); setTorch(false); setCanTorch(false) }, []);
  const start = useCallback(async (wanted = device) => {
    stop(); setError(""); setStatus("starting"); const gen = ++generation.current;
    if (!navigator.mediaDevices?.getUserMedia) { setStatus("error"); setError("Camera needs a secure HTTPS connection. You can still enter a code manually."); return }
    let own: MediaStream | null = null;
    try {
      own = await openCameraStream(wanted, () => {
        setDevice("");
        try { localStorage.removeItem("unpack.camera") } catch {}
      });
      if (gen !== generation.current || !video.current) { own.getTracks().forEach((t) => t.stop()); return }
      stream.current = own; video.current.srcObject = own; await video.current.play();
      if (gen !== generation.current) return;
      const track = own.getVideoTracks()[0], capabilities = track?.getCapabilities() as MediaTrackCapabilities & { torch?: boolean };
      setCanTorch(!!capabilities?.torch);
      void navigator.mediaDevices.enumerateDevices().then((devices) => setCameras(devices.filter((d) => d.kind === "videoinput"))).catch(() => undefined);
      const decode = await getDetector();
      if (gen !== generation.current) return;
      if (!decode) { setStatus("error"); setError("Camera barcode scanning is unavailable here. You can still enter a code manually."); return }
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      setStatus("scanning"); let last = { code: "", at: 0 }, failures = 0;
      const schedule = (delay = SCAN_INTERVAL_MS) => {
        if (gen !== generation.current) return;
        timer.current = window.setTimeout(() => { timer.current = null; void tick() }, delay);
      };
      const tick = async () => {
        if (gen !== generation.current) return;
        const source = video.current;
        if (!activeRef.current || !source || source.readyState < 2 || !source.videoWidth || !source.videoHeight) { schedule(); return }
        try {
          let frame: CanvasImageSource = source;
          if (ctx) {
            const scale = Math.min(1, MAX_SCAN_EDGE / Math.max(source.videoWidth, source.videoHeight));
            const width = Math.max(1, Math.round(source.videoWidth * scale)), height = Math.max(1, Math.round(source.videoHeight * scale));
            if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height }
            ctx.drawImage(source, 0, 0, width, height);
            frame = canvas;
          }
          const found = await decode.detect(frame);
          if (gen !== generation.current) return;
          failures = 0;
          const code = found[0]?.rawValue.trim(), now = Date.now();
          if (code && (code !== last.code || now - last.at > repeatMs)) { last = { code, at: now }; setHit(now); callback.current(code) }
          else if (code) last.at = now;
        } catch (err) {
          if (gen !== generation.current) return;
          failures += 1;
          if (failures >= 5) { setStatus("error"); setError(`Scanner failed to decode frames: ${cameraErrorText(err)}`); return }
        }
        schedule();
      };
      void tick();
    } catch (e) { own?.getTracks().forEach((t) => t.stop()); if (gen === generation.current) { setStatus("error"); setError(cameraErrorText(e)) } }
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
  const { data, go } = useUnpack();
  const [entries, setEntries] = useState<ScanEntry[]>([]), [manual, setManual] = useState("");
  const sequence = useRef(0), pending = useRef(Promise.resolve());
  const done = useRef(false), [scanning, setScanning] = useState(0);
  const closedRef = useRef(false);
  const pushedHistory = useRef(false);
  const stopCameraRef = useRef<() => void>(() => {});
  const openPath = useCallback((path: string) => {
    if (closedRef.current) return;
    closedRef.current = true;
    pushedHistory.current = false;
    stopCameraRef.current();
    close();
    go(path, true);
  }, [close, go]);
  const resolveCode = useCallback(async (rawValue: string) => {
    const raw = rawValue.trim(); if (!raw) return;
    if (request.pick) { if (!done.current) { done.current = true; feedback("ok"); request.pick(raw); close() } return }
    const id = ++sequence.current;
    try {
      const found = await data.findCode(raw);
      if (closedRef.current) return;
      if (found.items.length === 1 && !found.locations.length) {
        feedback("ok");
        openPath(`/items/${found.items[0]!.id}`);
        return;
      }
      if (found.locations.length === 1 && !found.items.length) {
        feedback("ok");
        openPath(`/locations/${found.locations[0]!.id}`);
        return;
      }
      const total = found.items.length + found.locations.length;
      feedback(total || found.generated ? "ok" : "warn");
      const text = total > 1
        ? `${total} matches share this code — choose one below.`
        : found.generated && !found.generated.target
          ? "Free generated label"
          : "No match";
      setEntries((old) => scanReducer(old, { type: "add", entry: { id, raw, at: Date.now(), status: "done", matches: found, text } }));
    } catch (e) {
      feedback("error");
      setEntries((old) => scanReducer(old, { type: "add", entry: { id, raw, at: Date.now(), status: "error", text: messageOf(e) } }));
    }
  }, [data, request, close, openPath]);
  const onCode = useCallback((raw: string) => {
    setScanning((count) => count + 1);
    pending.current = pending.current.then(() => resolveCode(raw)).finally(() => setScanning((count) => count - 1));
    return pending.current;
  }, [resolveCode]);
  const camera = useCamera((code) => void onCode(code), !scanning, request.pick ? 99999 : 2200);
  stopCameraRef.current = camera.stop;
  useWedge((code) => void onCode(code), !scanning);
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
  const [previewHeight, setPreviewHeight] = useState<number>(() => Math.round(window.innerHeight * 0.46));
  useEffect(() => {
    let lastWidth = window.innerWidth;
    const onResize = () => {
      if (window.innerWidth !== lastWidth) {
        lastWidth = window.innerWidth;
        setPreviewHeight(Math.round(window.innerHeight * 0.46));
      }
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  const title = request.pick ? (request.title ?? "Scan") : "Scan anything";
  const camBtn = "inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-black/45 text-white/90 backdrop-blur-sm transition-colors hover:bg-black/65 active:scale-95 [&_svg]:size-4";
  return <div className="fixed inset-0 z-[70] flex flex-col bg-black md:flex-row" style={{ ["--scan-preview-h" as string]: `${previewHeight}px` }} role="dialog" aria-modal="true" aria-label={title}>
    <div className="relative h-[var(--scan-preview-h,46dvh)] max-h-[calc(100%-4.5rem)] shrink-0 overflow-hidden md:h-full md:max-h-none md:flex-1"><video ref={camera.video} autoPlay muted playsInline className="absolute inset-0 size-full object-cover" /><div className="pointer-events-none absolute inset-0 grid place-items-center"><div className={`size-48 rounded-xl border-2 shadow-[0_0_0_9999px_rgba(0,0,0,.2)] transition ${camera.hit && Date.now() - camera.hit < 400 ? "border-success" : "border-white/70"}`} /></div><div className="absolute inset-x-0 top-0 z-20 flex items-center gap-1.5 bg-gradient-to-b from-black/75 via-black/40 to-transparent px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-5 text-white"><div className="min-w-0 flex-1"><h2 className="typ-base-strong text-white">{title}</h2>{request.pick && request.hint ? <p className="typ-caption text-white/75">{request.hint}</p> : null}</div>{camera.canTorch ? <button type="button" aria-label={camera.torch ? "Torch off" : "Torch on"} onClick={() => void camera.toggleTorch()} className={camera.torch ? `${camBtn} bg-white/25 text-white` : camBtn}>{camera.torch ? <FlashlightOff /> : <Flashlight />}</button> : null}{camera.canSwitch ? <button type="button" aria-label="Switch camera" onClick={camera.switchCamera} className={camBtn}><RefreshCcw /></button> : null}<button type="button" aria-label="Close scanner" onClick={() => cancel()} className={camBtn}><X /></button></div>{camera.status !== "scanning" ? <div className="absolute inset-x-5 top-24 z-10 mx-auto max-w-md rounded-lg bg-black/75 p-4 text-center text-sm text-white"><CameraOff className="mx-auto mb-2" /><p>{camera.error || "Starting camera…"}</p><Button variant="light" size="compact" className="mt-3" onClick={() => void camera.start()}>Try camera again</Button></div> : null}</div>
    <div className="relative z-10 -mt-4 flex min-h-0 flex-1 flex-col rounded-t-xl bg-paper text-ink md:mt-0 md:w-[440px] md:flex-none md:rounded-none md:border-l md:border-outline"><div className="space-y-3 p-3"><form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (manual.trim()) { const value = manual; setManual(""); void onCode(value) } }}><Input value={manual} onChange={(e) => setManual(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && manual.trim()) { e.preventDefault(); const value = manual; setManual(""); void onCode(value) } }} startIcon={<Keyboard />} placeholder="Enter a code" aria-label="Manual code" /><Button type="submit" variant="outline">Go</Button></form></div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">{request.pick ? <div className="flex flex-col items-center gap-3 py-8 text-center typ-body-muted"><ScanLine className="size-8" />Point the camera at the code — it will be filled in automatically.</div> : !entries.length ? <div className="flex flex-col items-center gap-3 py-8 text-center typ-body-muted"><ScanLine className="size-8" /><p>Scan a label, a place, or a product's own barcode / QR to open it.</p></div> : entries.map((entry) => <ScanEntryCard key={entry.id} entry={entry} open={openPath} />)}</div>{!request.pick && entries.length ? <div className="p-3"><Button variant="ghost" onClick={() => setEntries([])}><Trash2 /> Clear history</Button></div> : null}
    </div>
  </div>;
}
function ScanEntryCard({ entry, open }: { entry: ScanEntry; open(path: string): void }) {
  const matches = entry.matches?.items ?? [], locations = entry.matches?.locations ?? [];
  const createQuery = entry.matches?.generated && !entry.matches.generated.target ? `code=${encodeURIComponent(entry.matches.generated.code)}` : `barcode=${encodeURIComponent(entry.raw)}`;
  return <Card className="space-y-3 p-3"><div className="flex items-center gap-2"><Badge tone={entry.status === "error" ? "danger" : entry.status === "pending" ? "info" : "neutral"}>{displayCode(entry.raw)}</Badge><span className="typ-caption">{new Date(entry.at).toLocaleTimeString()}</span>{entry.status === "done" ? <Check className="ml-auto typ-success" /> : null}</div><p className="typ-body">{entry.text ?? "Looking up code…"}</p>
    {matches.map((item) => <button key={item.id} type="button" className="flex w-full items-center gap-2 rounded-sm bg-stone p-2 text-left" onClick={() => open(`/items/${item.id}`)}><Package /><div className="min-w-0 flex-1"><div className="truncate typ-body-bold">{item.name}</div><div className="typ-caption">{stockUnits(item)} {item.unit}</div></div><ArrowRight /></button>)}
    {locations.map((location) => <button key={location.id} type="button" className="flex w-full items-center gap-2 rounded-sm bg-stone p-2 text-left" onClick={() => open(`/locations/${location.id}`)}><MapPin /><span className="min-w-0 flex-1 truncate typ-body-bold">{location.name}</span><ArrowRight /></button>)}
    {!matches.length && !locations.length && entry.status === "done" && (entry.text === "No match" || entry.text === "Free generated label") ? <div className="flex flex-wrap gap-2"><Button size="compact" onClick={() => open(`/items/new?${createQuery}`)}><Plus /> New item</Button>{entry.matches?.generated && !entry.matches.generated.target ? <Button size="compact" variant="outline" onClick={() => open(`/locations/new?${createQuery}`)}><Plus /> New place</Button> : null}<Button size="compact" variant="outline" onClick={() => open(`/items?q=${encodeURIComponent(entry.raw)}`)}><Search /> Search</Button></div> : null}</Card>;
}

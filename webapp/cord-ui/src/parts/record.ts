import { newId } from "@twodb/app-kit";
import { useCallback, useEffect, useRef, useState } from "react";
import { loudnessText } from "../lib/preview.ts";
import type { NewFile } from "../lib/store.ts";
import { plainKind } from "./files.ts";

const KINDS = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"];
/** Longer ones stop by themselves. */
const LONGEST = 30 * 60_000;

export interface Recorder {
  /** Missing while nothing is recorded. */
  now?: { millis: number; loudness: number[] };
  start: () => Promise<void>;
  /** Nothing if it was too short to hear anything. */
  finish: () => Promise<NewFile | undefined>;
  cancel: () => void;
}
/** Records the microphone. */
export function useRecorder(): Recorder {
  const [now, setNow] = useState<Recorder["now"]>();
  const running = useRef<{ recorder: MediaRecorder; pieces: Blob[]; levels: number[]; begun: number; stop: () => void } | null>(null);
  const end = useCallback(() => {
    running.current?.stop();
    running.current = null;
    setNow(undefined);
  }, []);
  useEffect(() => end, [end]);
  const start = useCallback(async () => {
    if (running.current) return;
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    const kind = KINDS.find((k) => MediaRecorder.isTypeSupported(k));
    const recorder = new MediaRecorder(stream, { ...(kind && { mimeType: kind }), audioBitsPerSecond: 32_000 });
    const pieces: Blob[] = [];
    const levels: number[] = [];
    recorder.ondataavailable = (e) => e.data.size && pieces.push(e.data);
    const audio = new AudioContext();
    const analyser = Object.assign(audio.createAnalyser(), { fftSize: 1024 });
    audio.createMediaStreamSource(stream).connect(analyser);
    const wave = new Float32Array(analyser.fftSize);
    const begun = Date.now();
    const timer = setInterval(() => {
      analyser.getFloatTimeDomainData(wave);
      const level = Math.min(1, Math.sqrt(wave.reduce((n, x) => n + x * x, 0) / wave.length) * 4);
      levels.push(level);
      const millis = Date.now() - begun;
      setNow({ millis, loudness: levels.slice(-80) });
      if (millis > LONGEST && recorder.state === "recording") recorder.pause();
    }, 100);
    const stop = () => {
      clearInterval(timer);
      if (recorder.state !== "inactive") recorder.stop();
      stream.getTracks().forEach((t) => t.stop());
      void audio.close();
    };
    running.current = { recorder, pieces, levels, begun, stop };
    recorder.start(1000);
    setNow({ millis: 0, loudness: [] });
  }, []);
  const finish = useCallback(async () => {
    const r = running.current;
    if (!r) return undefined;
    const millis = Math.min(LONGEST, Date.now() - r.begun);
    const over = new Promise((ok) => r.recorder.addEventListener("stop", ok, { once: true }));
    end();
    await over;
    const data = new Blob(r.pieces, { type: r.recorder.mimeType });
    if (millis < 500 || !data.size) return undefined;
    const kind = plainKind(r.recorder.mimeType);
    return { id: newId<"AttachmentRow">(), data, name: `Recording.${kind.split("/")[1]}`, kind, width: null, height: null, millis, preview: loudnessText(r.levels), local: URL.createObjectURL(data) };
  }, [end]);
  return { now, start, finish, cancel: end };
}

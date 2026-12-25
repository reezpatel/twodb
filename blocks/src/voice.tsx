import * as React from "react";
import { Loader2, Mic, Pause, Play, Send, Trash2 } from "lucide-react";
import { IconButton } from "./icon-button";
import { cn } from "./utils";

/** `1:05` */
export const clock = (millis: number) => {
  const s = Math.max(0, Math.round(millis / 1000));
  const [h, m] = [Math.floor(s / 3600), Math.floor((s % 3600) / 60)];
  return (h ? `${h}:${String(m).padStart(2, "0")}` : String(m)) + `:${String(s % 60).padStart(2, "0")}`;
};
const SPEEDS = [1, 1.5, 2];
/** Only one recording plays at a time. */
let playing: HTMLAudioElement | undefined;

export interface VoicePlayerProps {
  /** Gives an address that can be played. Called when it is pressed for the first time. */
  load: () => Promise<string>;
  /** From 0 to 1, for each bar. */
  loudness: number[];
  millis: number;
  /** Not there yet, or while it is sent. */
  disabled?: boolean;
}

/** A recording that can be heard here. */
export function VoicePlayer({ load, loudness, millis, disabled }: VoicePlayerProps) {
  const audio = React.useRef<HTMLAudioElement>(null);
  const [src, setSrc] = React.useState<string>();
  const [state, setState] = React.useState<"still" | "loading" | "playing" | "failed">("still");
  const [at, setAt] = React.useState(0);
  const [speed, setSpeed] = React.useState(1);
  const bars = loudness.length ? loudness : Array<number>(40).fill(0.1);
  const start = async () => {
    const a = audio.current!;
    if (state === "playing") return a.pause();
    setState("loading");
    try {
      if (!a.src) {
        const address = await load();
        setSrc(address);
        a.src = address;
      }
      a.playbackRate = speed;
      await a.play();
    } catch {
      setState("failed");
      setSrc(undefined);
      a.removeAttribute("src");
    }
  };
  const seek = (part: number) => {
    const a = audio.current!;
    const next = Math.min(1, Math.max(0, part)) * millis;
    setAt(next);
    if (src) a.currentTime = next / 1000;
  };
  return (
    <div data-slot="voice-player" data-state={state} className="flex w-64 max-w-full items-center gap-2 font-sans">
      <audio
        ref={audio}
        preload="none"
        onLoadedMetadata={(e) => at && (e.currentTarget.currentTime = at / 1000)}
        onPlay={(e) => {
          if (playing !== e.currentTarget) playing?.pause();
          playing = e.currentTarget;
          setState("playing");
        }}
        onPause={() => setState((s) => (s === "playing" ? "still" : s))}
        onEnded={() => {
          setState("still");
          setAt(0);
        }}
        onTimeUpdate={(e) => setAt(e.currentTarget.currentTime * 1000)}
      />
      <IconButton label={state === "playing" ? "Pause" : "Play the recording"} variant="solid" size="lg" shape="circle" disabled={disabled || state === "loading"} onClick={() => void start()}>
        {state === "loading" ? <Loader2 className="animate-spin" /> : state === "playing" ? <Pause /> : <Play />}
      </IconButton>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div
          role="slider"
          tabIndex={disabled ? -1 : 0}
          aria-label="Place in the recording"
          aria-valuemin={0}
          aria-valuemax={Math.round(millis / 1000)}
          aria-valuenow={Math.round(at / 1000)}
          aria-valuetext={`${clock(at)} of ${clock(millis)}`}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            seek((e.clientX - r.left) / r.width);
          }}
          onKeyDown={(e) => {
            const by = { ArrowRight: 5000, ArrowLeft: -5000 }[e.key];
            if (!by) return;
            e.preventDefault();
            seek((at + by) / millis);
          }}
          className="flex h-6 cursor-pointer items-center gap-px rounded-[3px] outline-none focus-visible:outline-2 focus-visible:outline-ion-deep"
        >
          {bars.map((b, i) => (
            <span key={i} className={cn("min-w-0 flex-1 rounded-full", (i + 0.5) / bars.length <= at / millis ? "bg-ion-deep" : "bg-ink/35")} style={{ height: `${Math.max(12, b * 100)}%` }} />
          ))}
        </div>
        <span className="text-[11px] leading-3 text-ink/75 tabular-nums">{state === "failed" ? "It cannot be played" : clock(state === "playing" || at ? at : millis)}</span>
      </div>
      <button
        type="button"
        aria-label={`Speed: ${speed}`}
        disabled={disabled}
        onClick={() => {
          const next = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length]!;
          setSpeed(next);
          if (audio.current) audio.current.playbackRate = next;
        }}
        className="min-w-8 rounded-full bg-ink/10 px-1.5 py-0.5 text-[11px] text-ink outline-none hover:bg-ink/15 focus-visible:outline-2 focus-visible:outline-ion-deep"
      >
        {speed}×
      </button>
    </div>
  );
}

/** While something is recorded: how long, how loud, away with it, or send it. */
export function VoiceRecording({ millis, loudness, busy, onCancel, onSend }: { millis: number; loudness: number[]; busy?: boolean; onCancel: () => void; onSend: () => void }) {
  return (
    <div role="group" aria-label="Recording" data-slot="voice-recording" className="flex h-11 min-w-0 items-center gap-2 px-1 font-sans">
      <IconButton label="Throw the recording away" size="lg" variant="danger" onClick={onCancel}>
        <Trash2 />
      </IconButton>
      <Mic aria-hidden className="size-4 shrink-0 animate-pulse text-destructive motion-reduce:animate-none" />
      <span role="timer" className="shrink-0 text-[13px] text-ink tabular-nums">{clock(millis)}</span>
      <div aria-hidden className="flex h-7 min-w-0 flex-1 items-center justify-end gap-0.5 overflow-hidden">
        {loudness.slice(-80).map((l, i) => (
          <span key={i} className="w-0.5 shrink-0 rounded-full bg-ink/60" style={{ height: `${Math.max(8, l * 100)}%` }} />
        ))}
      </div>
      <IconButton label="Send the recording" size="lg" variant="solid" shape="circle" disabled={busy} onClick={onSend}>
        {busy ? <Loader2 className="animate-spin" /> : <Send />}
      </IconButton>
    </div>
  );
}

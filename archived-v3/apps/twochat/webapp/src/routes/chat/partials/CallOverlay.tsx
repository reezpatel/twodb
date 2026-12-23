import { Mic, MicOff, Phone, PhoneOff, Video, VideoOff, X } from "lucide-react";
import type { CallInvite } from "../../../lib/call-contract";

export interface CallOverlayProps {
  invite: CallInvite | null;
  pending: CallInvite | null;
  active: CallInvite | null;
  status: string;
  muted: boolean;
  camera: boolean;
  error: string | null;
  videoRef: React.RefObject<HTMLDivElement | null>;
  onAnswer: () => void;
  onEnd: () => void;
  onMute: () => void;
  onCamera: () => void;
  onDismiss: () => void;
}

export function CallOverlay(props: CallOverlayProps) {
  if (props.error)
    return (
      <div
        role="alert"
        className="fixed inset-x-4 bottom-4 z-50 flex items-center justify-between rounded-lg border border-red-500/30 bg-card p-4 text-sm text-red-600 shadow-lg"
      >
        <span>{props.error}</span>
        <button aria-label="Dismiss call error" onClick={props.onDismiss}>
          <X size={16} />
        </button>
      </div>
    );
  if (props.invite)
    return (
      <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-6" role="dialog" aria-modal="true" aria-label="Incoming call">
        <div className="w-full max-w-sm rounded-2xl border border-border bg-card p-8 text-center shadow-xl">
          <div className="mx-auto grid size-16 place-items-center rounded-full bg-primary/10 text-primary">
            <Phone size={28} />
          </div>
          <h2 className="mt-5 text-lg font-semibold">{props.invite.callerName}</h2>
          <p className="mt-1 text-sm text-muted-foreground">Incoming {props.invite.video ? "video" : "audio"} call</p>
          <div className="mt-7 flex justify-center gap-4">
            <button onClick={props.onEnd} className="flex items-center gap-2 rounded-full bg-destructive px-5 py-2.5 text-sm text-destructive-foreground">
              <PhoneOff size={16} /> Decline
            </button>
            <button autoFocus onClick={props.onAnswer} className="flex items-center gap-2 rounded-full bg-emerald-600 px-5 py-2.5 text-sm text-white">
              <Phone size={16} /> Answer
            </button>
          </div>
        </div>
      </div>
    );
  if (!props.active && !props.pending) return null;
  return (
    <section
      className="fixed inset-x-4 bottom-4 z-40 mx-auto max-w-3xl overflow-hidden rounded-xl border border-border bg-card shadow-xl"
      aria-label="Active call"
    >
      <div ref={props.videoRef} className="aspect-video w-full bg-slate-950 [&_video]:size-full [&_video]:object-cover" />
      <div className="flex items-center justify-between gap-3 p-3">
        <div>
          <p className="text-sm font-medium">{props.active?.callerName ?? props.pending?.callerName}</p>
          <p role="status" className="text-xs text-muted-foreground">
            {props.pending ? "Ringing…" : props.status === "connected" ? "Connected" : "Connecting…"}
          </p>
        </div>
        <div className="flex gap-2">
          <button aria-label={props.muted ? "Unmute" : "Mute"} onClick={props.onMute} className="rounded-full border border-border p-2">
            {props.muted ? <MicOff size={17} /> : <Mic size={17} />}
          </button>
          <button aria-label={props.camera ? "Disable camera" : "Enable camera"} onClick={props.onCamera} className="rounded-full border border-border p-2">
            {props.camera ? <Video size={17} /> : <VideoOff size={17} />}
          </button>
          <button aria-label="End call" onClick={props.onEnd} className="rounded-full bg-destructive p-2 text-destructive-foreground">
            <PhoneOff size={17} />
          </button>
        </div>
      </div>
    </section>
  );
}

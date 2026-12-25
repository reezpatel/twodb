import { codeOf, HostError, messageOf } from "@twodb/app-kit/lib";
import type { LocalVideoTrack, RemoteTrack, Room } from "livekit-client";
import type { CallRow, CallTicket } from "../api/cord.ts";
import type { Host } from "../host.ts";
import type { CallNews, ChatId } from "../lib/store.ts";

export interface Choice {
  id: string;
  label: string;
}
type DeviceKind = "audioinput" | "videoinput" | "audiooutput";
/** The call of this window. */
export interface OwnCall {
  chat: ChatId;
  row?: CallRow;
  /** `trying`: before the server has answered. */
  state: "trying" | "ringing" | "connecting" | "running" | "back" | "over";
  /** Why it is over, or what does not work. */
  notice?: string;
  since?: number;
  microphone: boolean;
  camera: boolean;
  own?: Attach;
  theirs?: Attach;
  theirMicrophone: boolean;
  quality: "good" | "fair" | "poor";
  devices: Record<DeviceKind, Choice[]>;
  chosen: Partial<Record<DeviceKind, string>>;
  /** The browser wants a click before it plays sound. */
  silent: boolean;
}
export type Attach = (video: HTMLVideoElement) => () => void;
export interface CallState {
  own?: OwnCall;
  /** Somebody calls, and nobody has answered. */
  ringing?: CallRow;
}

const NOTHING: Record<DeviceKind, Choice[]> = { audioinput: [], videoinput: [], audiooutput: [] };
const BACK = 30_000;

/** Calls of this window: ringing, talking, and what LiveKit says about it. Without React. */
export class Calls {
  state: CallState = {};
  private listeners = new Set<() => void>();
  private room?: Room;
  private turn = 0;
  private audio = new Set<HTMLMediaElement>();
  private lost?: ReturnType<typeof setTimeout>;
  private left?: ReturnType<typeof setTimeout>;
  private host: Host;
  private me: string;
  private device: string;

  constructor(host: Host, me: string, device: string) {
    this.host = host;
    this.me = me;
    this.device = device;
  }
  subscribe = (tell: () => void) => (this.listeners.add(tell), () => void this.listeners.delete(tell));
  get = () => this.state;
  private set(part: CallState) {
    this.state = { ...this.state, ...part };
    this.listeners.forEach((l) => l());
  }
  private own(part: Partial<OwnCall>) {
    if (this.state.own) this.set({ own: { ...this.state.own, ...part } });
  }

  /** What the server tells everybody who takes part. */
  heard = (news: CallNews) => {
    if ("ringing" in news) {
      const c = news.ringing;
      if (c.by !== this.me && c.state === "ringing" && this.state.own?.row?.id !== c.id) this.set({ ringing: c });
      return;
    }
    const c = news.changed;
    if (this.state.ringing?.id === c.id && c.state !== "ringing") this.set({ ringing: undefined });
    const own = this.state.own;
    if (own?.row?.id !== c.id || own.state === "over") return;
    if (["ringing", "running"].includes(c.state)) {
      if (c.state === "running" && own.state === "ringing") this.own({ row: c, state: "connecting" }), this.running();
      else this.own({ row: c });
      return;
    }
    const why: Record<string, string> = { missed: "No answer", declined: "Declined", busy: "They are in another call", failed: "The call did not work" };
    void this.over(why[c.state] ?? "The call is over");
  };

  /** `video` only says whether the camera is on at first. */
  async start(chat: ChatId, video: boolean) {
    if (this.state.own && this.state.own.state !== "over") return;
    await this.enter(chat, video, () => this.host.call("cord.call.start", { chat, video, device: this.device }));
  }
  async answer(video: boolean) {
    const c = this.state.ringing;
    if (!c) return;
    if (this.state.own && this.state.own.state !== "over") await this.end();
    this.set({ ringing: undefined });
    await this.enter(c.chat_id, video, () => this.host.call("cord.call.answer", { id: c.id, device: this.device }));
  }
  decline() {
    const c = this.state.ringing;
    this.set({ ringing: undefined });
    if (c) void this.host.call("cord.call.end", { id: c.id, why: "declined" }).catch(() => {});
  }
  async end() {
    const own = this.state.own;
    if (!own) return;
    if (own.state === "over") return this.set({ own: undefined });
    if (own.row) void this.host.call("cord.call.end", { id: own.row.id, why: "ended" }).catch(() => {});
    await this.over("The call is over");
  }
  private async over(notice: string) {
    const turn = ++this.turn;
    clearTimeout(this.lost);
    clearTimeout(this.left);
    const room = this.room;
    this.room = undefined;
    this.audio.forEach((a) => a.remove());
    this.audio.clear();
    this.own({ state: "over", notice, own: undefined, theirs: undefined });
    void room?.disconnect().catch(() => {});
    setTimeout(() => this.turn === turn && this.state.own?.state === "over" && this.set({ own: undefined }), 2500);
  }

  private async enter(chat: ChatId, video: boolean, ask: () => Promise<CallTicket>) {
    const turn = ++this.turn;
    const here = () => this.turn === turn;
    this.set({ own: { chat, state: "trying", microphone: true, camera: video, theirMicrophone: true, quality: "good", devices: NOTHING, chosen: {}, silent: false } });
    let ticket: CallTicket | undefined;
    try {
      // Large, so it only comes with the first call.
      const [kit, t] = await Promise.all([import("livekit-client"), ask()]);
      ticket = t;
      if (!here()) {
        void this.host.call("cord.call.end", { id: t.call.id, why: "ended" }).catch(() => {});
        return;
      }
      this.own({ row: t.call, state: t.call.state === "running" ? "connecting" : "ringing" });
      await this.connect(kit, t, video, here);
    } catch (e) {
      if (!here()) return;
      if (ticket) void this.host.call("cord.call.end", { id: ticket.call.id, why: "failed" }).catch(() => {});
      await this.over(e instanceof HostError || codeOf(e) ? messageOf(e) : "The server for calls cannot be reached.");
    }
  }

  private async connect(kit: typeof import("livekit-client"), ticket: CallTicket, video: boolean, here: () => boolean) {
    const { Room, RoomEvent: E, Track, VideoPresets, ConnectionQuality } = kit;
    const room = new Room({
      adaptiveStream: true,
      dynacast: true,
      disconnectOnPageLeave: true,
      audioCaptureDefaults: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      videoCaptureDefaults: { resolution: VideoPresets.h720.resolution },
      publishDefaults: { videoEncoding: VideoPresets.h720.encoding, simulcast: true },
    });
    this.room = room;
    const show = (track: { attach: (e: HTMLVideoElement) => unknown; detach: (e: HTMLVideoElement) => unknown }): Attach => (e) => (track.attach(e), () => void track.detach(e));
    const add = (track: RemoteTrack) => {
      if (track.kind === Track.Kind.Video) return this.own({ theirs: show(track) });
      const a = track.attach();
      a.hidden = true;
      document.body.append(a);
      this.audio.add(a);
    };
    const QUALITY: Partial<Record<string, OwnCall["quality"]>> = { [ConnectionQuality.Poor]: "poor", [ConnectionQuality.Lost]: "poor", [ConnectionQuality.Good]: "good", [ConnectionQuality.Excellent]: "good" };
    let [mine, theirs]: OwnCall["quality"][] = ["good", "good"];
    // A room that was left may still tell something. That does not concern the next call.
    const current = <A extends unknown[]>(then: (...a: A) => unknown) => (...a: A) => void (this.room === room && then(...a));
    room
      .on(E.TrackSubscribed, current(add))
      .on(E.TrackUnsubscribed, (track) => {
        track.detach().forEach((e) => (this.audio.delete(e), e.tagName === "AUDIO" && e.remove()));
        if (track.kind === Track.Kind.Video && this.room === room) this.own({ theirs: undefined });
      })
      .on(E.TrackMuted, (p, who) => {
        if (who === room.localParticipant || this.room !== room) return;
        if (p.kind === Track.Kind.Video) this.own({ theirs: undefined });
        else this.own({ theirMicrophone: false });
      })
      .on(E.TrackUnmuted, (p, who) => {
        if (who === room.localParticipant || this.room !== room) return;
        if (p.kind === Track.Kind.Video && p.track) this.own({ theirs: show(p.track as RemoteTrack) });
        else if (p.kind !== Track.Kind.Video) this.own({ theirMicrophone: true });
      })
      .on(E.LocalTrackPublished, (p) => p.kind === Track.Kind.Video && this.room === room && this.own({ own: show(p.track as LocalVideoTrack), camera: true }))
      .on(E.LocalTrackUnpublished, (p) => p.kind === Track.Kind.Video && this.room === room && this.own({ own: undefined }))
      .on(E.ParticipantConnected, current(() => {
        clearTimeout(this.left);
        this.running();
      }))
      .on(E.ParticipantDisconnected, current(() => {
        this.own({ theirs: undefined, notice: "They lost the connection. Waiting for them…" });
        clearTimeout(this.left);
        this.left = setTimeout(() => void this.end(), BACK);
      }))
      .on(E.ConnectionQualityChanged, (q, who) => {
        if (this.room !== room) return;
        if (who === room.localParticipant) mine = QUALITY[q] ?? mine;
        else theirs = QUALITY[q] ?? theirs;
        this.own({ quality: mine === "poor" ? "poor" : theirs === "poor" ? "fair" : "good" });
      })
      .on(E.Reconnecting, current(() => {
        if (this.state.own?.state === "running") this.own({ state: "back" });
        clearTimeout(this.lost);
        this.lost = setTimeout(() => void this.end(), BACK);
      }))
      .on(E.Reconnected, current(() => {
        clearTimeout(this.lost);
        if (this.state.own?.state === "back") this.own({ state: "running" });
        // Who came in the meantime.
        this.running();
      }))
      .on(E.Disconnected, () => {
        if (!here()) return;
        // The server says why it ended. If it did not, try once more to get in.
        void this.back(kit, ticket, here);
      })
      .on(E.AudioPlaybackStatusChanged, () => this.own({ silent: !room.canPlaybackAudio }))
      .on(E.MediaDevicesChanged, () => void this.readDevices(kit))
      .on(E.ActiveDeviceChanged, (kind, id) => this.own({ chosen: { ...this.state.own?.chosen, [kind]: id } }));
    await room.connect(ticket.address, ticket.token);
    if (!here()) return void room.disconnect();
    if (room.remoteParticipants.size) this.running();
    // One without the other still makes a call.
    await room.localParticipant.setMicrophoneEnabled(true).catch(() => this.own({ microphone: false, notice: "The microphone cannot be used. Allow it in the settings of the browser." }));
    if (video && here()) await this.setCamera(true);
    if (here()) await this.readDevices(kit);
  }
  private back = async (kit: typeof import("livekit-client"), old: CallTicket, here: () => boolean) => {
    this.own({ state: "back", theirs: undefined, own: undefined });
    try {
      const mine = old.call.by === this.me;
      const ticket = await (mine ? this.host.call("cord.call.start", { chat: old.call.chat_id, video: old.call.video, device: this.device }) : this.host.call("cord.call.answer", { id: old.call.id, device: this.device }));
      if (ticket.call.id !== old.call.id) {
        // The old one was over, and this would call them again.
        void this.host.call("cord.call.end", { id: ticket.call.id, why: "ended" }).catch(() => {});
        throw new HostError("cord.call_over", "The call is over");
      }
      if (here()) await this.connect(kit, ticket, !!this.state.own?.camera, here);
    } catch (e) {
      if (here()) await this.over(codeOf(e) === "cord.call_over" ? "The call is over" : "The connection was lost.");
    }
  };
  /** The other one is there. */
  private running() {
    const own = this.state.own;
    if (!own || own.state === "over") return;
    if (this.room?.remoteParticipants.size) this.own({ state: "running", since: own.since ?? own.row?.answered_at ?? Date.now(), notice: undefined });
    else if (own.row?.state === "running") this.own({ state: "connecting" });
  }

  //== Buttons
  async setMicrophone(on: boolean) {
    this.own({ microphone: on });
    await this.room?.localParticipant.setMicrophoneEnabled(on).catch(() => this.own({ microphone: false, notice: "The microphone cannot be used. Allow it in the settings of the browser." }));
  }
  async setCamera(on: boolean) {
    this.own({ camera: on });
    try {
      await this.room?.localParticipant.setCameraEnabled(on);
      if (on) {
        const track = [...(this.room?.localParticipant.videoTrackPublications.values() ?? [])][0]?.track;
        if (track) this.own({ own: (e) => (track.attach(e), () => void track.detach(e)) });
      } else this.own({ own: undefined });
    } catch {
      this.own({ camera: false, own: undefined, notice: "The camera cannot be used. Allow it in the settings of the browser, or close the program that uses it." });
    }
  }
  async choose(kind: DeviceKind, id: string) {
    try {
      await this.room?.switchActiveDevice(kind, id);
      this.own({ chosen: { ...this.state.own?.chosen, [kind]: id } });
    } catch {
      this.own({ notice: "This device cannot be used." });
    }
  }
  playSound() {
    void this.room?.startAudio().catch(() => {});
  }
  private async readDevices(kit: typeof import("livekit-client")) {
    const of = async (kind: DeviceKind) => (await kit.Room.getLocalDevices(kind, false).catch(() => [])).filter((d) => d.deviceId).map((d, i) => ({ id: d.deviceId, label: d.label || `Device ${i + 1}` }));
    const [audioinput, videoinput, audiooutput] = await Promise.all([of("audioinput"), of("videoinput"), of("audiooutput")]);
    const room = this.room;
    if (!room) return;
    this.own({ devices: { audioinput, videoinput, audiooutput }, chosen: { audioinput: room.getActiveDevice("audioinput"), videoinput: room.getActiveDevice("videoinput"), audiooutput: room.getActiveDevice("audiooutput") } });
  }
  /** The page goes away. */
  close() {
    const own = this.state.own;
    if (own && own.state !== "over") void this.end();
  }
}

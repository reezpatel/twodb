import { createLocalAudioTrack, createLocalVideoTrack, Room, RoomEvent, Track, type RemoteTrack } from "livekit-client";

/** Browser-only media adapter; Android delegates capture/rendering to Kotlin. */
export class BrowserCall {
  private room: Room | null = null;
  private element: HTMLDivElement | null = null;
  private detach: (() => void) | null = null;

  constructor(private onState: (state: string) => void) {}
  async connect(url: string, token: string, video: boolean, element: HTMLDivElement) {
    this.element = element;
    const room = new Room({ adaptiveStream: true, dynacast: true });
    this.room = room;
    room
      .on(RoomEvent.Connected, () => this.onState("connected"))
      .on(RoomEvent.Reconnecting, () => this.onState("reconnecting"))
      .on(RoomEvent.Disconnected, () => this.onState("ended"))
      .on(RoomEvent.TrackSubscribed, (track: RemoteTrack) => this.render(track));
    await room.connect(url, token);
    const audio = await createLocalAudioTrack();
    await room.localParticipant.publishTrack(audio);
    if (video) await room.localParticipant.publishTrack(await createLocalVideoTrack());
  }
  private render(track: RemoteTrack) {
    if (!this.element || track.kind !== Track.Kind.Video) return;
    this.element.replaceChildren(track.attach());
    track.attach().style.width = "100%";
  }
  async setMuted(muted: boolean) {
    await this.room?.localParticipant.setMicrophoneEnabled(!muted);
  }
  async setCamera(enabled: boolean) {
    await this.room?.localParticipant.setCameraEnabled(enabled);
  }
  async disconnect() {
    await this.room?.disconnect();
    this.room = null;
    this.element?.replaceChildren();
    this.detach?.();
  }
}

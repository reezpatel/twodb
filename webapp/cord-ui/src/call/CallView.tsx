import { Avatar, CallButton, CallPicture, CallWindow, clock, DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger, RingingCard } from "@twodb/blocks";
import { Maximize, Mic, MicOff, Phone, PhoneOff, Settings2, Video, VideoOff, Volume2 } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { describe, useCord, usePeople, useStore, useTick } from "../parts/context.tsx";
import { placeOfPerson, useAvatar } from "../parts/files.ts";
import type { Calls, OwnCall } from "./call.ts";
import { ring } from "./ring.ts";

const STATUS: Record<OwnCall["state"], string> = { trying: "Calling…", ringing: "Ringing…", connecting: "Connecting…", running: "", back: "Connecting again…", over: "" };
const KINDS = [["audioinput", "Microphone"], ["videoinput", "Camera"], ["audiooutput", "Speaker"]] as const;

/** The call of this window, and the card while somebody calls. */
export function CallView({ calls }: { calls: Calls }) {
  const { own, ringing } = useSyncExternalStore(calls.subscribe, calls.get);
  const waits = own?.state === "ringing";
  const rings = ringing?.id;
  useEffect(() => (rings ? ring("in") : undefined), [rings]);
  useEffect(() => (waits ? ring("out") : undefined), [waits]);
  // Closing the window would end it.
  const on = !!own && own.state !== "over";
  useEffect(() => {
    if (!on) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [on]);
  return (
    <>
      {own ? <Own call={own} calls={calls} /> : null}
      {ringing ? <Ringing calls={calls} chat={ringing.chat_id} by={ringing.by} video={ringing.video} /> : null}
    </>
  );
}

function Ringing({ calls, chat, by, video }: { calls: Calls; chat: string; by: string; video: boolean }) {
  const person = useStore((s) => s.people.get(by));
  const src = useAvatar(placeOfPerson(person));
  const name = person?.name ?? "Somebody";
  return (
    <RingingCard key={chat} title={name} about={video ? "Video call" : "Voice call"} avatar={<Avatar name={name} src={src} size="lg" />}>
      <CallButton label="Decline" tone="end" size="md" onClick={() => calls.decline()}>
        <PhoneOff />
      </CallButton>
      <CallButton label={video ? "Answer without a picture" : "Answer"} tone="answer" size="md" onClick={() => void calls.answer(false)}>
        <Phone />
      </CallButton>
      {video ? (
        <CallButton label="Answer with the camera" tone="answer" size="md" onClick={() => void calls.answer(true)}>
          <Video />
        </CallButton>
      ) : null}
    </RingingCard>
  );
}

function Own({ call, calls }: { call: OwnCall; calls: Calls }) {
  const { me } = useCord();
  const { all } = usePeople();
  const chat = useStore((s) => s.chats.get(call.chat));
  const other = chat && describe(chat, me.user, all).other;
  const src = useAvatar(placeOfPerson(other));
  const [small, setSmall] = useState(false);
  const running = call.state === "running" && !!call.since;
  useTick(1000, running);
  const name = other?.name ?? "Somebody";
  const status = call.state === "over" ? (call.notice ?? "The call is over") : running ? clock(Date.now() - call.since!) : STATUS[call.state];
  const notice = call.state === "over" ? undefined : call.silent ? "Press the speaker to hear them" : call.notice ?? (call.state === "running" && call.quality === "poor" ? "Your connection is bad" : call.state === "running" && !call.theirMicrophone ? `${name.split(" ")[0]} is muted` : undefined);
  const many = KINDS.filter(([k]) => call.devices[k].length > 1);
  return (
    <CallWindow
      label={`Call with ${name}`}
      title={name}
      status={status}
      quality={running ? call.quality : undefined}
      notice={notice}
      avatar={<Avatar name={name} src={src} size={small ? "lg" : "xl"} />}
      picture={call.theirs ? <CallPicture label={`Picture of ${name}`} attach={call.theirs} fit="contain" /> : undefined}
      ownPicture={call.own && call.camera ? <CallPicture label="Your picture" attach={call.own} mirrored /> : undefined}
      small={small}
      onSmall={setSmall}
      controls={
        call.state === "over" ? null : (
          <>
            {call.silent ? (
              <CallButton label="Turn the sound on" tone="off" size={small ? "md" : "lg"} onClick={() => calls.playSound()}>
                <Volume2 />
              </CallButton>
            ) : null}
            <CallButton label={call.microphone ? "Mute yourself" : "Unmute yourself"} tone={call.microphone ? "on" : "off"} size={small ? "md" : "lg"} onClick={() => void calls.setMicrophone(!call.microphone)}>
              {call.microphone ? <Mic /> : <MicOff />}
            </CallButton>
            <CallButton label={call.camera ? "Turn the camera off" : "Turn the camera on"} tone={call.camera ? "on" : "off"} size={small ? "md" : "lg"} onClick={() => void calls.setCamera(!call.camera)}>
              {call.camera ? <Video /> : <VideoOff />}
            </CallButton>
            {many.length && !small ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <CallButton label="Choose the devices">
                    <Settings2 />
                  </CallButton>
                </DropdownMenuTrigger>
                <DropdownMenuContent side="top" collisionPadding={8} layer="top">
                  {many.map(([kind, title]) => (
                    <DropdownMenuRadioGroup key={kind} value={call.chosen[kind]} onValueChange={(id) => void calls.choose(kind, id)}>
                      <DropdownMenuLabel>{title}</DropdownMenuLabel>
                      {call.devices[kind].map((d) => (
                        <DropdownMenuRadioItem key={d.id} value={d.id}>{d.label}</DropdownMenuRadioItem>
                      ))}
                    </DropdownMenuRadioGroup>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
            {small || !document.fullscreenEnabled ? null : (
              <CallButton label="Full screen" onClick={() => void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {})}>
                <Maximize />
              </CallButton>
            )}
            <CallButton label="End the call" tone="end" size={small ? "md" : "lg"} onClick={() => void calls.end()}>
              <PhoneOff />
            </CallButton>
          </>
        )
      }
    />
  );
}

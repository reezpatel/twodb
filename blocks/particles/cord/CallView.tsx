import { Mic, MicOff, Phone, PhoneOff, Settings2, Video, VideoOff, X } from "lucide-react";
import { useEffect, useState } from "react";
import { CallButton, CallWindow, clock, DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger, RingingCard } from "../../src";
import { facePicture, ME, ownPicture } from "./mock";
import { Face, firstName, nameOf } from "./show";
import { useCord } from "./store";

const STATUS: Record<string, string> = { out: "Ringing…", back: "Connecting again…", over: "The call is over" };
const DEVICES = { Microphone: ["Studio microphone", "Built-in microphone"], Camera: ["Desk camera", "Built-in camera"], Speaker: ["Headphones", "Built-in speaker"] };

/** `?call=` says how far the call is, and `&with=` in which chat. No microphone or camera is used. */
export function CallView() {
  const { query } = useCord();
  const call = query.get("call");
  return call ? <Call key={query.get("with")} call={call} /> : null;
}

function Call({ call }: { call: string }) {
  const { query, setQuery, chats } = useCord();
  const chat = chats.find((c) => c.id === (query.get("with") ?? "sofia"));
  const id = chat?.members.find((m) => m !== ME) ?? "sofia";
  const name = nameOf(id);
  const video = query.get("video") === "1";
  const small = query.get("size") === "small";
  const [microphone, setMicrophone] = useState(true);
  const [chosen, setChosen] = useState<Record<string, string>>({ Microphone: "Studio microphone", Camera: "Desk camera", Speaker: "Headphones" });
  const [millis, setMillis] = useState(252_000);
  const running = ["on", "poor", "muted"].includes(call);
  const end = () => setQuery({ call: null, with: null, video: null, size: null });
  useEffect(() => {
    if (!running) return;
    const t = window.setInterval(() => setMillis((n) => n + 1000), 1000);
    return () => window.clearInterval(t);
  }, [running]);

  if (call === "in")
    return (
      <RingingCard title={name} about={video ? "Video call" : "Voice call"} avatar={<Face id={id} size="lg" />}>
        <CallButton label="Decline" tone="end" size="md" onClick={end}><PhoneOff /></CallButton>
        <CallButton label={video ? "Answer without a picture" : "Answer"} tone="answer" size="md" onClick={() => setQuery({ call: "on", video: null })}><Phone /></CallButton>
        {video ? <CallButton label="Answer with the camera" tone="answer" size="md" onClick={() => setQuery({ call: "on" })}><Video /></CallButton> : null}
      </RingingCard>
    );

  const size = small ? "md" : "lg";
  return (
    <CallWindow
      label={`Call with ${name}`}
      title={name}
      status={running ? clock(millis) : (STATUS[call] ?? "")}
      quality={running ? (call === "poor" ? "poor" : "good") : undefined}
      notice={call === "poor" ? "Your connection is bad" : call === "muted" ? `${firstName(id)} is muted` : undefined}
      avatar={<Face id={id} size={small ? "lg" : "xl"} />}
      picture={video && running ? <img src={facePicture} alt={`Picture of ${name}`} className="size-full object-cover" /> : undefined}
      ownPicture={video && call !== "over" ? <img src={ownPicture} alt="Your picture" className="size-full object-cover" /> : undefined}
      small={small}
      onSmall={(on) => setQuery({ size: on ? "small" : null })}
      controls={
        call === "over" ? (
          <CallButton label="Close" size={size} onClick={end}><X /></CallButton>
        ) : (
          <>
            <CallButton label={microphone ? "Mute yourself" : "Unmute yourself"} tone={microphone ? "on" : "off"} size={size} onClick={() => setMicrophone(!microphone)}>{microphone ? <Mic /> : <MicOff />}</CallButton>
            <CallButton label={video ? "Turn the camera off" : "Turn the camera on"} tone={video ? "on" : "off"} size={size} onClick={() => setQuery({ video: video ? null : "1" })}>{video ? <Video /> : <VideoOff />}</CallButton>
            {small ? null : (
              <DropdownMenu>
                <DropdownMenuTrigger asChild><CallButton label="Choose the devices"><Settings2 /></CallButton></DropdownMenuTrigger>
                <DropdownMenuContent side="top" collisionPadding={8} layer="top">
                  {Object.entries(DEVICES).map(([kind, names]) => (
                    <DropdownMenuRadioGroup key={kind} value={chosen[kind]} onValueChange={(v) => setChosen((all) => ({ ...all, [kind]: v }))}>
                      <DropdownMenuLabel>{kind}</DropdownMenuLabel>
                      {names.map((n) => <DropdownMenuRadioItem key={n} value={n}>{n}</DropdownMenuRadioItem>)}
                    </DropdownMenuRadioGroup>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            <CallButton label="End the call" tone="end" size={size} onClick={() => setQuery({ call: "over" })}><PhoneOff /></CallButton>
          </>
        )
      }
    />
  );
}


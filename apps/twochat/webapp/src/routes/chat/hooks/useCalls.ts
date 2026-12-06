import { useCallback, useEffect, useRef, useState } from "react";
import type { Channel } from "../../../lib/chat-client";
import { chatApi } from "../../../lib/chat-client";
import { BrowserCall } from "../../../lib/browser-call";
import type { CallInvite } from "../../../lib/call-contract";
import { answerNativeCall, endNativeCall, nativeAvailable, onNativeCallEvent, setNativeCamera, setNativeMuted, startNativeCall } from "../../../lib/native";

export function useCalls(myUserId: string | null) {
  const [invite, setInvite] = useState<CallInvite | null>(null);
  const [active, setActive] = useState<CallInvite | null>(null);
  const [status, setStatus] = useState<"idle" | "connecting" | "connected" | "reconnecting" | "failed">("idle");
  const [muted, setMuted] = useState(false);
  const [camera, setCamera] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const browserRef = useRef<BrowserCall | null>(null);
  const [pending, setPending] = useState<CallInvite | null>(null);
  const pendingRef = useRef<CallInvite | null>(null);
  const videoRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const off = onNativeCallEvent((event, data) => {
      if (event === "callIncoming" && typeof data.callId === "string") setInvite(data as unknown as CallInvite);
      if (event === "callState" && typeof data.state === "string") {
        setStatus(data.state as typeof status);
        if (data.state === "ended") {
          setActive(null);
          setInvite(null);
        }
      }
    }).catch(() => {});
    return () => {
      void off.then((dispose) => {
        dispose?.();
      });
      void browserRef.current?.disconnect();
    };
  }, []);

  useEffect(() => {
    if (!invite) return;
    const timeout = window.setTimeout(() => setInvite(null), Math.max(0, Date.parse(invite.expiresAt) - Date.now()));
    return () => window.clearTimeout(timeout);
  }, [invite]);

  const start = useCallback(
    async (channel: Channel, video: boolean) => {
      setError(null);
      setCamera(video);
      setMuted(false);
      const outgoing: CallInvite = { callId: "", channelId: channel.id, callerId: myUserId ?? "", callerName: channel.name, video, expiresAt: "" };
      setActive(outgoing);
      setStatus("connecting");
      pendingRef.current = outgoing;
      try {
        if (nativeAvailable()) {
          const session = await startNativeCall(channel, video);
          const current = { ...outgoing, callId: session.callId, expiresAt: session.expiresAt };
          pendingRef.current = current;
          setPending(current);
          setActive(null);
          setStatus("idle");
        } else {
          const invitation = await chatApi.inviteCall(channel.id, video);
          const current = { ...outgoing, callId: invitation.callId, expiresAt: invitation.expiresAt };
          pendingRef.current = current;
          setPending(current);
          setActive(null);
          setStatus("idle");
        }
      } catch (e) {
        setActive(null);
        setStatus("failed");
        setError(e instanceof Error ? e.message : String(e));
      }
    },
    [myUserId],
  );

  const answer = useCallback(async () => {
    if (!invite) return;
    setError(null);
    setStatus("connecting");
    setCamera(invite.video);
    try {
      if (nativeAvailable()) await answerNativeCall(invite);
      else {
        const session = await chatApi.answerCall(invite.channelId, invite.callId, invite.video);
        if (!videoRef.current) throw new Error("Video surface is not ready");
        const call = new BrowserCall((state) => {
          if (["connected", "reconnecting", "ended"].includes(state)) setStatus(state as "connected" | "reconnecting");
        });
        browserRef.current = call;
        await call.connect(session.livekitUrl, session.token, invite.video, videoRef.current);
      }
      setActive(invite);
      setInvite(null);
    } catch (e) {
      setStatus("failed");
      setError(e instanceof Error ? e.message : String(e));
      setInvite(null);
    }
  }, [invite]);

  const end = useCallback(async () => {
    const channelId = active?.channelId ?? invite?.channelId;
    if (channelId) {
      if (nativeAvailable()) await endNativeCall(channelId).catch(() => {});
      else await chatApi.endCall(channelId).catch(() => {});
    }
    await browserRef.current?.disconnect();
    browserRef.current = null;
    setActive(null);
    setInvite(null);
    setStatus("idle");
  }, [active, invite]);

  const toggleMute = useCallback(async () => {
    const next = !muted;
    setMuted(next);
    if (nativeAvailable()) await setNativeMuted(next);
    else await browserRef.current?.setMuted(next);
  }, [muted]);
  const toggleCamera = useCallback(async () => {
    const next = !camera;
    setCamera(next);
    if (nativeAvailable()) await setNativeCamera(next);
    else await browserRef.current?.setCamera(next);
  }, [camera]);

  const onIncoming = useCallback(
    (call: CallInvite) => {
      if (call.callerId !== myUserId) setInvite(call);
    },
    [myUserId],
  );
  const onAccepted = useCallback(
    async (callId: string, channelId: string, video: boolean) => {
      if (!pendingRef.current || pendingRef.current.callId !== callId || active) return;
      pendingRef.current = null;
      setPending(null);
      setStatus("connecting");
      try {
        const session = await chatApi.answerCall(channelId, callId, video);
        setActive({ ...session, callerName: "TwoChat", callerId: myUserId ?? "" });
        const call = new BrowserCall((state) => {
          if (["connected", "reconnecting", "ended"].includes(state)) setStatus(state as "connected" | "reconnecting");
        });
        browserRef.current = call;
        if (videoRef.current) await call.connect(session.livekitUrl, session.token, video, videoRef.current);
        else throw new Error("Video surface is not ready");
      } catch (e) {
        setStatus("failed");
        setError(e instanceof Error ? e.message : String(e));
      }
    },
    [active, myUserId],
  );
  return { invite, active, pending, status, muted, camera, error, videoRef, start, answer, end, toggleMute, toggleCamera, onIncoming, onAccepted, setInvite };
}

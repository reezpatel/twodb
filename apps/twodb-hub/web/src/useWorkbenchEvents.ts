import { useEffect, useRef, useState } from "react";
import { HubClient } from "./client";

export function useWorkbenchEvents(client: HubClient, workbenchId: string | null, apiKey: string | null, onChange: () => void) {
  const [status, setStatus] = useState<"disabled" | "connecting" | "live" | "offline">("disabled");
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    if (!workbenchId || !apiKey) {
      setStatus("disabled");
      return;
    }
    let closed = false;
    let socket: WebSocket | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;
    let cursor = 0;
    const connect = async () => {
      if (closed) return;
      setStatus("connecting");
      try {
        const { ticket } = await client.rpc<{ ticket: string }>("events.ticket.create", { workbenchId });
        if (closed) return;
        const protocol = location.protocol === "https:" ? "wss:" : "ws:";
        socket = new WebSocket(`${protocol}//${location.host}/api/ws/v1?ticket=${encodeURIComponent(ticket)}`);
        socket.onopen = () => {
          attempts = 0;
          setStatus("live");
          socket?.send(JSON.stringify({ type: "subscribe", workbenchId, lastCursor: cursor }));
        };
        socket.onmessage = (event) => {
          try {
            const frame = JSON.parse(String(event.data)) as { type: string; cursor?: number };
            if (frame.type === "event") {
              cursor = Math.max(cursor, frame.cursor ?? 0);
              onChangeRef.current();
            }
          } catch {
            /* Invalid frames are not application events. */
          }
        };
        socket.onclose = () => {
          if (closed) return;
          setStatus("offline");
          attempts++;
          retry = setTimeout(connect, Math.min(30_000, 500 * 2 ** Math.min(attempts, 6)));
        };
        socket.onerror = () => socket?.close();
      } catch {
        if (closed) return;
        setStatus("offline");
        attempts++;
        retry = setTimeout(connect, Math.min(30_000, 500 * 2 ** Math.min(attempts, 6)));
      }
    };
    void connect();
    return () => {
      closed = true;
      if (retry) clearTimeout(retry);
      socket?.close();
    };
  }, [client, workbenchId, apiKey]);

  return status;
}

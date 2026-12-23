import { useEffect, useRef, useState } from "react";
import { RotateCw, TerminalSquare } from "lucide-react";
import { artisanClient, hostWsParams, pluginWsUrl } from "../../lib/decode-client.js";
import { IconButton, XTerminal, XTERMINAL_THEME, type Terminal } from "@twodb/blocks";

/** Terminal input may be non-Latin1 (IME, paste): btoa() alone would throw. */
function utf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** Attaches to the runner's persistent tmux session; Blocks owns xterm's renderer and fitting. */
export function TerminalScreen(props: { sessionId: string }) {
  const [terminal, setTerminal] = useState<Terminal | null>(null);
  const [dead, setDead] = useState(false);
  const [generation, setGeneration] = useState(0);
  const socketRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    if (!terminal) return;
    setDead(false);
    let disposed = false;
    let cleanupWs: (() => void) | undefined;
    terminal.reset();
    terminal.focus();

    const resize = () => {
      if (socketRef.current?.readyState === WebSocket.OPEN && terminal.cols && terminal.rows) {
        socketRef.current.send(JSON.stringify({ type: "termResize", cols: terminal.cols, rows: terminal.rows }));
      }
    };
    const dataSub = terminal.onData((data: string) => {
      if (socketRef.current?.readyState === WebSocket.OPEN) socketRef.current.send(utf8ToBase64(data));
    });

    void artisanClient
      .getSession(props.sessionId)
      .then((session) => {
        if (disposed) return;
        const quoted = `'${session.directory.replace(/'/g, "'\\''")}'`;
        const url = pluginWsUrl("dispatch", `/runners/${encodeURIComponent(session.runner)}/term`, {
          ...hostWsParams(),
          cwd: session.directory,
          command: `tmux new-session -A -s twodb-${session.id.slice(0, 8)} -c ${quoted}`,
          cols: String(terminal.cols || 0),
          rows: String(terminal.rows || 0),
        });
        const sock = new WebSocket(url);
        socketRef.current = sock;
        sock.binaryType = "arraybuffer";
        sock.onopen = resize;
        sock.onmessage = (event) => {
          const raw = typeof event.data === "string" ? event.data : "";
          if (!raw) return;
          if (raw.startsWith("{")) {
            try {
              const message = JSON.parse(raw) as { type?: string; message?: string };
              if (message.type === "error") terminal.write(`\r\n[${message.message}]\r\n`);
            } catch {
              // Ignore non-protocol messages from the runner.
            }
            return;
          }
          terminal.write(Uint8Array.from(atob(raw), (char) => char.charCodeAt(0)));
        };
        sock.onclose = () => {
          if (disposed) return;
          terminal.write("\r\n[disconnected]\r\n");
          setDead(true);
        };
        cleanupWs = () => sock.close();
      })
      .catch((error: Error) => {
        if (disposed) return;
        terminal.write(`\r\n[${error.message}]\r\n`);
        setDead(true);
      });

    return () => {
      disposed = true;
      dataSub.dispose();
      cleanupWs?.();
      socketRef.current = null;
    };
  }, [props.sessionId, terminal, generation]);

  return (
    <div className="relative flex h-full min-h-0 flex-col p-2">
      <XTerminal
        size="fill"
        options={{ theme: XTERMINAL_THEME, cursorBlink: true }}
        onReady={({ terminal: ready }) => setTerminal(ready)}
        onResize={() => {
          if (socketRef.current?.readyState === WebSocket.OPEN && terminal?.cols && terminal.rows) {
            socketRef.current.send(JSON.stringify({ type: "termResize", cols: terminal.cols, rows: terminal.rows }));
          }
        }}
      />
      {dead ? (
        <div className="absolute bottom-4 right-4">
          <IconButton label="Restart terminal" variant="floating" size="lg" onClick={() => setGeneration((current) => current + 1)}>
            <RotateCw />
          </IconButton>
        </div>
      ) : null}
      <span className="sr-only">
        <TerminalSquare /> terminal
      </span>
    </div>
  );
}

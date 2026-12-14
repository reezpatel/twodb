import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
// noVNC ships untyped ES modules and touches `window` on load, so it is imported on demand (never during SSR or Node tests).

const remoteDesktopVariants = cva("relative min-h-0 min-w-0 overflow-hidden rounded-lg border border-outline bg-[#1a1815]", {
  variants: {
    size: {
      md: "h-96",
      lg: "h-[min(70vh,48rem)]",
      fill: "h-full",
    },
  },
  defaultVariants: { size: "lg" },
});

/**
 * A raw channel noVNC can attach to, carried over a text WebSocket whose frames are base64 (the Dispatch `proxy-ws` relay).
 * noVNC checks for these members by name, so they are declared explicitly.
 */
class Base64Channel {
  binaryType = "arraybuffer";
  protocol = "";
  onopen: ((e: Event) => void) | null = null;
  onclose: ((e: CloseEvent) => void) | null = null;
  onerror: ((e: Event) => void) | null = null;
  onmessage: ((e: { data: ArrayBuffer }) => void) | null = null;
  private socket: WebSocket;

  constructor(url: string) {
    this.socket = new WebSocket(url);
    this.socket.onopen = (e) => this.onopen?.(e);
    this.socket.onclose = (e) => this.onclose?.(e);
    this.socket.onerror = (e) => this.onerror?.(e);
    this.socket.onmessage = (e) => {
      const raw = atob(String(e.data));
      const bytes = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
      this.onmessage?.({ data: bytes.buffer });
    };
  }

  get readyState() {
    return this.socket.readyState;
  }

  send(data: ArrayBufferView | ArrayBuffer) {
    const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    this.socket.send(btoa(bin));
  }

  close() {
    this.socket.close();
  }
}

export interface RemoteDesktopProps extends VariantProps<typeof remoteDesktopVariants> {
  /** WebSocket URL of a base64-framed VNC relay. */
  url: string;
  /** VNC password. */
  password?: string;
  /** Connection progress, for a status badge. */
  onStatus?: (status: "connecting" | "connected" | "disconnected") => void;
  className?: string;
}

/** Live view and control of a VNC desktop (noVNC), for taking over a runner-hosted browser. */
function RemoteDesktop({ url, password, size, onStatus, className }: RemoteDesktopProps) {
  const ref = React.useRef<HTMLDivElement>(null);
  const statusRef = React.useRef(onStatus);
  statusRef.current = onStatus;

  React.useEffect(() => {
    const target = ref.current;
    if (!target) return;
    statusRef.current?.("connecting");
    let disposed = false;
    let rfb: { disconnect: () => void } | undefined;
    // @ts-expect-error untyped module
    void import("@novnc/novnc").then(({ default: RFB }) => {
      if (disposed) return;
      const client = new RFB(target, new Base64Channel(url), { credentials: { password: password ?? "" } });
      client.scaleViewport = true;
      client.resizeSession = false;
      client.addEventListener("connect", () => statusRef.current?.("connected"));
      client.addEventListener("disconnect", () => statusRef.current?.("disconnected"));
      rfb = client;
    });
    return () => {
      disposed = true;
      try {
        rfb?.disconnect();
      } catch {
        // already closed
      }
    };
  }, [url, password]);

  return <div ref={ref} data-slot="remote-desktop" className={remoteDesktopVariants({ size, className })} />;
}

export { RemoteDesktop, remoteDesktopVariants };

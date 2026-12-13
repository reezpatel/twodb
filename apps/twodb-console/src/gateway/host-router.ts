import type { IncomingMessage } from "node:http";
import { isIP } from "node:net";

/**
 * One public front door for every host that reaches the console.
 *
 *   <SITE_URL>            the console itself: app, /api, /apps, plugin assets
 *   localhost / IP / bare docker service name → the console (health checks, internal dialing)
 *   any other FQDN        the installed plugin that holds the catch-all claim
 *
 * The claim holder serves these requests anonymously (there is no user), which is why exactly one plugin may hold it.
 */
export type HostRoute = { kind: "console" } | { kind: "public"; host: string };

/** Strip the port, lowercase, drop a trailing dot. Honours `x-forwarded-host` (the TLS proxy keeps Host). */
export function normalizeHostHeader(value: string | string[] | undefined): string | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw) return null;
  const first = raw.split(",")[0]!.trim().toLowerCase();
  if (!first) return null;
  const host = first.startsWith("[") ? first.slice(1, first.indexOf("]")) : first.replace(/:\d+$/, "");
  return host.replace(/\.$/, "") || null;
}

/** Hostname of a configured URL, or null when it is not a usable http(s) origin. */
export function hostOfUrl(value: string | undefined | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.hostname.toLowerCase().replace(/\.$/, "") || null;
  } catch {
    return null;
  }
}

/** localhost, IP addresses and single-label names (docker service names) always reach the console. */
export function isInternalHost(host: string): boolean {
  return host === "localhost" || host.endsWith(".localhost") || isIP(host) !== 0 || !host.includes(".");
}

/**
 * Machine endpoints that must reach the console gateway on ANY host. A runner dials the gateway by whatever address it
 * can reach — a NetBird name like `slayer.lan.nb` is a perfectly valid FQDN and must not be mistaken for a published
 * site. The path is authenticated by the runner key inside Dispatch.
 */
const MACHINE_PATH = /^\/apps\/dispatch\/api\/runner-ws(?:[/?]|$)/;

export function createHostClassifier(siteUrl: string | undefined | null) {
  const consoleHost = hostOfUrl(siteUrl);
  return (request: Pick<IncomingMessage, "headers" | "url">): HostRoute => {
    const host = normalizeHostHeader(request.headers["x-forwarded-host"] ?? request.headers.host);
    if (!host) return { kind: "console" };
    if (consoleHost && host === consoleHost) return { kind: "console" };
    if (isInternalHost(host)) return { kind: "console" };
    if (MACHINE_PATH.test(request.url ?? "")) return { kind: "console" };
    return { kind: "public", host };
  };
}

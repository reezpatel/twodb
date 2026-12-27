import type { Space } from "@twodb/app-kit/lib";
import type { Host } from "./types.ts";

/** The overview spans the workspace. Site and mutation calls already provide one explicit space. */
export function scopedHost(host: Host, spaces: Space[]): Host {
  return { ...host, call: (method, params, space) => host.call(method, params, space ?? spaces.map((item) => item.id)) };
}

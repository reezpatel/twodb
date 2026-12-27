import type { Id } from "@twodb/app-kit";
import type { HubHost } from "../host.ts";
import { useDecode } from "../parts/context.tsx";
import { ago, time } from "../parts/show.tsx";
import { useRead } from "../parts/data.ts";

export { AskDialog, messageOf, newId } from "@twodb/app-kit";

/** The pages that need it are only shown with the hub. */
export function useHubOrNever(): { host: HubHost; names: (t: object) => string | null; nameOf: (user: Id<"User">) => string; whoOf: (t: object) => { by?: string; at?: string } } {
  const { host } = useDecode();
  const people = useRead("start", "kernel.members", {});
  const nameOf = (user: Id<"User">) => people.data?.find((p) => p.user === user)?.name ?? "somebody";
  const names = (t: object) => {
    const { edited_at: at, edited_by: by } = t as { edited_at?: number; edited_by?: Id<"User"> };
    return at && by ? `Changed by ${nameOf(by)}, ${time(at)}` : null;
  };
  const whoOf = (t: object) => {
    const { edited_at: at, edited_by: by } = t as { edited_at?: number; edited_by?: Id<"User"> };
    return at && by ? { by: nameOf(by), at: ago(at) } : {};
  };
  return { host: host.hub!, names, nameOf, whoOf };
}

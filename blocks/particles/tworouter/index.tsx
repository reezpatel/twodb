import type { Particle } from "../particle";
import { open } from "../particle";
import { ConnectionPage } from "./ConnectionPage";
import { ConnectionsPage } from "./ConnectionsPage";
import { connections } from "./mock";
import { Shell } from "./Shell";
import { TryPage } from "./TryPage";
import { UsagePage } from "./UsagePage";

/** The path says all of it: page, state of the data, and the dialog that is open. */
export interface ScreenProps {
  state: string | null;
  dialog: string | null;
  /** `null` closes it. More is for the dialog, such as its provider. */
  onDialog: (dialog: string | null) => void;
  query: URLSearchParams;
}

function View({ path }: { path: string }) {
  const [page = "", search = ""] = path.split("?");
  const query = new URLSearchParams(search);
  const state = query.get("state");
  const onDialog = (dialog: string | null) => open(`${page}${dialog || state ? "?" : ""}${new URLSearchParams({ ...(state && { state }), ...(dialog && { dialog }) })}`);
  const props: ScreenProps = { state, dialog: query.get("dialog"), onDialog, query };
  const connection = page.match(/^\/tworouter\/connections\/(.+)$/)?.[1];
  const active = page === "/tworouter/usage" || page === "/tworouter/try" ? page : "/tworouter";
  // Each state starts anew; a dialog leaves the page behind it as it is.
  const key = `${page} ${state}`;
  return (
    <Shell active={active} below={connection && (connections.find((c) => c.id === connection)?.name ?? "Not found")} width={active === "/tworouter" ? "wide" : "narrow"}>
      {connection ? <ConnectionPage key={key} id={connection} {...props} /> : active === "/tworouter/usage" ? <UsagePage key={key} {...props} /> : active === "/tworouter/try" ? <TryPage key={key} {...props} /> : <ConnectionsPage key={key} {...props} />}
    </Shell>
  );
}

const group = (group: string, screens: [path: string, label: string][]) => screens.map(([path, label]) => ({ path: `/tworouter${path}`, label, group }));
export const twoRouter: Particle = {
  id: "tworouter",
  name: "TwoRouter",
  View,
  screens: [
    ...group("Connections", [
      ["", "All connections"],
      ["?state=empty", "No connections yet"],
      ["?state=loading", "Loading"],
      ["?state=error", "Could not be loaded"],
    ]),
    ...group("Add a connection", [
      ["?dialog=add", "Choose a provider"],
      ["?dialog=add&provider=openai", "With an API key"],
      ["?dialog=add&provider=openai-compatible", "Own server"],
      ["?dialog=add&provider=openai&refused=1", "Refused by the server"],
      ["?dialog=add&provider=claude-code", "With a subscription"],
      ["?dialog=add&provider=claude-code&step=paste", "Subscription: paste the address"],
    ]),
    ...group("One connection", [
      ["/connections/claude", "Subscription that works"],
      ["/connections/codex", "Has to sign in again"],
      ["/connections/kilo", "API key, many models"],
      ["/connections/openai", "Does not work"],
      ["/connections/ollama", "Not tested, no models"],
      ["/connections/gone", "Does not exist"],
      ["/connections/openai?dialog=edit", "Edit"],
      ["/connections/codex?dialog=sign-in", "Sign in again"],
      ["/connections/kilo?dialog=delete", "Delete"],
    ]),
    ...group("Usage", [
      ["/usage", "Usage"],
      ["/usage?state=empty", "Nothing used"],
      ["/usage?state=loading", "Loading usage"],
    ]),
    ...group("Use it", [
      ["/try", "Chat and address"],
      ["/try?dialog=model", "Choose a model"],
      ["/try?state=chat", "Conversation"],
      ["/try?state=thinking", "Model is thinking"],
      ["/try?state=error", "Request failed"],
      ["/try?state=empty", "No models yet"],
    ]),
  ],
};

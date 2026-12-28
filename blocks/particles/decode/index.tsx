import { useState } from "react";
import { EmptyState, Page, useLargeViewport } from "../../src";
import { open, type Particle } from "../particle";
import { ArchivePage } from "./ArchivePage";
import { sessions, workers } from "./mock";
import { NewPage } from "./NewPage";
import { SessionActions, SessionPage } from "./SessionPage";
import { SettingsOverview, settingsPages } from "./settings";
import { Shell } from "./Shell";

/** What stands after the `?` of a path. */
type Query = Record<"state" | "dialog" | "panel" | "item", string | null>;
/** The path says all of it: page, state of the data, the open tool, and the dialog. */
export interface ScreenProps extends Query {
  /** Changes some of it. `null` closes or forgets it, and the panel "none" hides the tools until they are opened again. */
  go: (change: Partial<Query>) => void;
}

function View({ path }: { path: string }) {
  const [page = "", search = ""] = path.split("?");
  const query = new URLSearchParams(search);
  const now: Query = { state: query.get("state"), dialog: query.get("dialog"), panel: query.get("panel"), item: query.get("item") };
  const large = useLargeViewport();
  const [hidden, setHidden] = useState(false);
  const props: ScreenProps = {
    ...now,
    // The tools are there from the start, but not on a small screen: they would cover the chat.
    panel: now.panel ?? (large && !hidden ? "info" : null),
    go: (change) => {
      if (change.panel === "none") setHidden(true);
      else if (change.panel) setHidden(false);
      const next = Object.entries({ ...now, ...change, ...(change.panel === "none" ? { panel: null } : {}) }).filter((e): e is [string, string] => !!e[1]);
      open(page + (next.length ? `?${new URLSearchParams(next)}` : ""));
    },
  };
  const [, , place, id] = page.split("/");
  // Each state starts anew; a dialog or a tool leaves the page behind it as it is.
  const key = `${page} ${now.state}`;
  if (place === "s") {
    const s = sessions.find((s) => s.id === id);
    const above = sessions.find((x) => x.id === s?.parent);
    return (
      <Shell active={`/decode/s/${above?.id ?? id}`} way={[...(above ? [{ label: above.title, href: `#/decode/s/${above.id}` }] : s ? [{ label: s.folder }] : []), { label: s?.title ?? "Not found" }]} actions={s ? <SessionActions of={s} {...props} /> : null}>
        <SessionPage key={key} id={id!} {...props} />
      </Shell>
    );
  }
  if (place === "archive")
    return (
      <Shell active="/decode/archive" way={[{ label: "Archive" }]}>
        <ArchivePage key={key} {...props} />
      </Shell>
    );
  if (place === "settings") {
    const it = settingsPages.find((p) => p.id === id);
    const worker = id === "workers" ? workers.find((w) => w.id === now.item) : undefined;
    const settings = { label: "Settings", href: "#/decode/settings" };
    return (
      <Shell active="/decode/settings" way={!id ? [{ label: "Settings" }] : worker ? [settings, { label: "Workers", href: "#/decode/settings/workers" }, { label: worker.name }] : [settings, { label: it?.name ?? "Not found" }]}>
        <Page as="div" width={["you", "folders", "instructions", "memory"].includes(id ?? "") ? "narrow" : "wide"}>{it ? <it.View key={key} {...props} /> : id ? <EmptyState title="There is no such page" /> : <SettingsOverview />}</Page>
      </Shell>
    );
  }
  return (
    <Shell active="/decode" way={[{ label: "New session" }]} empty={now.state === "no-worker" || now.state === "first"}>
      <NewPage key={`${key} ${now.item}`} {...props} />
    </Shell>
  );
}

const group = (group: string, base: string, screens: [path: string, label: string][]) => screens.map(([path, label]) => ({ path: `/decode${base}${path}`, label, group }));
export const decode: Particle = {
  id: "decode",
  name: "Decode",
  View,
  screens: [
    ...group("New session", "", [
      ["", "Start, and what needs you"],
      ["?state=first", "First session"],
      ["?state=no-worker", "No machine yet"],
      ["?state=not-ready", "Agent is not signed in"],
      ["?state=no-commands", "Worker without commands"],
      ["?state=loading", "Loading"],
      ["?dialog=folder", "Browse the folders of a worker"],
      ["?dialog=model", "Choose a model"],
    ]),
    ...group("Session", "/s", [
      ["/sign-in", "Working"],
      ["/invoices", "Needs input"],
      ["/invoices?state=second", "Needs input: second question"],
      ["/invoices?state=long", "Needs input: a long question"],
      ["/board", "Retrying"],
      ["/dependencies", "Done"],
      ["/search", "Failed"],
      ["/backups", "Sleeping"],
      ["/review", "Sub-agent"],
      ["/new", "Nothing written yet"],
      ["/dependencies?state=commands", "Commands after /"],
      ["/dependencies?state=files", "Files after @"],
      ["/dependencies?state=attached", "With files"],
      ["/sign-in?state=offline", "Connection lost"],
      ["/cleanup", "Worker not reachable"],
      ["/sign-in?state=loading", "Loading"],
      ["/gone", "Does not exist"],
      ["/dependencies?dialog=model", "Choose a model"],
      ["/dependencies?dialog=rename", "Rename"],
      ["/dependencies?dialog=delete", "Delete"],
    ]),
    ...group("Tools of a session", "/s", [
      ["/sign-in?panel=info", "Info: plan, pull requests, quota"],
      ["/sign-in?panel=info&dialog=pull", "Add a pull request"],
      ["/release?panel=info", "Info: nothing yet"],
      ["/summary?panel=info", "Info without commands"],
      ["/backups?panel=info", "Quota could not be checked"],
      ["/icons?panel=info", "Provider without a quota"],
      ["/invoices?panel=info", "Agent that does not tell its quota"],
      ["/sign-in?panel=changes", "Changes"],
      ["/sign-in?panel=changes&item=crates%2Ftwodb-client%2Fsrc%2Fclient.rs", "Changes of a file"],
      ["/sign-in?panel=changes&dialog=commit", "Commit"],
      ["/release?panel=changes", "Nothing changed"],
      ["/summary?panel=changes", "Changes without commands"],
      ["/sign-in?panel=runs", "Terminals and jobs"],
      ["/sign-in?panel=runs&item=shell", "Terminal"],
      ["/sign-in?panel=runs&item=build", "Failed job"],
      ["/sign-in?panel=runs&state=idle", "Nothing runs"],
      ["/sign-in?panel=editor", "Editor"],
      ["/sign-in?panel=editor&state=installing", "Editor is installed"],
      ["/sign-in?panel=pokes", "Pokes"],
      ["/sign-in?panel=pokes&dialog=poke", "New poke"],
      ["/sign-in?panel=checkpoints", "Checkpoints"],
      ["/sign-in?panel=checkpoints&dialog=restore&item=c1", "Go back"],
      ["/sign-in?panel=notes", "Notes"],
      ["/sign-in?panel=inspector", "Inspector"],
      ["/sign-in?panel=inspector&item=r3", "One request"],
    ]),
    ...group("Archive", "/archive", [["", "Archive"], ["?state=empty", "Nothing archived"]]),
    ...group("Settings", "/settings", [
      ["", "Settings"],
      ["/you", "You"],
      ["/workers", "Workers"],
      ["/workers?item=divine", "One worker"],
      ["/workers?item=atomata", "Worker not reachable"],
      ["/workers?dialog=add", "Add a machine"],
      ["/folders", "Folders"],
      ["/instructions", "Instructions"],
      ["/prompts", "Prompts"],
      ["/prompts?dialog=edit&item=review", "Edit a prompt"],
      ["/skills", "Skills"],
      ["/skills?dialog=edit&item=write-migration", "Edit a skill"],
      ["/skills?state=empty", "No skills yet"],
      ["/servers", "MCP servers"],
      ["/servers?dialog=new", "New MCP server"],
      ["/servers?dialog=secrets&item=postgres", "Secrets"],
      ["/agents", "Sub-agents"],
      ["/agents?dialog=new", "New sub-agent"],
      ["/memory", "Memory"],
      ["/memory?dialog=edit&item=m1", "Edit an entry"],
      ["/skills?dialog=delete&item=deploy", "Delete"],
    ]),
  ],
};

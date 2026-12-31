import { open, type Particle } from "../particle";
import { Toasts, useToast } from "../parts/toasts";
import { GlanceGalleryPage, SurfaceDetailPane, SurfaceHeaderActions } from "./GlancePages";
import { root } from "./mock";
import { NiriDetailPane, NiriHeaderActions, NirisDirectoryPage } from "./NiriPages";
import { NoraHeaderActions, NoraPage } from "./NoraPage";
import { SETTINGS_PAGES, SettingsOverviewPage, SettingsSubPage } from "./SettingsPages";
import { Shell } from "./Shell";
import { MembrainContext, useMembrainData, type MembrainStore } from "./store";
import { ThinkingPane } from "./ThinkingPane";
import type { Beside } from "./types";

function parseBeside(raw: string | null): Beside | undefined {
  if (!raw) return undefined;
  const dot = raw.indexOf(".");
  if (dot <= 0) return undefined;
  const kind = raw.slice(0, dot);
  const id = raw.slice(dot + 1);
  if ((kind === "thinking" || kind === "niri" || kind === "surface") && id) {
    return { kind, id };
  }
  return undefined;
}

function View({ path }: { path: string }) {
  return (
    <Toasts>
      <Screen path={path} />
    </Toasts>
  );
}

function Screen({ path }: { path: string }) {
  const [page = root, search = ""] = path.split("?");
  const query = new URLSearchParams(search);
  const toast = useToast();
  const data = useMembrainData(toast);

  const setQuery: MembrainStore["setQuery"] = (values) => {
    const [now, text = ""] = window.location.hash.slice(1).split("?");
    const q = new URLSearchParams(text);
    for (const [k, v] of Object.entries(values)) {
      if (v === null) q.delete(k);
      else q.set(k, v);
    }
    open(`${now || page}${q.size ? `?${q}` : ""}`);
  };

  const beside = parseBeside(query.get("show"));
  const openBeside = (b?: Beside) => setQuery({ show: b ? `${b.kind}.${b.id}` : null });
  const state = query.get("state");

  const store: MembrainStore = {
    ...data,
    page,
    query,
    state,
    dialog: query.get("dialog"),
    offline: state === "offline",
    beside,
    go: open,
    setQuery,
    openBeside,
    toast,
  };

  const [, , place = "", id] = page.split("/");

  // Side drawer content when opened beside Nora.
  const aside =
    place === "" && beside
      ? beside.kind === "thinking"
        ? <ThinkingPane key={beside.id} turnId={beside.id} onClose={() => openBeside(undefined)} />
        : beside.kind === "niri"
          ? <NiriDetailPane key={beside.id} id={beside.id} inSide onClose={() => openBeside(undefined)} />
          : <SurfaceDetailPane key={beside.id} id={beside.id} inSide onClose={() => openBeside(undefined)} />
      : undefined;

  const asideTitle =
    beside?.kind === "thinking"
      ? "Thinking"
      : beside?.kind === "niri"
        ? "Niri"
        : beside?.kind === "surface"
          ? "Glance surface"
          : "Inspector";

  let active = root;
  let way = [{ label: "Membrain", href: `#${root}` }, { label: "Nora" }];
  let actions = <NoraHeaderActions />;
  let contentScroll: "auto" | "hidden" = "hidden";
  let hideMobileBar = false;
  let content = <NoraPage key={`${page}:${state}`} />;

  if (place === "niris") {
    if (id) {
      const niri = data.niris.find((n) => n.id === id);
      active = `${root}/niris/${id}`;
      way = [
        { label: "Membrain", href: `#${root}` },
        { label: "Niris", href: `#${root}/niris` },
        { label: niri?.name ?? "Not found" },
      ];
      actions = niri ? <NiriHeaderActions niri={niri} /> : <></>;
      contentScroll = "hidden";
      hideMobileBar = true;
      content = <NiriDetailPane key={`${id}:${state}`} id={id} />;
    } else {
      active = `${root}/niris`;
      way = [{ label: "Membrain", href: `#${root}` }, { label: "Niris" }];
      actions = <></>;
      contentScroll = "auto";
      content = <NirisDirectoryPage key={`${page}:${query.get("filter")}:${state}`} />;
    }
  } else if (place === "glance") {
    if (id) {
      const surface = data.surfaces.find((s) => s.id === id);
      active = `${root}/glance/${id}`;
      way = [
        { label: "Membrain", href: `#${root}` },
        { label: "Glance", href: `#${root}/glance` },
        { label: surface?.title ?? "Not found" },
      ];
      actions = surface ? <SurfaceHeaderActions surface={surface} /> : <></>;
      contentScroll = "auto";
      hideMobileBar = true;
      content = <SurfaceDetailPane key={`${id}:${state}`} id={id} />;
    } else {
      active = `${root}/glance`;
      way = [{ label: "Membrain", href: `#${root}` }, { label: "Glance" }];
      actions = <></>;
      contentScroll = "auto";
      content = <GlanceGalleryPage key={`${page}:${query.get("filter")}:${state}`} />;
    }
  } else if (place === "settings") {
    active = `${root}/settings`;
    const sub = SETTINGS_PAGES.find((p) => p.id === id);
    way = id
      ? [
          { label: "Membrain", href: `#${root}` },
          { label: "Settings", href: `#${root}/settings` },
          { label: sub?.name ?? "Not found" },
        ]
      : [{ label: "Membrain", href: `#${root}` }, { label: "Settings" }];
    actions = <></>;
    contentScroll = "auto";
    hideMobileBar = !!id;
    content = id ? <SettingsSubPage key={`${id}:${state}:${query.get("dialog")}`} id={id} /> : <SettingsOverviewPage />;
  }

  return (
    <MembrainContext value={store}>
      <Shell
        active={active}
        way={way}
        actions={actions}
        aside={aside}
        asideTitle={asideTitle}
        contentScroll={contentScroll}
        hideMobileBar={hideMobileBar}
      >
        {content}
      </Shell>
    </MembrainContext>
  );
}

const group = (name: string, screens: [path: string, label: string][]) =>
  screens.map(([path, label]) => ({ path: `${root}${path}`, label, group: name }));

export const membrain: Particle = {
  id: "membrain",
  name: "Membrain",
  View,
  screens: [
    ...group("Nora", [
      ["", "Conversation"],
      ["?state=working", "Working"],
      ["?state=question-simple", "Question: quick choices"],
      ["?state=question-multi", "Question: multi-step form"],
      ["?state=unread", "New messages divider"],
      ["?state=waiting", "Message waiting while working"],
      ["?state=stopped", "Stopped with waiting message"],
      ["?state=failed", "Failed & refused messages"],
      ["?compose=quote", "Replying with a quote"],
      ["?compose=prompts", "Saved /prompts menu"],
      ["?compose=mentions", "Mention @people, Niris & Glance"],
      ["?compose=files", "Image uploads & upload error"],
      ["?compose=edit&state=waiting", "Editing a waiting message"],
      ["?view=checkout", "Image lightbox viewer"],
      ["?state=no-model", "No model chosen yet"],
      ["?state=offline", "Offline banner"],
      ["?state=loading", "Loading"],
      ["?state=empty", "First run / empty"],
    ]),
    ...group("Beside Nora", [
      ["?show=thinking.t-m5", "Thinking: behind a message"],
      ["?state=working&show=thinking.now", "Thinking: live now"],
      ["?show=niri.release-triage", "Niri beside Nora"],
      ["?show=surface.sprint-triage", "Glance surface beside Nora"],
    ]),
    ...group("Niris", [
      ["/niris", "All Niris"],
      ["/niris?filter=waiting", "Needs input filter"],
      ["/niris?filter=archived", "Archived Niris"],
      ["/niris/release-triage", "Waiting Niri (asks question)"],
      ["/niris/docs-audit", "Working Niri with queue"],
      ["/niris/vendor-renewal", "Done Niri"],
      ["/niris/nightly-backup-check", "Failed Niri"],
      ["/niris/q1-churn-notes", "Stopped Niri"],
      ["/niris/release-triage?dialog=details", "Niri details dialog"],
      ["/niris?state=empty", "No Niris yet"],
      ["/niris?state=loading", "Loading Niris"],
      ["/niris/gone", "Niri not found"],
    ]),
    ...group("Glance", [
      ["/glance", "All surfaces gallery"],
      ["/glance?filter=pinned", "Pinned surfaces"],
      ["/glance?filter=archived", "Archived surfaces"],
      ["/glance/sprint-triage", "Sprint triage (tabs & checklist)"],
      ["/glance/daily-brief", "Today at a glance"],
      ["/glance/vendor-spend", "Vendor renewals (chart & table)"],
      ["/glance/sprint-triage?state=working", "Agent updating surface"],
      ["/glance/sprint-triage?state=failed", "Surface action failed"],
      ["/glance/sprint-triage?state=stale", "Stale surface notice"],
      ["/glance?state=empty", "No surfaces yet"],
      ["/glance?state=loading", "Loading surfaces"],
      ["/glance/gone", "Surface not found"],
    ]),
    ...group("Settings", [
      ["/settings", "Settings overview"],
      ["/settings/nora", "Nora & Model"],
      ["/settings/nora?dialog=model", "Model picker"],
      ["/settings/nora?state=no-models", "No models available"],
      ["/settings/nora?state=push-refused", "Notifications blocked"],
      ["/settings/machine", "Command machine"],
      ["/settings/machine?state=shared-warning", "Shared machine warning"],
      ["/settings/machine?state=empty", "No machines connected"],
      ["/settings/prompts", "Saved prompts"],
      ["/settings/prompts?dialog=edit&item=pr-triage", "Edit prompt"],
      ["/settings/skills", "Skills"],
      ["/settings/skills?dialog=edit&item=sk-release", "Edit skill"],
      ["/settings/servers", "MCP servers"],
      ["/settings/servers?dialog=secrets&item=srv-linear", "MCP server secret"],
      ["/settings/templates", "Niri templates"],
      ["/settings/templates?dialog=edit&item=tpl-triage", "Edit Niri template"],
      ["/settings/tools", "Plugin tools"],
      ["/settings/usage", "Usage & plugin calls"],
      ["/settings/usage?state=empty", "No usage yet"],
    ]),
  ],
};

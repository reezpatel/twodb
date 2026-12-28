import { EmptyState, Grid, ItemCard, Page, PageHeader, Tile } from "@twodb/blocks";
import { Bot, Brain, FileText, FolderCog, Laptop, MessageCircle, MessageSquareText, Plug, Settings as Sign, SlidersHorizontal, WandSparkles } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import { useParams } from "react-router";
import type { Overview } from "../api/decode.ts";
import { Own } from "../own.tsx";
import { useDecode, useGo } from "../parts/context.tsx";
import { ago, many } from "../parts/show.tsx";
import { FoldersPage } from "./Folders.tsx";
import { InstructionsPage } from "./Instructions.tsx";
import { McpServersPage, wanted } from "./McpServers.tsx";
import { MemoryPage } from "./Memory.tsx";
import { PromptsPage } from "./Prompts.tsx";
import { SkillsPage } from "./Skills.tsx";
import { SubagentsPage } from "./Subagents.tsx";
import { WorkersPage } from "./Workers.tsx";
import { YouPage } from "./You.tsx";

/** A page of the settings. */
export interface SettingsPage {
  name: string;
  about: string;
  icon: ReactNode;
  page: () => ReactNode;
  /** With cards beside each other. */
  wide?: boolean;
  /** Below it on its card. */
  sum?: string;
}
/** What only this user has for the assistant in Membrain. Its settings have the same. */
function NoraPage() {
  const { spaces } = useDecode();
  return (
    <>
      <PageHeader title="Nora" description="Skills and MCP servers of your assistant in Membrain and of her Niris. This page is only yours." />
      <Own agent="membrain" name="Nora" spaces={spaces} area="shared" show="skills" />
      <Own agent="membrain" name="Nora" spaces={spaces} area="shared" show="servers" />
    </>
  );
}
const PAGES: Record<string, Omit<SettingsPage, "sum"> & { sum: (all: Overview) => string }> = {
  you: { name: "You", about: "Away mode and notifications", icon: <SlidersHorizontal />, page: YouPage, sum: (o) => (o.preference.away ? "Away" : "Only for you") },
  workers: { name: "Workers", about: "Machines on which agents work", icon: <Laptop />, page: WorkersPage, wide: true, sum: (o) => many(o.workers.length, "machine") },
  folders: { name: "Folders", about: "Their names and spaces", icon: <FolderCog />, page: FoldersPage, sum: (o) => many(o.folders.length, "folder") },
  instructions: { name: "Instructions", about: "What every agent is told", icon: <FileText />, page: InstructionsPage, sum: (o) => (o.instruction?.edited_at ? `Changed ${ago(o.instruction.edited_at)}` : "Nothing was written yet") },
  prompts: { name: "Prompts", about: "Messages to use again, as /name", icon: <MessageSquareText />, page: PromptsPage, wide: true, sum: (o) => many(o.prompts.length, "prompt") },
  skills: { name: "Skills", about: "Loaded by agents when they need them", icon: <WandSparkles />, page: SkillsPage, wide: true, sum: (o) => many(o.skills.length, "skill") },
  servers: {
    name: "MCP servers",
    about: "Tools from other programs",
    icon: <Plug />,
    page: McpServersPage,
    wide: true,
    sum: ({ mcp_servers: all }) => {
      const missing = all.filter((s) => s.enabled && wanted(s).some((n) => !s.secrets.includes(n))).length;
      return many(all.length, "server") + (missing ? `, ${missing} without a secret` : "");
    },
  },
  agents: { name: "Sub-agents", about: "Agents that another one can start", icon: <Bot />, page: SubagentsPage, wide: true, sum: (o) => many(o.subagents.length, "sub-agent") },
  nora: { name: "Nora", about: "Your assistant in Membrain", icon: <MessageCircle />, page: NoraPage, sum: () => "Only for you" },
  memory: { name: "Memory", about: "What agents remember", icon: <Brain />, page: MemoryPage, sum: () => "For all agents, folders and sessions" },
};

/** All pages by their id. `more`: those of the program around the screens. */
export function usePages(more?: Record<string, SettingsPage>): Record<string, SettingsPage> {
  const { shared } = useDecode();
  return useMemo(() => {
    // Without the hub, nothing is shared.
    const { workers } = PAGES;
    const own = shared ? Object.entries(PAGES).map(([id, p]) => [id, { ...p, sum: p.sum(shared) }] as const) : [["workers", { ...workers!, sum: undefined }] as const];
    return { ...more, ...Object.fromEntries(own) };
  }, [more, shared]);
}
export function Settings({ pages }: { pages: Record<string, SettingsPage> }) {
  const { page } = useParams();
  const { shared, base } = useDecode();
  const go = useGo();
  const it = page ? pages[page] : undefined;
  if (it) return <Page as="div" width={it.wide ? "wide" : "narrow"}><it.page /></Page>;
  if (page) return <EmptyState size="fill" icon={<Sign />} title="There is no such page" />;
  return (
    <Page as="div" width="wide">
      <PageHeader title="Settings" description={shared ? "All but “You” and “Nora” is shared by the members of the workspace and used on all of their machines." : undefined} />
      <Grid columns="cards" gap="lg">
        {Object.entries(pages).map(([id, p]) => (
          <ItemCard key={id} media={<Tile name={p.name} icon={p.icon} />} title={p.name} href={`${base}/settings/${id}`} onOpen={() => go(`/settings/${id}`)} description={p.about} footer={p.sum} />
        ))}
      </Grid>
    </Page>
  );
}

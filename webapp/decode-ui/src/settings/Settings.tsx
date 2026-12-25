import { EmptyState, OpenRow, OpenRows, Page, PageHeader, Stack } from "@twodb/blocks";
import { Bot, Brain, FileText, FolderCog, Laptop, MessageSquareText, Plug, Settings as Sign, SlidersHorizontal, WandSparkles } from "lucide-react";
import type { ReactNode } from "react";
import { useNavigate, useParams } from "react-router";
import { useDecode } from "../parts/context.tsx";
import { FoldersPage } from "./Folders.tsx";
import { InstructionsPage } from "./Instructions.tsx";
import { McpServersPage } from "./McpServers.tsx";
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
}
const PAGES: Record<string, SettingsPage> = {
  you: { name: "You", about: "Away mode, notifications", icon: <SlidersHorizontal />, page: YouPage },
  workers: { name: "Workers", about: "Machines on which agents work", icon: <Laptop />, page: WorkersPage },
  folders: { name: "Folders", about: "Their names and spaces", icon: <FolderCog />, page: FoldersPage },
  instructions: { name: "Instructions", about: "What every agent is told", icon: <FileText />, page: InstructionsPage },
  prompts: { name: "Prompts", about: "Messages to use again, written as /name", icon: <MessageSquareText />, page: PromptsPage },
  skills: { name: "Skills", about: "Instructions that agents load when they need them", icon: <WandSparkles />, page: SkillsPage },
  servers: { name: "MCP servers", about: "Tools from other programs", icon: <Plug />, page: McpServersPage },
  agents: { name: "Sub-agents", about: "Agents that another one can start", icon: <Bot />, page: SubagentsPage },
  memory: { name: "Memory", about: "What agents remember", icon: <Brain />, page: MemoryPage },
};

/** `more`: pages of the program around the screens, by their id. */
export function Settings({ more = {} }: { more?: Record<string, SettingsPage> }) {
  const { page } = useParams();
  const { shared } = useDecode();
  const navigate = useNavigate();
  // Without the hub, nothing is shared.
  const pages = { ...more, ...(shared ? PAGES : { workers: PAGES.workers! }) };
  const it = page ? pages[page] : undefined;
  if (it) return <Page as="div" width="narrow"><it.page /></Page>;
  if (page) return <EmptyState size="fill" icon={<Sign />} title="There is no such page" />;
  return (
    <Page as="div" width="narrow">
      <PageHeader title="Settings" description={shared ? "Instructions, prompts, skills, servers, sub-agents and memory are shared by all members of the workspace and used on all of their machines." : undefined} />
      <Stack>
        <OpenRows label="Settings">
          {Object.entries(pages).map(([id, p]) => (
            <OpenRow key={id} title={p.name} description={p.about} media={p.icon} onOpen={() => void navigate(`/settings/${id}`)} />
          ))}
        </OpenRows>
      </Stack>
    </Page>
  );
}

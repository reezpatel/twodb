import type { Meta, StoryObj } from "@storybook/react-vite";
import { Activity, AlertTriangle, CheckCircle2, KeyRound, Play, Plus, Server } from "lucide-react";
import { Button } from "../design-elements/atoms/button/button";
import { Grid, Stack } from "../ui/layout/layout";
import { CapacityNote, DispatchPanel, HeroCard, QuickActions, RecentList, RunnerHealth, SummaryCard, type RecentItem, type RunnerHealthItem } from "./overview";

const meta = { title: "Blocks/Dispatch/Overview", parameters: { layout: "padded" } } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

const JOBS: RecentItem[] = [
  { id: "1", title: "npm run build", subtitle: "2 min ago", statusLabel: "running", statusTone: "info", runner: "build-box", duration: "1m 12s" },
  { id: "2", title: "make test", subtitle: "1 h ago", statusLabel: "failed", statusTone: "danger", runner: "ci-1", duration: "4m 03s" },
  { id: "3", title: "pnpm install --frozen-lockfile", subtitle: "Yesterday", statusLabel: "completed", statusTone: "success", runner: "muse", duration: "38s" },
  { id: "4", title: "sleep 3600", subtitle: "3 days ago", statusLabel: "terminated", statusTone: "neutral", runner: "muse", duration: "12m" },
];

const RUNNERS: RunnerHealthItem[] = [
  { id: "muse", name: "muse", status: "online", lastSeen: "Just now" },
  { id: "build-box", name: "build-box", status: "online", lastSeen: "2 min ago" },
  { id: "ci-1", name: "ci-1", status: "offline", lastSeen: "Yesterday" },
];

const noop = () => {};

export const Overview: Story = {
  render: () => (
    <Stack gap="lg" className="max-w-5xl">
      <HeroCard
        title="Your infrastructure, ready to dispatch."
        description="Run commands on connected machines and follow job output."
        actions={
          <>
            <Button size="sm"><Play /> Run a job</Button>
            <Button size="sm" variant="secondary"><Plus /> Add runner</Button>
          </>
        }
      />
      <Grid columns={4} gap="md" className="grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
        <SummaryCard icon={<Server />} label="Runners online" value={2} detail="3 registered" tone="success" trend={[1, 2, 2, 3, 2, 2, 2]} onClick={noop} />
        <SummaryCard icon={<Activity />} label="Active jobs" value={1} detail="12 in recent history" tone="info" trend={[0, 1, 3, 2, 1, 2, 1]} onClick={noop} />
        <SummaryCard icon={<AlertTriangle />} label="Failed (24h)" value={1} detail="of 9 jobs" tone="danger" trend={[0, 0, 1, 0, 2, 1, 1]} onClick={noop} />
        <SummaryCard icon={<CheckCircle2 />} label="Success rate" value="89%" detail="last 24 hours" tone="success" trend={[70, 80, 75, 90, 85, 92, 89]} onClick={noop} />
      </Grid>
      <Grid columns="split" align="start" className="md:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <DispatchPanel title="Recent jobs" description="Latest activity across your runners." action={<Button size="sm" variant="ghost">View all</Button>}>
          <RecentList items={JOBS} onOpen={noop} emptyTitle="No jobs yet" emptyText="Start one." />
        </DispatchPanel>
        <Stack gap="lg">
          <DispatchPanel title="Runners" description="Live status of your machines." action={<Button size="sm" variant="ghost">Manage</Button>}>
            <RunnerHealth runners={RUNNERS} onOpen={noop} />
            <CapacityNote ok>2 runners ready to accept work</CapacityNote>
          </DispatchPanel>
          <DispatchPanel title="Quick actions">
            <QuickActions
              actions={[
                { id: "a", icon: <Plus />, title: "Connect a machine", description: "Create a once-only runner key", onClick: noop },
                { id: "b", icon: <KeyRound />, title: "Enroll a fleet", description: "Reusable bootstrap key", onClick: noop },
              ]}
            />
          </DispatchPanel>
        </Stack>
      </Grid>
      <DispatchPanel title="Empty state">
        <RecentList
          items={[]}
          onOpen={noop}
          emptyTitle="No jobs yet"
          emptyText="Start a command on an online runner."
          emptyAction={<Button size="sm" variant="secondary">Create your first job</Button>}
        />
      </DispatchPanel>
    </Stack>
  ),
};

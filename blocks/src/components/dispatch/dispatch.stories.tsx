import type { Meta, StoryObj } from "@storybook/react-vite";
import { KeyRound, Play, Plus, Server, Activity } from "lucide-react";
import { Button } from "../design-elements/atoms/button/button";
import { Grid, Stack } from "../ui/layout/layout";
import { CommandBlock } from "./command-block";
import { CapacityNote, HeroCard, DispatchPanel, QuickActions, RecentList, SummaryCard } from "./overview";
import { ExecOutput, TerminalLog } from "./terminal-log";

const meta = { title: "Blocks/Business/Dispatch", parameters: { layout: "padded" } } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

export const Overview: Story = {
  render: () => (
    <Stack gap="xl" className="max-w-5xl">
      <HeroCard
        eyebrow="Workspace execution"
        title="Your infrastructure, ready to dispatch."
        description="Run commands on connected machines and follow job output."
        actions={
          <>
            <Button size="sm">
              <Play /> Run a job
            </Button>
            <Button size="sm" variant="secondary">
              <Plus /> Add runner
            </Button>
          </>
        }
      />
      <Grid columns={2}>
        <SummaryCard icon={<Server />} label="Runners online" value={3} detail="4 registered" tone="success" onClick={() => {}} />
        <SummaryCard icon={<Activity />} label="Active jobs" value={1} detail="12 in recent history" tone="info" onClick={() => {}} />
      </Grid>
      <Grid columns="split" align="start">
        <DispatchPanel title="Recent jobs" description="Latest activity across your runners.">
          <RecentList
            onOpen={() => {}}
            emptyTitle="No jobs yet"
            emptyText="Start one."
            items={[
              { id: "1", title: "npm run build", subtitle: "build-box · 2 min ago", statusLabel: "running", statusTone: "info" },
              { id: "2", title: "make test", subtitle: "ci-1 · 1 h ago", statusLabel: "failed", statusTone: "danger" },
            ]}
          />
        </DispatchPanel>
        <DispatchPanel title="Quick actions">
          <QuickActions
            actions={[
              { id: "a", icon: <Plus />, title: "Connect a machine", description: "Create a once-only runner key", onClick: () => {} },
              { id: "b", icon: <KeyRound />, title: "Enroll a fleet", description: "Reusable bootstrap key", onClick: () => {} },
            ]}
          />
          <CapacityNote ok>3 runners ready to accept work</CapacityNote>
        </DispatchPanel>
      </Grid>
      <DispatchPanel title="Empty">
        <RecentList
          items={[]}
          onOpen={() => {}}
          emptyTitle="No jobs yet"
          emptyText="Start a command on an online runner."
          emptyAction={
            <Button size="sm" variant="secondary">
              Create your first job
            </Button>
          }
        />
      </DispatchPanel>
    </Stack>
  ),
};

export const Terminal: Story = {
  render: () => (
    <Stack gap="lg" className="max-w-3xl">
      <CommandBlock command="two-runner --gateway https://example.com --key sk_live_123 --name build-box" />
      <TerminalLog
        running
        lines={[
          { seq: 1, stream: "stdout", line: "> build started" },
          { seq: 2, stream: "stderr", line: "warning: deprecated API" },
          { seq: 3, stream: "stdout", line: "done" },
        ]}
      />
      <TerminalLog lines={[]} />
      <ExecOutput exitCode={1} durationMs={42} stdout="hello" stderr="boom" />
    </Stack>
  ),
};

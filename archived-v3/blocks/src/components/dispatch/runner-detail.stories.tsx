import type { Meta, StoryObj } from "@storybook/react-vite";
import { Text } from "../ui/text/text";
import { ExecOutput } from "./terminal-log";
import { RunnerDetail, type RunnerDetailData, type RunnerJobRow } from "./runner-detail";

const MUSE: RunnerDetailData = {
  name: "muse",
  status: "online",
  hostname: "muse.lan.nb",
  platform: "linux/amd64",
  agent: "0.4.2",
  pid: 18342,
  lastSeen: "Just now",
  registered: "Sep 2, 2026",
  system: {
    hostname: "muse.lan.nb",
    os: "linux",
    platform: "nixos",
    version: "26.05",
    reportedAt: "Sep 2, 2026, 10:42 AM",
    network: { receiveBytesPerSecond: 18.4 * 1024 ** 2, transmitBytesPerSecond: 3.6 * 1024 ** 2 },
    cpu: { cores: 16, model: "AMD Ryzen 9 7950X", usedPercent: 24.5 },
    memory: { totalBytes: 64 * 1024 ** 3, usedBytes: 20 * 1024 ** 3, usedPercent: 31.3 },
    disks: [
      { name: "/dev/nvme0n1p2", mountpoint: "/", totalBytes: 2 * 1024 ** 4, usedBytes: 1.2 * 1024 ** 4, usedPercent: 60 },
      { name: "/dev/sda1", mountpoint: "/mnt/archive", totalBytes: 8 * 1024 ** 4, usedBytes: 3.2 * 1024 ** 4, usedPercent: 40 },
    ],
  },
};
const OFFLINE: RunnerDetailData = {
  ...MUSE,
  name: "ci-1",
  status: "offline",
  hostname: "ci-1.lan.nb",
  platform: "linux/arm64",
  agent: "0.3.9",
  pid: undefined,
  lastSeen: "Yesterday",
};
const FRESH: RunnerDetailData = { name: "fresh", status: "offline", lastSeen: "Never connected" };

const JOBS: RunnerJobRow[] = [
  { id: "j1", command: "npm run build", status: "running", started: "2 min ago", exitCode: null },
  { id: "j2", command: "make test", status: "failed", started: "1 h ago", exitCode: 2 },
  { id: "j3", command: "pnpm install --frozen-lockfile", status: "completed", started: "Yesterday", exitCode: 0 },
  { id: "j4", command: "sleep 3600", status: "terminated", started: "3 days ago", exitCode: 143 },
];

const noop = () => {};

const meta = {
  title: "Blocks/Dispatch/Runner Detail",
  component: RunnerDetail,
  parameters: { layout: "padded" },
  args: { runner: MUSE, name: "muse", jobs: JOBS, busy: false, error: null, onExec: noop, onRemove: noop, onOpenJob: noop },
  argTypes: {
    runner: { control: "object", description: "Set to null for the not-found state." },
    jobs: { control: "object" },
    name: { control: "text" },
    error: { control: "text" },
    busy: { control: "boolean" },
    children: { control: false },
    onExec: { control: false },
    onRemove: { control: false },
    onOpenJob: { control: false },
  },
} satisfies Meta<typeof RunnerDetail>;

export default meta;
type Story = StoryObj<typeof meta>;

function Case({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="grid gap-3">
      <Text variant="label">{title}</Text>
      <div className="rounded-md border border-outline bg-paper p-4">{children}</div>
    </section>
  );
}

/** One story: the playground follows the controls; the cases below show every state of the page. */
export const RunnerDetailPage: Story = {
  name: "Runner Detail",
  render: (args) => (
    <div className="grid max-w-4xl gap-10 bg-paper p-4 text-ink">
      <Case title="Playground (driven by controls)">
        <RunnerDetail {...args} />
      </Case>
      <Case title="Online · /runners/muse">
        <RunnerDetail runner={MUSE} name="muse" jobs={JOBS} onExec={noop} onRemove={noop} onOpenJob={noop} />
      </Case>
      <Case title="Offline">
        <RunnerDetail runner={OFFLINE} name="ci-1" jobs={JOBS.slice(1, 3)} onExec={noop} onRemove={noop} />
      </Case>
      <Case title="Never connected · no jobs">
        <RunnerDetail runner={FRESH} name="fresh" jobs={[]} onExec={noop} onRemove={noop} />
      </Case>
      <Case title="With exec output">
        <RunnerDetail runner={MUSE} name="muse" jobs={JOBS.slice(0, 2)} onExec={noop} onRemove={noop}>
          <ExecOutput exitCode={0} durationMs={184} stdout={"Linux muse 6.8.0 #1 SMP x86_64 GNU/Linux"} stderr="" />
        </RunnerDetail>
      </Case>
      <Case title="With error">
        <RunnerDetail
          runner={MUSE}
          name="muse"
          jobs={JOBS.slice(0, 2)}
          error="Couldn't refresh this runner. Showing the last known state."
          onExec={noop}
          onRemove={noop}
        />
      </Case>
      <Case title="Not found">
        <RunnerDetail runner={null} name="ghost" />
      </Case>
    </div>
  ),
};

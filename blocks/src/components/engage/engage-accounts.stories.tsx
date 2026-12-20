import * as React from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { ACCOUNTS, MEMBERS } from "./engage-mock";
import { AccountCard } from "./accounts/account-card";
import { AccountList } from "./accounts/account-list";
import { ConnectForm, type ConnectValue } from "./accounts/connect-form";
import { ConnectPicker } from "./accounts/connect-picker";
import { SharePanel } from "./accounts/share-panel";
import { SyncHealth } from "./accounts/sync-health";
import { OnboardingSteps } from "./settings/onboarding-steps";
import { SettingsList } from "./settings/settings-list";
import { SignInCard } from "./settings/sign-in-card";
import { Bell, Cloud, Lock, Moon, Smartphone } from "lucide-react";
import { DeviceFrame } from "./device-frame";
import type { ShareRole } from "./engage-types";

const meta = { title: "Engage/Accounts & Settings", parameters: { layout: "padded" } } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;
const box = "mx-auto max-w-md overflow-hidden rounded-[10px] border border-outline bg-paper";
const empty: ConnectValue = { label: "", address: "", password: "", imapHost: "", imapPort: "993", smtpHost: "", smtpPort: "587", security: "tls" };

export const AccountsList: Story = { render: () => <div className={box}><AccountList accounts={ACCOUNTS} /></div> };
export const AccountsNone: Story = { render: () => <div className={box}><AccountList accounts={[]} /></div> };
export const AccountRows: Story = { render: () => <div className="mx-auto grid max-w-md gap-3">{ACCOUNTS.map((a) => <AccountCard key={a.id} account={a} />)}</div> };
export const ConnectChoose: Story = { render: () => <div className={box}><ConnectPicker /></div> };
export const ConnectGmail: Story = { render: () => <div className={box}><ConnectForm provider="gmail" value={empty} onChange={() => {}} /></div> };
function Form({ provider, status, error, init }: { provider: "imap" | "proton"; status: "idle" | "testing" | "ok" | "error"; error?: string; init?: Partial<ConnectValue> }) {
  const [v, setV] = React.useState<ConnectValue>({ ...empty, ...init });
  return <div className={box}><ConnectForm provider={provider} value={v} onChange={setV} status={status} error={error} /></div>;
}
export const ConnectImap: Story = { render: () => <Form provider="imap" status="idle" /> };
export const ConnectImapTesting: Story = { render: () => <Form provider="imap" status="testing" init={{ label: "Support", address: "support@twodb.io", password: "secret", imapHost: "imap.twodb.io", smtpHost: "smtp.twodb.io" }} /> };
export const ConnectImapError: Story = { render: () => <Form provider="imap" status="error" error="IMAP login failed: invalid credentials." init={{ label: "Support", address: "support@twodb.io", password: "wrong", imapHost: "imap.twodb.io", smtpHost: "smtp.twodb.io" }} /> };
export const ConnectProton: Story = { render: () => <Form provider="proton" status="idle" init={{ imapHost: "127.0.0.1", imapPort: "1143", smtpHost: "127.0.0.1", smtpPort: "1025", security: "starttls" }} /> };
export const ConnectSuccess: Story = { render: () => <Form provider="proton" status="ok" init={{ label: "Proton", address: "asha@proton.me", password: "••••••" }} /> };
export const SyncHealthOk: Story = { render: () => <div className={`${box} p-4`}><SyncHealth account={ACCOUNTS[0]!} stats={{ mail: 12840, events: 214, contacts: 380, pending: 0 }} /></div> };
export const SyncHealthError: Story = { render: () => <div className={`${box} p-4`}><SyncHealth account={ACCOUNTS[2]!} stats={{ mail: 2210, events: 0, contacts: 0, pending: 2 }} /></div> };
export const Sharing: Story = {
  render: () => {
    const [members, setMembers] = React.useState(MEMBERS.slice(1));
    const [inviteId, setInviteId] = React.useState("");
    const [role, setRole] = React.useState<Exclude<ShareRole, "owner">>("read");
    return <div className={`${box} p-4`}><SharePanel owner={MEMBERS[0]!} members={members} candidates={[{ id: "u9", name: "Dev Patel", email: "dev@twodb.io" }]} inviteId={inviteId} inviteRole={role} onInviteChange={(i, r) => { setInviteId(i); setRole(r); }} onRoleChange={(id, r) => setMembers(members.map((m) => (m.id === id ? { ...m, role: r } : m)))} onRemove={(id) => setMembers(members.filter((m) => m.id !== id))} /></div>;
  },
};
export const SharingReadOnlyMember: Story = { render: () => <div className={`${box} p-4`}><SharePanel canManage={false} owner={MEMBERS[0]!} members={MEMBERS.slice(1)} candidates={[]} inviteId="" inviteRole="read" onInviteChange={() => {}} /></div> };
export const SignIn: Story = { render: () => <DeviceFrame device="phone"><SignInCard /></DeviceFrame> };
export const SignInRedirecting: Story = { render: () => <DeviceFrame device="phone"><SignInCard state="redirecting" workbench="acme-prod" /></DeviceFrame> };
export const SignInError: Story = { render: () => <DeviceFrame device="phone"><SignInCard state="error" error="The hub rejected the sign-in (no workbench access)." /></DeviceFrame> };
export const Onboarding: Story = { render: () => <div className={box}><OnboardingSteps steps={[
  { id: "1", title: "Signed in to your workbench", description: "acme-prod", status: "done" },
  { id: "2", title: "Connect your first account", description: "Gmail, Proton or IMAP. Mail starts syncing right away.", status: "current", action: "Connect account" },
  { id: "3", title: "Allow SMS access", description: "Lets this phone send your text messages to Engage.", status: "todo" },
  { id: "4", title: "Choose notifications", description: "New mail and event reminders.", status: "todo" },
]} /></div> };
export const Settings: Story = {
  render: () => {
    const [on, setOn] = React.useState<Record<string, boolean>>({ notify: true, sms: true, dark: false, wifi: false });
    return <div className={box}><SettingsList onToggle={(id, v) => setOn({ ...on, [id]: v })} groups={[
      { id: "g1", title: "Sync", rows: [
        { id: "accounts", label: "Accounts", description: "4 connected", kind: "link", icon: <Cloud /> },
        { id: "wifi", label: "Sync on Wi-Fi only", kind: "toggle", checked: on.wifi, icon: <Cloud /> },
        { id: "workbench", label: "Workbench", kind: "value", value: "acme-prod", icon: <Lock /> },
      ] },
      { id: "g2", title: "Phone", rows: [
        { id: "sms", label: "Collect SMS", description: "Sends messages from this phone to Engage", kind: "toggle", checked: on.sms, icon: <Smartphone /> },
        { id: "notify", label: "Notifications", kind: "toggle", checked: on.notify, icon: <Bell /> },
        { id: "dark", label: "Dark mode", kind: "toggle", checked: on.dark, icon: <Moon /> },
      ] },
    ]} /></div>;
  },
};

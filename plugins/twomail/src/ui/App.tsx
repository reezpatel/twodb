import {
  AppShell,
  Button,
  Field,
  MailAccountForm,
  MailComposeForm,
  MailLayout,
  MailMessageList,
  MailMessageView,
  MailSettingsForm,
  Select,
  Sidebar,
} from "@twodb/blocks";
import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";
import { Inbox, Send, Settings, UserPlus } from "lucide-react";
import { useMail } from "./hooks/useMail";

export function App({ host }: { host: ConsolePluginContext }) {
  const m = useMail(host);
  const title = m.showSettings ? "Settings" : m.folder === "inbox" ? "Inbox" : "Sent";
  return (
    <AppShell height="viewport">
      <MailLayout
        sidebar={
          <Sidebar
            title="TwoMail"
            toolbar={
              <Field label="Account">
                <Select
                  aria-label="Account"
                  disabled={m.busy}
                  value={m.accountId}
                  onValueChange={m.selectAccount}
                  placeholder="Select an account"
                  options={m.accounts.map((account) => ({ value: account.id, label: account.name }))}
                />
              </Field>
            }
            items={[
              { id: "inbox", label: "Inbox", icon: <Inbox />, active: m.folder === "inbox", onSelect: () => m.setFolder("inbox") },
              { id: "sent", label: "Sent / delivery status", icon: <Send />, active: m.folder === "sent", onSelect: () => m.setFolder("sent") },
            ]}
            activeId={m.folder}
            footerItems={[
              { id: "connect", label: "Connect account", icon: <UserPlus />, disabled: m.busy, onSelect: () => m.setShowSetup(true) },
              { id: "settings", label: "Settings", icon: <Settings />, disabled: m.busy, onSelect: m.openSettings },
            ]}
          />
        }
        title={title}
        actions={
          <>
            <Button variant="secondary" disabled={!m.accountId || m.busy} onClick={m.sync}>
              Sync inbox
            </Button>
            <Button disabled={!m.accountId || m.busy} onClick={m.newMessage}>
              Compose
            </Button>
          </>
        }
        error={m.error}
        notice={m.notice}
      >
        {m.showSettings ? (
          <MailSettingsForm value={m.settings} onChange={m.setSettings} busy={m.busy} onSubmit={m.saveSettings} onClose={m.closeSettings} />
        ) : m.showSetup ? (
          <MailAccountForm value={m.setup} onChange={m.setSetup} spaces={m.spaces} busy={m.busy} onSubmit={m.connect} onClose={() => m.setShowSetup(false)} />
        ) : m.compose ? (
          <MailComposeForm
            value={m.compose}
            onChange={m.setCompose}
            busy={m.busy}
            onSend={m.send}
            onClose={() => m.setCompose(null)}
            from={m.accounts.find((a) => a.id === m.accountId)?.address ?? ""}
          />
        ) : (
          <div className="grid gap-6 md:grid-cols-[minmax(220px,1fr)_minmax(280px,1.5fr)]">
            <MailMessageList
              messages={m.messages}
              selectedId={m.selected?.id}
              onSelect={(id) => m.setSelected(m.messages.find((x) => x.id === id) ?? null)}
              loading={m.loading}
              emptyText="No messages. Connect an account and sync its inbox."
              footer="Latest 100 stored messages shown. Sync imports the latest 100 inbox messages under 2 MB each."
            />
            {m.selected && (
              <MailMessageView
                subject={m.selected.subject}
                sender={m.selected.sender}
                recipient={m.selected.recipient}
                status={m.selected.status}
                text={m.selected.text}
              />
            )}
          </div>
        )}
      </MailLayout>
    </AppShell>
  );
}

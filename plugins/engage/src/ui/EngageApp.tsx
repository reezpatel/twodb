import { useState } from "react";
import { AppShell, Button, CalendarLayout, EmptyState, Field, Input, MailLayout } from "@twodb/blocks";
import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";
import { useEngage } from "./hooks/useEngage";
import { EngageSidebar } from "./components/EngageSidebar";
import { MailWorkspace } from "./components/MailWorkspace";
import { CalendarWorkspace } from "./components/CalendarWorkspace";
import { ContactsWorkspace } from "./components/ContactsWorkspace";
import { MessagesWorkspace } from "./components/MessagesWorkspace";
import { EngageSettings } from "./components/EngageSettings";
import { GoogleOAuthCallback } from "./components/GoogleOAuthCallback";

export function EngageApp({ host }: { host: ConsolePluginContext }) {
  const e = useEngage(host);
  const callback = host.routePath?.replace(/\/+$/, "") === "/oauth/callback";
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const [newFolder, setNewFolder] = useState("");
  const sidebar = (
    <EngageSidebar
      spaces={e.spaces}
      spaceId={e.spaceId}
      onSpace={e.selectSpace}
      accounts={e.accounts}
      accountId={e.accountId}
      onAccount={e.setAccountId}
      tab={e.tab}
      onTab={e.selectTab}
      folders={e.folders}
      folderId={e.folderId}
      onFolder={e.setFolderId}
      smsView={e.smsView}
      onSmsView={e.setSmsView}
      settings={e.settings}
      onSettings={() => e.setSettings(true)}
      loading={e.loading}
    />
  );
  const title = callback ? "Google sign-in" : e.settings ? "Settings" : e.tab === "messages" ? "Messages" : (e.account?.name ?? "Engage");
  const empty = (
    <EmptyState
      title={e.tab === "calendar" ? "No Gmail account selected" : "No account selected"}
      description="Open Settings to connect a TwoDB/IMAP or Gmail account."
      action={<Button onClick={() => e.setSettings(true)}>Open Settings</Button>}
    />
  );
  const content = callback ? (
    <GoogleOAuthCallback host={host} client={e.client} />
  ) : e.settings ? (
    <EngageSettings client={e.client} spaceId={e.spaceId} accounts={e.accounts} busy={e.busy} onChanged={e.refresh} />
  ) : e.tab === "messages" ? (
    <MessagesWorkspace client={e.client} view={e.smsView} onNotice={e.setNotice} revision={e.revision} />
  ) : !e.account ? (
    empty
  ) : e.tab === "mail" ? (
    <MailWorkspace
      client={e.client}
      account={e.account}
      folder={e.folder}
      folders={e.folders}
      busy={e.busy}
      onSync={e.syncMail}
      onMove={e.moveMessage}
      revision={e.revision}
    />
  ) : e.tab === "calendar" ? (
    <CalendarWorkspace
      client={e.client}
      account={e.account}
      month={month}
      busy={e.busy}
      revision={e.revision}
      onSync={async (from, to) => {
        try {
          await e.client.syncCalendar(e.account!.id, from, to);
          e.setNotice("Calendar synced from Google.");
          e.refresh();
        } catch (cause) {
          e.setError((cause as Error).message);
        }
      }}
    />
  ) : (
    <ContactsWorkspace client={e.client} account={e.account} busy={e.busy} onSave={e.saveContact} onDelete={e.deleteContact} revision={e.revision} />
  );
  const folderActions =
    !e.settings && !callback && e.tab === "mail" && e.account ? (
      <div className="flex items-end gap-2">
        <Field label="New local folder">
          <Input value={newFolder} onChange={(event) => setNewFolder(event.target.value)} />
        </Field>
        <Button
          variant="secondary"
          disabled={e.busy || !newFolder.trim()}
          onClick={() => {
            e.createFolder(newFolder.trim());
            setNewFolder("");
          }}
        >
          Create
        </Button>
        {e.folder?.kind === "custom" ? (
          <Button variant="danger" disabled={e.busy} onClick={e.deleteFolder}>
            Delete local folder
          </Button>
        ) : null}
      </div>
    ) : undefined;
  return (
    <AppShell height="viewport">
      {e.tab === "calendar" && !e.settings && !callback ? (
        <CalendarLayout sidebar={sidebar} title={title} subtitle="Read-only Google Calendar" month={month} onMonthChange={setMonth} error={e.error}>
          {content}
        </CalendarLayout>
      ) : (
        <MailLayout sidebar={sidebar} title={title} actions={folderActions} error={e.error} notice={e.notice}>
          {content}
        </MailLayout>
      )}
    </AppShell>
  );
}

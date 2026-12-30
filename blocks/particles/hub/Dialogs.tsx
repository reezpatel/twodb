import { useState, type ReactNode } from "react";
import { Alert, CopyField, Field, FormDialog, Input, Select, Stack, Text } from "../../src";
import { useToast } from "../parts/toasts";
import { account, adminWorkspace, date, failedJobsOf, keysOf, lostOf, meOf, membersOf, people, spacesOf, time, type AdminWorkspace, type Space } from "./mock";

/** Asks for one text. */
function TextDialog({ title, label, submit, start = "", hint, onClose, after }: { title: string; label: string; submit: string; start?: string; hint?: string; onClose: () => void; after: string }) {
  const [text, setText] = useState(start);
  const toast = useToast();
  return (
    <FormDialog
      open
      onOpenChange={onClose}
      title={title}
      submitLabel={submit}
      submitDisabled={!text.trim()}
      onSubmit={() => {
        toast(after);
        onClose();
      }}
    >
      <Field label={label} hint={hint}>
        <Input value={text} onChange={(e) => setText(e.target.value)} maxLength={60} autoFocus />
      </Field>
    </FormDialog>
  );
}

/** Asks before something that is hard to undo. With `type`, that text has to be typed in. */
function AskDialog({ title, submit, danger = true, type, done, onClose, children }: { title: string; submit: string; danger?: boolean; type?: string; done: string; onClose: () => void; children: ReactNode }) {
  const [text, setText] = useState("");
  const toast = useToast();
  return (
    <FormDialog
      open
      onOpenChange={onClose}
      title={title}
      submitLabel={submit}
      submitVariant={danger ? "danger" : "primary"}
      submitDisabled={type !== undefined && text.trim() !== type}
      onSubmit={() => {
        toast(done);
        onClose();
      }}
    >
      <Text as="div" variant="muted">
        {children}
      </Text>
      {type !== undefined ? (
        <Field label={`Type “${type}” to confirm`}>
          <Input value={text} onChange={(e) => setText(e.target.value)} autoFocus />
        </Field>
      ) : null}
    </FormDialog>
  );
}

/** Makes a link for somebody, with or without an account. */
function Invite({ workspace, onClose }: { workspace: string; onClose: () => void }) {
  const [days, setDays] = useState("7");
  const [made, setMade] = useState<string>();
  return (
    <FormDialog
      open
      onOpenChange={onClose}
      title={`Invite to “${meOf[workspace]?.workspace_name}”`}
      submitLabel="Create link"
      cancelLabel={made ? "Close" : "Cancel"}
      hideSubmit={!!made}
      onSubmit={() => setMade(`https://twodb.io/i/${workspace.slice(2)}-${days}d-k4Jm2QsP9x`)}
    >
      {made ? (
        <>
          <Text variant="muted">Send this link to one person. It works once, until {date(Date.now() + Number(days) * 86_400_000)}, and is not shown again.</Text>
          <CopyField label="Invite link" value={made} />
        </>
      ) : (
        <Field label="Works for" hint="Whoever opens it becomes a member, and can create an account.">
          <Select value={days} onValueChange={setDays} options={[["1", "1 day"], ["7", "7 days"], ["30", "30 days"]].map(([value, label]) => ({ value: value!, label }))} />
        </Field>
      )}
    </FormDialog>
  );
}

/** For the owner: adds somebody who has an account, right away. */
function AddPerson({ workspace, onClose }: { workspace: string; onClose: () => void }) {
  const toast = useToast();
  const [who, setWho] = useState("");
  const inIt = new Set((membersOf[workspace] ?? []).map((m) => m.user));
  const free = Object.entries(people).filter(([id, p]) => !p.disabled && !inIt.has(id));
  return (
    <FormDialog
      open
      onOpenChange={onClose}
      title={`Add to “${meOf[workspace]?.workspace_name}”`}
      submitLabel="Add"
      submitDisabled={!who}
      onSubmit={() => {
        toast(`${people[who]?.name ?? "They"} were added.`);
        onClose();
      }}
    >
      <Field label="Person" hint="Everybody with an account on this server. Somebody new needs an invite link.">
        <Select value={who} onValueChange={setWho} placeholder="Choose somebody" searchable options={free.map(([id, p]) => ({ value: id, label: p.email ? `${p.name} (${p.email})` : p.name }))} />
      </Field>
    </FormDialog>
  );
}

function NewKey({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState("");
  const [days, setDays] = useState("");
  const [made, setMade] = useState<string>();
  return (
    <FormDialog
      open
      onOpenChange={onClose}
      title="New API key"
      submitLabel="Create"
      cancelLabel={made ? "Close" : "Cancel"}
      hideSubmit={!!made}
      submitDisabled={!name.trim()}
      onSubmit={() => setMade(`twodb_sk_${meOf["w-personal"]!.workspace.slice(2)}_7kQ2mP9xJ4vL8nR1tY6`)}
    >
      {made ? (
        <>
          <Text variant="muted">Copy it now. It is not shown again.</Text>
          <CopyField label="API key" value={made} />
        </>
      ) : (
        <>
          <Field label="Name" hint="Where you use it, e.g. “Backup script”">
            <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoFocus />
          </Field>
          <Field label="Ends after">
            <Select value={days} onValueChange={setDays} options={[["", "Never"], ["30", "30 days"], ["90", "90 days"], ["365", "1 year"]].map(([value, label]) => ({ value: value!, label }))} />
          </Field>
        </>
      )}
    </FormDialog>
  );
}

function RecoveryCodes({ onClose }: { onClose: () => void }) {
  const [made, setMade] = useState(false);
  const codes = ["KQ7M-P2XN-9RTV", "HL3D-W8YC-A4ZE", "MN6B-Q1FS-J7UK", "PX9R-T4GV-E2LD", "ZC5H-N8WA-M3BO"];
  return (
    <FormDialog
      open
      onOpenChange={onClose}
      title="Recovery codes"
      submitLabel="Make new codes"
      cancelLabel={made ? "Close" : "Cancel"}
      hideSubmit={made}
      onSubmit={() => setMade(true)}
    >
      {made ? (
        <>
          <Text variant="muted">Keep these somewhere safe, but not on this device. Each works once. They are not shown again.</Text>
          <CopyField label="Recovery codes" value={codes.join("\n")} />
        </>
      ) : (
        <Text variant="muted">They let you in when you have lost your passkeys. Your current codes stop working.</Text>
      )}
    </FormDialog>
  );
}

/** For apps that cannot open a browser: they show a code. */
function Pair({ onClose }: { onClose: () => void }) {
  const [code, setCode] = useState("");
  return (
    <FormDialog open onOpenChange={onClose} title="Enter a code" submitLabel="Continue" submitDisabled={code.trim().length < 6} onSubmit={onClose}>
      <Field label="Code" hint="Six letters, shown by the app on its other device.">
        <Input value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" font="mono" autoFocus />
      </Field>
    </FormDialog>
  );
}

function RunCommand({ onClose }: { onClose: () => void }) {
  const [command, setCommand] = useState("");
  const [folder, setFolder] = useState("");
  const [machine, setMachine] = useState("m-divine");
  const toast = useToast();
  return (
    <FormDialog open onOpenChange={onClose} title="Run a command" submitLabel="Run" submitDisabled={!command.trim()} onSubmit={() => { toast("The job was started."); onClose(); }}>
      <Field label="Machine">
        <Select value={machine} onValueChange={setMachine} options={[{ value: "m-divine", label: "divine" }, { value: "m-slayer", label: "slayer" }, { value: "m-ace", label: "ace.local (offline)" }]} />
      </Field>
      <Field label="Command">
        <Input value={command} onChange={(e) => setCommand(e.target.value)} autoCapitalize="none" autoCorrect="off" spellCheck={false} font="mono" />
      </Field>
      <Field label="Folder" hint="Empty: the home folder">
        <Input value={folder} onChange={(e) => setFolder(e.target.value)} autoCapitalize="none" autoCorrect="off" spellCheck={false} />
      </Field>
    </FormDialog>
  );
}

/** Every dialog of the hub, opened by `?dialog=`. Which page it is over decides what it changes. */
export function Dialogs({ dialog, me, about, close }: { dialog?: string; me?: string; about?: string; close: () => void }) {
  if (!dialog) return null;
  const workspace = (about && meOf[about] ? about : undefined) ?? me ?? "w-personal";
  const admin = adminWorkspace(about ?? "w-mira")!;
  const person = about ? people[about] : undefined;
  const name = meOf[workspace]?.workspace_name ?? "workspace";
  const spaces = spacesOf[workspace] ?? [];
  const space: Space | undefined = spaces.find((s) => s.id === "s-archive") ?? spaces[0];
  const key = keysOf[workspace]?.[0];
  switch (dialog) {
    // Workspaces
    case "new-space":
      return <TextDialog title="New workspace" label="Name" submit="Create" onClose={close} after="The workspace was created." />;
    case "rename-workspace":
      return <TextDialog title="Rename workspace" label="Name" submit="Save" start={name} onClose={close} after="The workspace was renamed." />;
    case "delete-workspace":
      return (
        <AskDialog title={`Delete “${name}”?`} submit="Delete workspace" type={name} onClose={close} done="The workspace is deleted.">
          With everything in it, for all members. This cannot be undone.
        </AskDialog>
      );
    case "new-space":
      return <TextDialog title="New space" label="Name" submit="Create" onClose={close} after="The space was created." />;
    case "rename-space":
      return <TextDialog title="Rename space" label="Name" submit="Save" start={space?.name ?? ""} onClose={close} after="The space was renamed." />;
    case "delete-space":
      return (
        <AskDialog title={`Delete “${space?.name ?? "space"}”?`} submit="Delete" onClose={close} done="The space is being deleted.">
          {space && lostOf[space.id]?.length ? (
            <>
              This cannot be undone. Entries that are in no other space are deleted: {lostOf[space.id]!.map((l) => `${l.rows} × ${l.plugin} ${l.table}`).join(", ")}.
            </>
          ) : (
            "Nothing is lost: no entry is only in this space."
          )}
        </AskDialog>
      );
    // Members
    case "invite":
      return <Invite workspace={workspace} onClose={close} />;
    case "add":
      return <AddPerson workspace={workspace} onClose={close} />;
    case "remove-member":
      return (
        <AskDialog title="Remove Mira Sen?" submit="Remove" onClose={close} done="Mira Sen was removed.">
          Access ends right away, and apps delete their copy of this workspace. What was added stays.
        </AskDialog>
      );
    case "leave":
      return (
        <AskDialog title={`Leave “${name}”?`} submit="Leave" onClose={close} done="You left the workspace.">
          Access ends right away, and apps delete their copy of this workspace. What you added stays.
        </AskDialog>
      );
    case "make-owner":
      return (
        <AskDialog title="Make Mira Sen the owner?" submit="Make owner" danger={false} onClose={close} done="Mira Sen is now the owner.">
          A workspace has one owner. You stay a member, and only Mira Sen can change this back.
        </AskDialog>
      );
    // Keys
    case "new-key":
      return <NewKey onClose={close} />;
    case "revoke-key":
      return (
        <AskDialog title={`Revoke “${key?.name ?? "this key"}”?`} submit="Revoke" onClose={close} done="The key was revoked.">
          Scripts that use it stop working right away.
        </AskDialog>
      );
    // Account
    case "rename":
      return <TextDialog title="Your name" label="Name" submit="Save" start={account.user.name} onClose={close} after="Your name was saved." />;
    case "codes":
      return <RecoveryCodes onClose={close} />;
    case "pair":
      return <Pair onClose={close} />;
    case "remove-login":
      return (
        <AskDialog title="Remove this way to sign in?" submit="Remove" danger={false} onClose={close} done="The way to sign in was removed.">
          The passkey no longer works here. You can then delete it on your device too.
        </AskDialog>
      );
    case "sign-out-device":
      return (
        <AskDialog title="Sign out “Pixel 9 Pro”?" submit="Sign out" danger={false} onClose={close} done="The device was signed out.">
          It deletes its copy of your data the next time it is online, also what it has not sent yet.
        </AskDialog>
      );
    case "sign-out-everywhere":
      return (
        <AskDialog title="Sign out of all browsers?" submit="Sign out" danger={false} onClose={close} done="You are signed out everywhere.">
          Every browser, this one included. Apps stay signed in. To leave only this browser, use “Sign out” in the menu at the bottom.
        </AskDialog>
      );
    // Admin
    case "make-admin":
      return (
        <AskDialog title={`Make ${person?.name ?? "NAME"} a super admin?`} submit="Make super admin" danger={false} onClose={close} done={`${person?.name ?? "They"} ${person?.name === "Mira Sen" ? "is" : "are"} a super admin now.`}>
          They can manage all users, workspaces and plugins of this server, but do not see what is in other workspaces.
        </AskDialog>
      );
    case "disable-user":
      return (
        <AskDialog title={`Disable ${person?.name ?? "NAME"}?`} submit="Disable" onClose={close} done={`${person?.name ?? "They"} ${person?.name === "Mira Sen" ? "was" : "were"} disabled.`}>
          They can no longer sign in, and their apps and API keys stop working. Nothing is deleted, and you can enable them again.
        </AskDialog>
      );
    case "limit":
      return <Limit of={admin} onClose={close} />;
    case "failed-jobs":
      return <FailedJobs of={admin} onClose={close} />;
    case "replace-owner":
      return <Owner of={admin} onClose={close} />;
    case "delete-admin-workspace":
      return (
        <AskDialog title={`Delete “${admin.name}”?`} submit="Delete workspace" type={admin.name} onClose={close} done="The workspace is deleted.">
          All data of all members in this workspace is deleted. This cannot be undone.
        </AskDialog>
      );
    case "switch-off":
      return (
        <AskDialog title={`Switch off ${about ?? "engage"}?`} submit="Switch off" onClose={close} done={`${about ?? "engage"} is switched off.`}>
          It stops for all workspaces. Its data stays, and its background work waits until it is on again.
        </AskDialog>
      );
    case "no-admin":
      return (
        <AskDialog title={`Is ${person?.name ?? "NAME"} no longer a super admin?`} submit="Take it away" onClose={close} done="They are no longer a super admin.">
          They keep their account and workspaces.
        </AskDialog>
      );
    case "enable-user":
      return (
        <AskDialog title={`Enable ${person?.name ?? "NAME"} again?`} submit="Enable" danger={false} onClose={close} done="They can sign in again.">
          Their apps and API keys work again.
        </AskDialog>
      );
    case "stop-job":
      return (
        <AskDialog title="Stop this job?" submit="Stop" onClose={close} done="The job was stopped.">
          What the command was doing ends right away. Its output stays.
        </AskDialog>
      );
      return (
        <AskDialog title="Switch off engage?" submit="Switch off" onClose={close} done="engage is switched off.">
          It stops for all workspaces. Its data stays, and its background work waits until it is on again.
        </AskDialog>
      );
    // Dispatch
    case "run":
      return <RunCommand onClose={close} />;
    default:
      return (
        <FormDialog open onOpenChange={close} title="Not in this mock" submitLabel="Close" hideSubmit cancelLabel="Close" onSubmit={close}>
          <Alert tone="info">The dialog “{dialog}” is not part of the hub particle yet.</Alert>
        </FormDialog>
      );
  }
}

interface About {
  of: AdminWorkspace;
}

function Limit({ of, onClose }: About & { onClose: () => void }) {
  const [text, setText] = useState("20");
  const toast = useToast();
  const size = text.trim() ? Number(text.replace(",", ".")) : null;
  return (
    <FormDialog open onOpenChange={onClose} title={`Limit for files in “${of.name}”`} submitLabel="Save" submitDisabled={size !== null && !(size >= 0)} onSubmit={() => { toast("The limit was saved."); onClose(); }}>
      <Field label="Gigabytes for all files together" hint="Leave it empty for the usual limit of the server. Files that are there already stay.">
        <Input value={text} onChange={(e) => setText(e.target.value)} inputMode="decimal" autoFocus />
      </Field>
    </FormDialog>
  );
}

function Owner({ of, onClose }: About & { onClose: () => void }) {
  const [user, setUser] = useState("");
  const toast = useToast();
  return (
    <FormDialog open onOpenChange={onClose} title={`New owner of “${of.name}”`} submitLabel="Make owner" submitDisabled={!user} onSubmit={() => { toast("The owner was replaced."); onClose(); }}>
      <Field label="User" hint="They get access to everything in it that is not private.">
        <Select value={user} onValueChange={setUser} searchable placeholder="Choose somebody" options={Object.entries(people).filter(([, p]) => !p.disabled).map(([id, p]) => ({ value: id, label: p.name, description: p.email ?? undefined }))} />
      </Field>
    </FormDialog>
  );
}

function FailedJobs({ of, onClose }: About & { onClose: () => void }) {
  const toast = useToast();
  const all = failedJobsOf[of.id] ?? [];
  return (
    <FormDialog open onOpenChange={onClose} size="lg" title={`Failed jobs in “${of.name}”`} submitLabel="" hideSubmit cancelLabel="Close" onSubmit={close}>
      <Text variant="muted" as="div" className="mb-3">
        Background work that was given up after several tries.
      </Text>
      <Stack gap="sm">
        {all.length === 0 ? <Text variant="muted">None. No job was given up.</Text> : null}
        {all.map((j) => (
          <Alert key={j.id} tone="warning" action={{ label: "Try again", onClick: () => toast("It runs again.") }}>
            <Text as="span" variant="mono">{j.name}</Text> · {time(j.ended)}, {j.tries} tries: {j.error}
          </Alert>
        ))}
      </Stack>
    </FormDialog>
  );
}



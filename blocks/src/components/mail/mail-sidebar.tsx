import * as React from "react";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button/button";
import { Field } from "../ui/field/field";
import { Select } from "../ui/select/select";

export interface MailAccountOption {
  id: string;
  name: string;
}
export interface MailFolderOption<Id extends string = string> {
  id: Id;
  label: string;
}

export interface MailSidebarProps<Id extends string = string> {
  title: string;
  tagline?: string;
  accounts: MailAccountOption[];
  accountId: string;
  onAccountChange: (id: string) => void;
  folders: MailFolderOption<Id>[];
  folder: Id;
  onFolderChange: (id: Id) => void;
  onConnect: () => void;
  onSettings: () => void;
  disabled?: boolean;
  className?: string;
}

/** Left column of the mail app: account switcher, folders, connect/settings actions. */
function MailSidebar<Id extends string = string>({
  title,
  tagline,
  accounts,
  accountId,
  onAccountChange,
  folders,
  folder,
  onFolderChange,
  onConnect,
  onSettings,
  disabled,
  className,
}: MailSidebarProps<Id>) {
  const selectId = React.useId();
  return (
    <aside data-slot="mail-sidebar" className={cn("flex w-60 shrink-0 flex-col gap-4 border-r border-outline bg-stone p-5", className)}>
      <div>
        <h1 className="font-sans text-2xl font-bold text-ink">{title}</h1>
        {tagline ? <p className="mt-1 text-[14px] text-ink-muted">{tagline}</p> : null}
      </div>
      <Field label="Account" htmlFor={selectId}>
        <Select id={selectId} disabled={disabled} value={accountId} onChange={(e) => onAccountChange(e.target.value)}>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </Select>
      </Field>
      <nav className="grid gap-2" aria-label="Folders">
        {folders.map((f) => (
          <Button
            key={f.id}
            variant={folder === f.id ? "primary" : "secondary"}
            width="full"
            align="start"
            aria-current={folder === f.id ? "page" : undefined}
            onClick={() => onFolderChange(f.id)}
          >
            {f.label}
          </Button>
        ))}
      </nav>
      <div className="mt-auto grid gap-2">
        <Button variant="secondary" width="full" align="start" disabled={disabled} onClick={onConnect}>
          Connect account
        </Button>
        <Button variant="secondary" width="full" align="start" disabled={disabled} onClick={onSettings}>
          Settings
        </Button>
      </div>
    </aside>
  );
}

export { MailSidebar };

import { Plus } from "lucide-react";
import { Button } from "../../design-elements/atoms/button/button";
import { EmptyStateBlock } from "../../design-elements/compounds/empty-state/empty-state";
import type { EngageAccount } from "../engage-types";
import { AccountCard } from "./account-card";

export interface AccountListProps {
  accounts: EngageAccount[];
  onOpen?: (id: string) => void;
  onAdd?: () => void;
}

/** All connected accounts plus the connect button. */
export function AccountList({ accounts, onOpen, onAdd }: AccountListProps) {
  if (!accounts.length) return <EmptyStateBlock title="No accounts connected" description="Connect Gmail, Proton or any IMAP mailbox to start." action={<Button onClick={onAdd}><Plus />Connect account</Button>} />;
  return (
    <div data-slot="account-list" className="flex flex-col gap-3 p-4">
      {accounts.map((a) => <AccountCard key={a.id} account={a} onOpen={onOpen} />)}
      <Button variant="secondary" onClick={onAdd}><Plus />Connect account</Button>
    </div>
  );
}

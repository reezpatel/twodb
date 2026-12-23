import { useState } from "react";
import { Plus } from "lucide-react";
import { Alert, Button, PageHeader } from "@twodb/blocks";
import { useEnrollTokens } from "./hooks/useEnrollTokens.js";
import { EnrollTokensTable } from "./partials/EnrollTokensTable.js";
import { NewTokenDialog } from "./partials/NewTokenDialog.js";

export function EnrollTokensView() {
  const tokens = useEnrollTokens();
  const [newOpen, setNewOpen] = useState(false);

  return (
    <section aria-label="Enrollment">
      <PageHeader
        title="Enrollment"
        description="Create reusable bootstrap keys, then revoke them when onboarding is complete."
        actions={
          <Button size="sm" onClick={() => setNewOpen(true)}>
            <Plus /> New key
          </Button>
        }
      />
      <Alert className="mb-4">Enrollment keys are not runner credentials. Each machine receives its own identity when it joins.</Alert>
      {tokens.error ? <Alert tone="danger" className="mb-4">{tokens.error}</Alert> : null}
      <EnrollTokensTable tokens={tokens.tokens} busy={tokens.busy} onDelete={(token) => void tokens.remove(token.id)} />
      {newOpen ? <NewTokenDialog busy={tokens.busy} onClose={() => setNewOpen(false)} onCreate={tokens.create} /> : null}
    </section>
  );
}

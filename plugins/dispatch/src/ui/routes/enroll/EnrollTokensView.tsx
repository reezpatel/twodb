import { useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@twodb/blocks";
import { useEnrollTokens } from "./hooks/useEnrollTokens.js";
import { EnrollTokensTable } from "./partials/EnrollTokensTable.js";
import { NewTokenDialog } from "./partials/NewTokenDialog.js";

export function EnrollTokensView() {
  const tokens = useEnrollTokens();
  const [newOpen, setNewOpen] = useState(false);

  return (
    <section className="dispatch-view" aria-labelledby="dispatch-enroll-title">
      <div className="dispatch-view-heading">
        <div>
          <h2 id="dispatch-enroll-title" className="dispatch-view-title">
            Enrollment
          </h2>
          <p className="dispatch-view-description">Create reusable bootstrap keys, then revoke them when onboarding is complete.</p>
        </div>
        <Button size="sm" variant="primary" onClick={() => setNewOpen(true)}>
          <Plus className="size-3.5" /> New key
        </Button>
      </div>
      <div className="dispatch-info-note">Enrollment keys are not runner credentials. Each machine receives its own identity when it joins.</div>
      {tokens.error ? (
        <p className="dispatch-error" role="alert">
          {tokens.error}
        </p>
      ) : null}
      <EnrollTokensTable tokens={tokens.tokens} busy={tokens.busy} onDelete={(token) => void tokens.remove(token.id)} />
      {newOpen ? <NewTokenDialog busy={tokens.busy} onClose={() => setNewOpen(false)} onCreate={tokens.create} /> : null}
    </section>
  );
}

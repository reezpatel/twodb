import { AskDialog, Loaded } from "@twodb/app-kit";
import { Button, EmptyState, Page, PageHeader, PageIcon, Row, Rows } from "@twodb/blocks";
import { Trash2 } from "lucide-react";
import { useState } from "react";
import type { Trashed } from "./api/folio.ts";
import { nameOf } from "./lib/tree.ts";
import { count, daysLeft } from "./lib/words.ts";
import { useFolio } from "./parts/context.tsx";
import { useQuickAction, useRead } from "./parts/data.ts";

/** Deleted pages of the space, for 30 days. */
export function TrashPage() {
  const { host } = useFolio();
  const trash = useRead("trash", "folio.trash.list", {});
  const restore = useQuickAction((t: Trashed) => host.call("folio.page.restore", { ids: [t.page.id] }), ["trash", "start"], "The page is back.");
  const [asking, setAsking] = useState<Trashed>();
  return (
    <Page as="div" width="narrow">
      <PageHeader title="Trash" description="Pages stay here for 30 days, with everything under them." />
      <Loaded of={trash}>
        {(all) =>
          all.length ? (
            <Rows>
              {all.map((t) => (
                <Row
                  key={t.page.id}
                  media={<PageIcon icon={t.page.icon} />}
                  title={nameOf(t.page)}
                  description={[t.under_it ? `with ${count(t.under_it, "page")} under it` : "", daysLeft(t.until)].filter(Boolean).join(" · ")}
                  actions={
                    <>
                      <Button size="compact" variant="secondary" disabled={restore.busy} aria-label={`Restore ${nameOf(t.page)}`} onClick={() => restore.run(t)}>
                        Restore
                      </Button>
                      <Button size="compact" variant="outlineDanger" aria-label={`Delete ${nameOf(t.page)} for good`} onClick={() => setAsking(t)}>
                        Delete
                      </Button>
                    </>
                  }
                />
              ))}
            </Rows>
          ) : (
            <EmptyState icon={<Trash2 />} title="The trash is empty" />
          )
        }
      </Loaded>
      {asking ? (
        <AskDialog title={`Delete “${nameOf(asking.page)}” for good?`} submit="Delete for good" areas={["trash"]} run={() => host.call("folio.page.delete", { id: asking.page.id })} done="It is deleted." onClose={() => setAsking(undefined)}>
          {asking.under_it ? `${count(asking.under_it, "page")} under it will be deleted as well. ` : ""}Its text, files and history cannot be brought back.
        </AskDialog>
      ) : null}
    </Page>
  );
}

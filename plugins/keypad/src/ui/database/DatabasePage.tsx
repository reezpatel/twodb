import { Button, EmojiPicker, PopoverMenu, randomEmoji } from "@twodb/blocks";
import { Smile } from "lucide-react";
import type { RecordDetail } from "../../shared/model.js";
import { useGarden } from "../lib/queries.js";
import { useSearchParams } from "../lib/usePeek.js";
import { PageTitle } from "../doc/partials/PageTitle.js";
import { DatabaseView } from "./DatabaseView.js";

/** Full-page database (also "All docs" = the space's default Notes database). */
export function DatabasePage({ record }: { record: RecordDetail }) {
  const garden = useGarden();
  const [params, setParams] = useSearchParams();
  const isDefault = !!record.isDefaultDatabase;
  const setView = (id: string) =>
    setParams((p) => {
      const n = new URLSearchParams(p);
      n.set("view", id);
      return n;
    });
  return (
    <div className="px-6 pb-16 pt-12 sm:px-16">
      <div className="group/head mx-auto max-w-[1400px]">
        {isDefault ? (
          <h1 className="mb-1 text-[32px] font-bold tracking-[-0.02em]">All docs</h1>
        ) : (
          <>
            {record.icon ? (
              <PopoverMenu
                trigger={
                  <Button type="button" variant="ghost" size="sm" className="mb-1 size-14 rounded-lg p-0 text-[44px] font-normal">
                    {record.icon}
                  </Button>
                }
              >
                <EmojiPicker
                  onPick={(icon) => void garden.patchRecord(record.id, { icon })}
                  onRemove={() => void garden.patchRecord(record.id, { icon: null })}
                />
              </PopoverMenu>
            ) : (
              <Button
                type="button"
                variant="quiet"
                size="xs"
                onClick={() => void garden.patchRecord(record.id, { icon: randomEmoji() })}
                className="mb-1 opacity-0 group-hover/head:opacity-100"
              >
                <Smile size={14} /> Add icon
              </Button>
            )}
            <PageTitle
              value={record.title}
              placeholder="Untitled database"
              onChange={(title) => void garden.patchRecord(record.id, { title })}
              onEnter={() => undefined}
            />
          </>
        )}
        <div className="mt-5">
          <DatabaseView databaseId={record.id} viewId={params.get("view")} onViewChange={setView} />
        </div>
      </div>
    </div>
  );
}

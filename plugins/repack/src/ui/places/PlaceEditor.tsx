import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  FormGroup as Group,
  FormRow as Row,
  Input,
  Switch,
  Textarea,
} from "@twodb/blocks";
import { ChevronDown, Trash2 } from "lucide-react";
import { api } from "../lib/api";
import { PLACE_KINDS, kindOf } from "../lib/catalog";
import { back } from "../lib/router";
import { PlacePickerDialog } from "../pickers/PlacePickerDialog";
import { Page, PageHeader, Spinner } from "../ui/Page";
import { usePlaceEditor } from "./hooks/usePlaceEditor";
import { LabelField } from "../items/partials/LabelField";
import { PhotoStrip } from "../items/partials/PhotoStrip";
import { PlaceField } from "../items/partials/PlaceField";

export function PlaceEditor({ id }: { id?: string }) {
  const h = usePlaceEditor(id);
  const d = h.draft;
  if (h.notFound)
    return (
      <Page>
        <PageHeader title="Place not found" onBack="/places" />
      </Page>
    );
  if (!h.loaded) return <Spinner />;

  const kind = kindOf(d.kind);
  const KindIcon = kind.icon;
  const st = h.labelStatus;

  return (
    <Page>
      <PageHeader
        onBack="/places"
        trail={h.parent?.path.map((c) => ({ label: c.name, to: `/places/${c.id}` }))}
        title={h.isEdit ? `Edit ${d.name || "place"}` : "New place"}
      />
      <form
        className="mx-auto max-w-3xl space-y-6"
        onSubmit={(e) => {
          e.preventDefault();
          void h.save(false);
        }}
      >
        <PhotoStrip
          imageIds={d.imageId ? [d.imageId] : []}
          uploading={h.uploading}
          onAdd={(files) => void h.addPhoto(files)}
          onRemove={() => h.set("imageId", null)}
          layout="tiles"
          multiple={false}
        />

        <Group title="Details">
          <Row label="Name">
            <Input size="compact" autoFocus value={d.name} onChange={(e) => h.set("name", e.target.value)} placeholder="e.g. SMD resistors box, Shelf B" />
          </Row>
          <Row label="Kind">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="control" size="compact" width="full" align="start">
                  <KindIcon className="size-3.5 shrink-0 text-ink-muted" />
                  <span className="flex-1 truncate">{kind.label}</span>
                  <ChevronDown className="size-3.5 shrink-0 text-ink-muted" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuRadioGroup value={d.kind} onValueChange={(v) => h.set("kind", v)}>
                  {PLACE_KINDS.map((k) => (
                    <DropdownMenuRadioItem key={k.id} value={k.id}>
                      <k.icon className="size-3.5" /> {k.label}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </Row>
          <Row label="Inside" hint="Where this place sits">
            <PlaceField
              place={h.parent}
              onOpen={() => h.setParentOpen(true)}
              onScan={() => void h.scanParent()}
              onClear={() => h.set("parentId", null)}
              placeholder="Top level"
              size="compact"
            />
          </Row>
          <Row label="Description">
            <Textarea
              height="auto"
              density="compact"
              rows={2}
              value={d.description}
              onChange={(e) => h.set("description", e.target.value)}
              placeholder="What goes here?"
            />
          </Row>
        </Group>

        <Group title="Label">
          <Row label="Generate label" hint="Create a new code on save">
            <div className="flex h-8 items-center justify-end">
              <Switch aria-label="Generate label" checked={d.autoCode} onCheckedChange={(v) => h.set("autoCode", v)} />
            </div>
          </Row>
          <Row label="Code" hint={d.autoCode ? "Generated on save" : "Scan a printed sticker or type one"}>
            <LabelField
              code={d.code}
              status={st}
              autoCode={d.autoCode}
              onChange={(v) => h.set("code", v)}
              onScan={() => void h.scanLabel()}
              onAuto={(on) => h.set("autoCode", on)}
              entity="place"
              compact
              autoCodeControl="external"
            />
          </Row>
        </Group>

        {h.error && <p className="text-[13px] font-medium text-destructive">{h.error}</p>}

        <div className="flex flex-wrap items-center gap-2">
          {h.isEdit && (
            <Button type="button" variant="outlineDanger" size="compact" onClick={() => void h.remove()}>
              <Trash2 className="size-3.5" /> Delete
            </Button>
          )}
          <div className="ml-auto flex gap-2">
            <Button type="button" variant="control" size="compact" onClick={() => back("/places")}>
              Cancel
            </Button>
            {!h.isEdit && (
              <Button type="button" variant="control" size="compact" disabled={h.saving} onClick={() => void h.save(true)}>
                Save & add another
              </Button>
            )}
            <Button type="submit" size="compact" disabled={h.saving || h.uploading > 0}>
              {h.saving ? "Saving…" : h.isEdit ? "Save" : "Create"}
            </Button>
          </div>
        </div>
      </form>

      <PlacePickerDialog
        open={h.parentOpen}
        onOpenChange={h.setParentOpen}
        exclude={id}
        selectedId={d.parentId}
        title="Put it inside…"
        onPick={(p) => {
          h.set("parentId", p?.id ?? null);
          h.setParentOpen(false);
        }}
      />
    </Page>
  );
}

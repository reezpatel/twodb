import {
  Badge,
  Button,
  cn,
  FormGroup as Group,
  FormRow as Row,
  IconButton,
  Input,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  Switch,
  Textarea,
} from "@twodb/blocks";
import { ChevronDown, Plus, Star, Trash2, X } from "lucide-react";
import { api } from "../lib/api";
import { ALL_UNITS, CATEGORIES, categoryOf } from "../lib/catalog";
import { back } from "../lib/router";
import { PlacePickerDialog } from "../pickers/PlacePickerDialog";
import { Page, PageHeader, Spinner } from "../ui/Page";
import { useItemEditor } from "./hooks/useItemEditor";
import { BarcodeField } from "./partials/BarcodeField";
import { LabelField } from "./partials/LabelField";
import { PhotoStrip } from "./partials/PhotoStrip";
import { PlaceField } from "./partials/PlaceField";
import { SpecsEditor } from "./partials/SpecsEditor";

export function ItemEditor({ id, sheet = false }: { id?: string; sheet?: boolean }) {
  const h = useItemEditor(id);
  const d = h.draft;
  if (h.notFound)
    return (
      <Page>
        <PageHeader title="Item not found" onBack="/items" />
      </Page>
    );
  if (!h.loaded) return <Spinner />;

  const cat = categoryOf(d.category);
  const CatIcon = cat.icon;
  const st = h.labelStatus;
  const units = [...new Set([...cat.units, ...ALL_UNITS])];

  const starBtn = (
    <Button
      type="button"
      variant="control"
      size="compact"
      onClick={() => h.set("favorite", !d.favorite)}
      className={d.favorite ? "border-warning text-warning" : undefined}
    >
      <Star className="size-3.5" fill={d.favorite ? "currentColor" : "none"} /> {d.favorite ? "Starred" : "Star"}
    </Button>
  );
  const fields = (
    <>
      {/* photos: tiles, first is the cover */}
      <PhotoStrip
        imageIds={d.imageIds}
        uploading={h.uploading}
        onAdd={(files) => void h.addPhotos(files)}
        onRemove={h.removePhoto}
        onCover={h.makeCover}
        layout="tiles"
      />

      <Group title="Details">
        <Row label="Name">
          <Input
            size="compact"
            ref={h.nameRef}
            autoFocus={!h.isEdit}
            value={d.name}
            onChange={(e) => h.set("name", e.target.value)}
            placeholder={`e.g. ${cat.example}`}
          />
        </Row>
        <Row label="Category">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="control" size="compact" width="full" align="start">
                <CatIcon className="size-3.5 shrink-0" style={{ color: cat.color }} />
                <span className="flex-1 truncate">{cat.label}</span>
                <ChevronDown className="size-3.5 shrink-0 text-ink-muted" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="max-h-80 overflow-y-auto">
              <DropdownMenuRadioGroup value={d.category} onValueChange={h.setCategory}>
                {CATEGORIES.map((c) => (
                  <DropdownMenuRadioItem key={c.id} value={c.id}>
                    <c.icon className="size-3.5" style={{ color: c.color }} /> {c.label}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </Row>
        <Row label="Description">
          <Textarea
            height="auto"
            density="compact"
            resize="y"
            rows={2}
            value={d.description}
            onChange={(e) => h.set("description", e.target.value)}
            placeholder="Short description"
          />
        </Row>
      </Group>

      <Group title="Stock">
        <Row label="Quantity">
          <Input size="compact" numeric inputMode="decimal" value={d.quantity} onChange={(e) => h.set("quantity", e.target.value)} />
        </Row>
        <Row label="Unit">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="control" size="compact" width="full" align="start">
                <span className="flex-1 truncate">{d.unit || "Choose unit"}</span>
                <ChevronDown className="size-3.5 shrink-0 text-ink-muted" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="max-h-80 overflow-y-auto">
              <DropdownMenuRadioGroup value={d.unit} onValueChange={(v) => h.set("unit", v)}>
                {units.map((u) => (
                  <DropdownMenuRadioItem key={u} value={u}>
                    {u}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </Row>
        <Row label="Alert below" hint="Low-stock threshold">
          <Input inputMode="decimal" value={d.minQuantity} onChange={(e) => h.set("minQuantity", e.target.value)} placeholder="—" size="compact" numeric />
        </Row>
      </Group>

      <Group title="Location">
        <Row label="Stored in" hint="Where it lives">
          <PlaceField
            place={h.place}
            onOpen={() => h.setPlaceOpen(true)}
            onScan={() => void h.scanPlace()}
            onClear={() => h.set("locationId", null)}
            placeholder="Unplaced"
            size="compact"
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
            compact
            autoCodeControl="external"
          />
        </Row>
        <Row label="Product barcode" hint="Scanning it later finds the item">
          <BarcodeField barcodes={d.barcodes} onAdd={h.addBarcode} onRemove={h.removeBarcode} onScan={() => void h.scanBarcode()} size="compact" />
        </Row>
      </Group>

      <Group title="Specs & tags">
        <Row label="Specs">
          <SpecsEditor rows={d.specs} onChange={h.setSpec} onAdd={h.addSpec} onRemove={h.removeSpec} />
        </Row>
        <Row label="Tags">
          <div className="flex min-h-8 flex-wrap items-center gap-1.5 rounded-[6px] border border-ink/20 px-2 py-1 focus-within:border-ink/50">
            {d.tags.map((t) => (
              <Badge key={t} tone="solid" className="gap-1 rounded-sm px-2">
                {t}
                <IconButton label={`Remove ${t}`} size="sm" onClick={() => h.removeTag(t)} className="size-4 opacity-60 hover:opacity-100">
                  <X className="size-3" />
                </IconButton>
              </Badge>
            ))}
            <Input
              value={h.tagInput}
              onChange={(e) => (e.target.value.endsWith(",") ? h.addTag(e.target.value) : h.setTagInput(e.target.value))}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  h.addTag(h.tagInput);
                } else if (e.key === "Backspace" && !h.tagInput && d.tags.length) h.removeTag(d.tags[d.tags.length - 1]);
              }}
              placeholder={d.tags.length ? "" : "Add tags…"}
              size="xs"
              appearance="bare"
              className="h-6 min-w-24 flex-1 px-1"
            />
          </div>
          {h.tagSuggestions.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {h.tagSuggestions.map((s) => (
                <Button type="button" key={s} variant="dashed" size="xs" onClick={() => h.addTag(s)}>
                  <Plus className="size-3" />
                  {s}
                </Button>
              ))}
            </div>
          )}
        </Row>
      </Group>

      <Group title="Notes">
        <Row label="Notes">
          <Textarea
            height="auto"
            density="compact"
            resize="y"
            rows={3}
            value={d.notes}
            onChange={(e) => h.set("notes", e.target.value)}
            placeholder="Pinout quirks, which project it's for, who borrowed it…"
          />
        </Row>
      </Group>

      <section className="space-y-2">
        <Button
          type="button"
          variant="quiet"
          size="compact"
          width="full"
          align="start"
          onClick={() => h.setMoreOpen(!h.moreOpen)}
          className="px-1 text-[11px] font-semibold tracking-wider uppercase"
        >
          Sourcing & links
          <ChevronDown className={cn("ml-auto size-3.5 transition", h.moreOpen && "rotate-180")} />
        </Button>
        {h.moreOpen && (
          <Group>
            <Row label="Manufacturer">
              <Input size="compact" value={d.manufacturer} onChange={(e) => h.set("manufacturer", e.target.value)} />
            </Row>
            <Row label="Part number">
              <Input size="compact" value={d.mpn} onChange={(e) => h.set("mpn", e.target.value)} font="mono" />
            </Row>
            <Row label="Supplier">
              <Input value={d.supplier} onChange={(e) => h.set("supplier", e.target.value)} placeholder="AliExpress, Digikey, local store…" size="compact" />
            </Row>
            <Row label="Unit cost">
              <Input inputMode="decimal" value={d.unitCost} onChange={(e) => h.set("unitCost", e.target.value)} placeholder="0.00" size="compact" numeric />
            </Row>
            <Row label="Buy again link">
              <Input size="compact" type="url" value={d.purchaseUrl} onChange={(e) => h.set("purchaseUrl", e.target.value)} placeholder="https://" />
            </Row>
            <Row label="Datasheet / manual">
              <Input size="compact" type="url" value={d.datasheetUrl} onChange={(e) => h.set("datasheetUrl", e.target.value)} placeholder="https://" />
            </Row>
          </Group>
        )}
      </section>
    </>
  );
  const actions = (
    <>
      {h.isEdit && (
        <Button type="button" variant="outlineDanger" size="compact" onClick={() => void h.remove()}>
          <Trash2 className="size-3.5" /> Delete
        </Button>
      )}
      <div className="ml-auto flex gap-2">
        <Button type="button" variant="control" size="compact" onClick={() => back("/items")}>
          Cancel
        </Button>
        {!h.isEdit && (
          <Button type="button" variant="control" size="compact" disabled={h.saving || h.uploading > 0} onClick={() => void h.save(true)}>
            Save & add another
          </Button>
        )}
        <Button type="submit" size="compact" disabled={h.saving || h.uploading > 0}>
          {h.saving ? "Saving…" : h.isEdit ? "Save" : "Add item"}
        </Button>
      </div>
    </>
  );
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    void h.save(false);
  };

  if (sheet)
    return (
      <>
        {/* swallows outside clicks: the sheet is only closed by Cancel / Save / Esc */}
        <div aria-hidden className="fixed inset-0 z-50 animate-in bg-ink/30 backdrop-blur-[1px] fade-in-0" />
        <Dialog open modal={false} onOpenChange={(o) => !o && back("/items")}>
          <DialogContent
            showClose={false}
            onInteractOutside={(e) => e.preventDefault()}
            onOpenAutoFocus={(e) => {
              e.preventDefault();
              h.nameRef.current?.focus();
            }}
            className="inset-y-0 top-0 right-0 left-auto flex h-dvh w-full max-w-lg translate-x-0 translate-y-0 flex-col gap-0 rounded-none border-y-0 border-r-0 border-l border-outline p-0 data-[state=closed]:slide-out-to-right data-[state=closed]:zoom-out-100 data-[state=open]:slide-in-from-right data-[state=open]:zoom-in-100 data-[state=open]:duration-300"
          >
            <form className="flex min-h-0 flex-1 flex-col" onSubmit={submit}>
              <div className="flex shrink-0 items-center gap-3 border-b border-outline px-5 py-3">
                <DialogTitle className="flex-1 text-[15px] font-normal">{h.isEdit ? `Edit ${d.name || "item"}` : "Add item"}</DialogTitle>
                <DialogDescription className="sr-only">Fill in what you know — only the name is required.</DialogDescription>
                {starBtn}
              </div>
              <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-5">{fields}</div>
              <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-outline bg-paper px-5 py-3">
                {h.error && <span className="w-full text-[12px] font-medium text-destructive">{h.error}</span>}
                {actions}
              </div>
            </form>
          </DialogContent>
        </Dialog>
      </>
    );

  return (
    <Page>
      <PageHeader onBack="/items" title={h.isEdit ? `Edit ${d.name || "item"}` : "Add item"} actions={starBtn} />
      <form className="mx-auto max-w-3xl space-y-6" onSubmit={submit}>
        {fields}
        {h.error && <p className="text-[13px] font-medium text-destructive">{h.error}</p>}
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      </form>
    </Page>
  );
}

import { Copy, Trash2 } from "lucide-react";
import { VIEW_TYPES, type ViewType } from "../../../shared/model.js";
import { Button, Input, MenuItem, MenuLabel, MenuSeparator, MenuToggle, Select } from "@twodb/blocks";
import type { DatabaseViewModel } from "../hooks/useDatabaseView.js";
import { VIEW_META } from "./viewIcons.js";

export function ViewSettings({ m, onClose }: { m: DatabaseViewModel; onClose: () => void }) {
  const view = m.view;
  if (!view) return null;
  const patch = (b: { name?: string; type?: ViewType }) => void m.garden.patchView(view.databaseId, view.id, b);
  const dateFields = m.fields.filter((f) => f.type === "date" || f.type === "created_time" || f.type === "updated_time");
  return (
    <div className="w-[260px] p-1">
      <div className="p-1">
        <Input
          size="sm"
          defaultValue={view.name}
          onBlur={(e) => e.target.value.trim() && e.target.value !== view.name && patch({ name: e.target.value.trim() })}
          onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
        />
      </div>
      <MenuLabel>Layout</MenuLabel>
      <div className="grid grid-cols-5 gap-1 px-1">
        {VIEW_TYPES.map((t) => {
          const { Icon, label } = VIEW_META[t];
          return (
            <Button key={t} type="button" title={label} variant={t === view.type ? "selected" : "outline"} size="xs" className="h-auto flex-col gap-0.5 rounded-md px-1 py-1.5 text-[10.5px]" onClick={() => patch({ type: t })}>
              <Icon size={15} /> {label}
            </Button>
          );
        })}
      </div>
      {view.type === "calendar" ? (
        <div className="px-1 pt-2">
          <MenuLabel>Show calendar by</MenuLabel>
          <Select
            size="sm"
            value={view.config.calendar?.dateFieldId ?? ""}
            onValueChange={(v) => void m.updateConfig({ calendar: { dateFieldId: v || null } })}
           options={[{ value: "", label: "Select a date property…" }, ...dateFields.map((f) => ({ value: f.id, label: f.name }))]} />
        </div>
      ) : null}
      {view.type === "gallery" ? (
        <div className="space-y-1 px-1 pt-2">
          <MenuLabel>Card preview</MenuLabel>
          <Select
            size="sm"
            value={view.config.gallery?.cover ?? "page"}
            onValueChange={(v) => void m.updateConfig({ gallery: { ...view.config.gallery, cover: v as "page" | "none" } })}
           options={[{ value: "page", label: "Page cover / content" }, { value: "none", label: "None" }]} />
          <Select
            size="sm"
            value={view.config.gallery?.size ?? "medium"}
            onValueChange={(v) => void m.updateConfig({ gallery: { ...view.config.gallery, size: v as "medium" } })}
           options={[{ value: "small", label: "Small cards" }, { value: "medium", label: "Medium cards" }, { value: "large", label: "Large cards" }]} />
        </div>
      ) : null}
      {view.type === "table" ? (
        <MenuToggle checked={!!view.config.wrap} onCheckedChange={(wrap) => void m.updateConfig({ wrap })}>
          Wrap cell content
        </MenuToggle>
      ) : null}
      <MenuSeparator />
      <MenuItem icon={<Copy size={14} />} onClick={() => (onClose(), void m.garden.duplicateView(view.databaseId, view.id).then((v) => m.selectView(v.id)))}>
        Duplicate view
      </MenuItem>
      <MenuItem
        tone="danger"
        icon={<Trash2 size={14} />}
        disabled={m.views.length <= 1}
        onClick={() => {
          if (!window.confirm(`Delete view “${view.name}”?`)) return;
          onClose();
          const next = m.views.find((v) => v.id !== view.id);
          void m.garden.deleteView(view.databaseId, view.id).then(() => next && m.selectView(next.id));
        }}
      >
        Delete view
      </MenuItem>
    </div>
  );
}

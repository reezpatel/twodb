import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button, ColorDotInput, FincalLoading, FincalPageBody, FincalPageHeader, Input, SectionCard, Select } from "@twodb/blocks";
import { useSpace } from "../../lib/space";
import { useApiMutation, useCategories, useSettings } from "../../lib/queries";
import { del, patch, post, put } from "../../lib/api";
import { PALETTE } from "../../lib/meta";
import { errMsg } from "../../lib/errMsg";
import type { Category } from "../../lib/types";

const CURRENCIES = ["INR", "USD", "EUR", "GBP", "AED", "SGD", "AUD", "CAD", "JPY"];

function CategoryList({ kind, items }: { kind: "expense" | "income"; items: Category[] }) {
  const { spaceId } = useSpace();
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const add = useApiMutation(
    () => post("/categories", { spaceId, name: name.trim(), kind, color: PALETTE[items.length % PALETTE.length] }),
    () => setName(""),
  );
  const rename = useApiMutation((v: { id: string; name: string }) => patch(`/categories/${v.id}`, { name: v.name }));
  const recolor = useApiMutation((v: { id: string; color: string }) => patch(`/categories/${v.id}`, { color: v.color }));
  const remove = useApiMutation((id: string) => del(`/categories/${id}`));
  return (
    <SectionCard title={kind === "expense" ? "Expense categories" : "Income categories"}>
      <ul className="mb-3 divide-y divide-outline">
        {items.map((c) => (
          <li key={c.id} className="flex items-center gap-2 py-1.5 text-sm">
            <ColorDotInput
              value={c.color}
              size={16}
              onChange={(color) => recolor.mutate({ id: c.id, color })}
            />
            <Input
              appearance="bare"
              size="compact"
              className="flex-1 py-1 focus:underline"
              defaultValue={c.name}
              onBlur={(e) => {
                const v = e.target.value.trim();
                if (v && v !== c.name) rename.mutate({ id: c.id, name: v });
                else e.target.value = c.name;
              }}
            />
            <Button
              variant="ghost"
              size="sm"
              aria-label={`Delete ${c.name}`}
              onClick={() => {
                if (confirm(`Delete “${c.name}”? Its transactions become uncategorized.`)) remove.mutate(c.id);
              }}
            >
              <Trash2 />
            </Button>
          </li>
        ))}
      </ul>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setError("");
          if (name.trim()) add.mutate(undefined, { onError: (er) => setError(errMsg(er)) });
        }}
      >
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="New category" />
        <Button type="submit" disabled={!name.trim()}>
          <Plus />
          Add
        </Button>
      </form>
      {error ? <p className="mt-2 text-sm text-destructive">{error}</p> : null}
    </SectionCard>
  );
}

export function SettingsPage() {
  const { spaceId, spaceName } = useSpace();
  const { data: cats = [], isLoading } = useCategories(spaceId);
  const { data: settings } = useSettings(spaceId);
  const setCurrency = useApiMutation((currency: string) => put("/settings", { spaceId, currency }));
  if (isLoading) return <FincalLoading />;
  return (
    <FincalPageBody>
      <FincalPageHeader title="Settings" subtitle={`Space “${spaceName}”`} />
      <SectionCard title="Currency" spaced>
        <div className="flex items-center gap-3">
          <Select span="md" value={settings?.currency ?? "INR"} onChange={(e) => setCurrency.mutate(e.target.value)}>
            {CURRENCIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </Select>
          <p className="text-sm text-ink-muted">Display currency for this space. Amounts aren't converted.</p>
        </div>
      </SectionCard>
      <div className="grid gap-4 lg:grid-cols-2">
        <CategoryList kind="expense" items={cats.filter((c) => c.kind === "expense")} />
        <CategoryList kind="income" items={cats.filter((c) => c.kind === "income")} />
      </div>
    </FincalPageBody>
  );
}

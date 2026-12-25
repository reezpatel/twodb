import { Alert, Breadcrumb, Page } from "@twodb/blocks";
import { useNavigate, useParams } from "react-router";
import { useItem } from "../hooks.ts";
import { ItemForm } from "../parts/ItemForm.tsx";
import { Problem } from "../parts/Status.tsx";
import type { ItemId } from "../types.ts";

export function EditItemPage() {
  const id = useParams().id as ItemId | undefined;
  const item = useItem(id);
  const navigate = useNavigate();
  if (item.isPending) return <Page>Loading item…</Page>;
  if (item.error) return <Problem error={item.error} retry={() => void item.refetch()} />;
  if (!item.data) return <Page><Alert tone="warning">This item could not be found.</Alert></Page>;
  return (
    <Page width="narrow" padding="lg" className="mx-auto">
      <Breadcrumb items={[{ label: "Items", href: "/unpack/", onOpen: () => navigate("/") }, { label: item.data.name, href: `/unpack/items/${id}`, onOpen: () => navigate(`/items/${id}`) }, { label: "Edit" }]} />
      <h1 className="mt-4 mb-5 font-sans text-2xl font-semibold tracking-tight text-ink">Edit item</h1>
      <ItemForm key={`${item.data.id}:${item.data.edited_at}`} item={item.data} onCancel={() => navigate(`/items/${id}`)} onSaved={(saved) => navigate(`/items/${saved}`)} />
    </Page>
  );
}

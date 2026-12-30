import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { messageOf } from "@twodb/app-kit";
import { Badge, Button, Card, Text } from "@twodb/blocks";
import { ArrowRight, MapPin, Package, Plus, QrCode, ScanLine, Search } from "lucide-react";
import { useUnpack } from "../context.tsx";
import { displayCode, pathLabel, stockUnits } from "../domain.ts";
import { Header, LabelPreview, Loading} from "../common.tsx";

export function ResolvePage({ code }: { code: string }) {
  const { data, go, scan, rows } = useUnpack(), result = useQuery({ queryKey: ["unpack", "resolve", code], queryFn: () => data.findCode(code) });
  const matches = (result.data?.items.length ?? 0) + (result.data?.locations.length ?? 0);
  useEffect(() => {
    if (!result.data || matches !== 1) return;
    if (result.data.items.length === 1) go(`/items/${result.data.items[0]!.id}`, true);
    if (result.data.locations.length === 1) go(`/locations/${result.data.locations[0]!.id}`, true);
  }, [result.data, matches, go]);
  return <div className="mx-auto w-full max-w-3xl overflow-y-auto p-4 md:p-6"><Header back="/items" eyebrow={<Badge font="mono">Scanned code</Badge>} title={displayCode(code)} description="Exact Unpack labels and manufacturer barcodes are resolved through the inventory contract." />
    {result.isPending ? <Loading label="Resolving code…" /> : result.error ? <Text variant="danger">{messageOf(result.error)}</Text> : result.data ? <div className="space-y-3">{result.data.items.map((item) => <Card key={item.id} className="p-4"><div className="flex items-center gap-3"><Package className="typ-hint" /><div className="min-w-0 flex-1"><div className="typ-body-bold">{item.name}</div><div className="typ-caption">{stockUnits(item)} {item.unit} · {pathLabel(item.location_id, rows?.locations ?? [])}{item.archived ? " · archived" : ""}</div></div><Button onClick={() => go(`/items/${item.id}`)}>Open <ArrowRight /></Button></div></Card>)}{result.data.locations.map((location) => <Card key={location.id} className="p-4"><div className="flex items-center gap-3"><MapPin className="typ-hint" /><div className="min-w-0 flex-1"><div className="typ-body-bold">{location.name}</div><div className="typ-caption">{pathLabel(location.parent_id, rows?.locations ?? [])}</div></div><Button onClick={() => go(`/locations/${location.id}`)}>Open <ArrowRight /></Button></div></Card>)}
      {result.data.generated ? <Card className="p-4"><LabelPreview code={result.data.generated.code} title={result.data.generated.target ? "Assigned label" : "Free generated label"} /><p className="mt-3 typ-caption">Generated {new Date(result.data.generated.created_at).toLocaleString()}{result.data.generated.batch ? ` · batch ${result.data.generated.batch}` : ""}</p>{!result.data.generated.target ? <div className="mt-3 flex flex-wrap gap-2"><Button onClick={() => go(`/items/new?code=${encodeURIComponent(result.data!.generated!.code)}`)}><Plus /> New item with this label</Button><Button variant="outline" onClick={() => go(`/locations/new?code=${encodeURIComponent(result.data!.generated!.code)}`)}>New place with this label</Button></div> : null}</Card> : null}
      {!matches && !result.data.generated ? <Card className="space-y-4 p-5"><QrCode className="size-10 typ-hint" /><h2 className="typ-base-strong">No label or barcode matches “{code}”</h2><p className="typ-body-muted">Keep it as a product barcode on a new item, search the text, or scan another code.</p><div className="flex flex-wrap gap-2"><Button onClick={() => go(`/items/new?barcode=${encodeURIComponent(code)}`)}><Plus /> New item</Button><Button variant="outline" onClick={() => go(`/items?q=${encodeURIComponent(code)}`)}><Search /> Search items</Button></div></Card> : null}<Button variant="outline" onClick={() => scan()}><ScanLine /> Scan another</Button></div> : null}
  </div>;
}

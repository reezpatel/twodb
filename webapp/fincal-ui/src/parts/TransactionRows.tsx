import { Badge, Button, Card, CardContent, Drawer, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, IconButton, Stack, Text, useLargeViewport } from "@twodb/blocks";
import { ChevronRight, Download, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { useToasts } from "@twodb/app-kit";
import { messageOf } from "@twodb/app-kit/lib";
import { useState } from "react";
import { useQuickAction } from "./data.ts";
import { useNavigate } from "react-router";
import type { TransactionInfo } from "../api/fincal.ts";
import { List, Row } from "./List.tsx";
import { useFincal } from "../context.tsx";
import { dayName, isSafeFieldLink, kindName } from "../lib/format.ts";
import { Money } from "./show.tsx";

export function TransactionRows({ items, onOpen }: { items: TransactionInfo[]; onOpen?: (item: TransactionInfo) => void }) {
  const { base, start } = useFincal();
  const navigate = useNavigate();
  const large = useLargeViewport();
  const account = (id: string) => start.accounts.find((a) => a.account.id === id)?.account.name ?? "Account";
  if (!items.length) return <Card><CardContent><Text type="body-muted">No transactions here yet.</Text></CardContent></Card>;
  if (!large) return <List label="Transactions">{items.map((item) => {
    const t = item.transaction;
    const category = start.categories.find((c) => c.id === t.category_id)?.name;
    return <Row key={t.id} title={item.payee || (t.kind === "transfer" ? `Transfer to ${t.to_account_id ? account(t.to_account_id) : "account"}` : kindName(t.kind))} sub={[dayName(t.day), account(t.account_id), category].filter(Boolean).join(" · ")} value={<Money kind={t.kind} value={t.amount} signed={t.kind === "income"} />} onOpen={() => onOpen ? onOpen(item) : void navigate(`${base}/transactions/${t.id}${location.search}`)} />;
  })}</List>;
  return <Card><CardContent className="p-0"><ul className="divide-y divide-outline">{items.map((item) => {
    const t = item.transaction;
    const category = start.categories.find((c) => c.id === t.category_id)?.name;
    const open = () => onOpen ? onOpen(item) : void navigate(`${base}/transactions/${t.id}${location.search}`);
    return <li key={t.id}><button type="button" className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-stone/50" onClick={open}>
      <Stack grow gap="xs" className="min-w-0"><Text type="body-bold" className="truncate">{item.payee || (t.kind === "transfer" ? `Transfer to ${t.to_account_id ? account(t.to_account_id) : "account"}` : kindName(t.kind))}</Text><Text type="caption">{[dayName(t.day), account(t.account_id), start.accounts.find((a) => a.account.id === t.account_id)?.account.holder].filter(Boolean).join(" · ")}</Text></Stack>
      {category ? <Badge>{category}</Badge> : null}<Money kind={t.kind} value={t.amount} signed={t.kind === "income"} /><ChevronRight className="size-4 shrink-0" />
    </button></li>;
  })}</ul></CardContent></Card>;
}

export function TransactionDetails({ item, onClose }: { item: TransactionInfo; onClose: () => void }) {
  const { base, start, host } = useFincal();
  const navigate = useNavigate();
  const t = item.transaction;
  const edit = () => {
    const params = new URLSearchParams(window.location.search);
    params.set("dialog", "transaction"); params.set("id", t.id as string);
    void navigate(`${base}/transactions?${params}`);
  };
  const account = start.accounts.find((a) => a.account.id === t.account_id)?.account;
  const [saving, setSaving] = useState<string | null>(null);
  const { toast } = useToasts();
  const remove = useQuickAction(() => host.call("fincal.transaction.delete", { ids: [t.id] }), ["transactions", "accounts", "reports"], "Transaction deleted.");
  const accept = useQuickAction(() => host.call("fincal.transaction.save", { transaction: { ...t, accepted: true }, payee: null, tags: [], fields: [] }), ["transactions", "accounts", "reports", "suggestions"], "Transfer accepted.");
  const category = start.categories.find((c) => c.id === t.category_id)?.name ?? "Uncategorised";
  return <Drawer open onOpenChange={(open) => !open && onClose()} side="right" title={item.payee || kindName(t.kind)} actions={<DropdownMenu><DropdownMenuTrigger asChild><IconButton label="Transaction actions"><MoreHorizontal /></IconButton></DropdownMenuTrigger><DropdownMenuContent layer="top"><DropdownMenuItem onSelect={edit}><Pencil /> Edit transaction</DropdownMenuItem><DropdownMenuItem onSelect={() => { remove.run(); onClose(); }}><Trash2 /> Delete transaction</DropdownMenuItem></DropdownMenuContent></DropdownMenu>} description={[dayName(t.day), account?.holder].filter(Boolean).join(" · ")} footer={<Text type="micro">Entered {new Date(t.created_at).toLocaleString("en-IN")} · last changed {new Date(t.edited_at).toLocaleString("en-IN")}</Text>}>
    <Stack gap="lg">
      {t.kind === "transfer" && !t.accepted ? <Button disabled={accept.busy} onClick={() => accept.run()}>Accept transfer</Button> : null}
      <Stack gap="md"><Text type="label">Amount</Text><Text as="p" type="heading-3"><Money kind={t.kind} value={t.amount} signed={t.kind === "income"} /></Text></Stack>
      <Stack gap="sm">
        {[["Type", kindName(t.kind)], ["Payee", item.payee || "—"], ["Category", category], ["From", account?.name ?? "Account"], ...(t.to_account_id ? [["To", start.accounts.find((a) => a.account.id === t.to_account_id)?.account.name ?? "Account"] as [string, string]] : []), ["Transfer status", t.kind === "transfer" ? t.accepted ? "Accepted" : "Waiting for acceptance" : "Recorded"]].map(([label, value]) => <Stack key={label} direction="row" justify="between" gap="md"><Text type="body-muted">{label}</Text><Text type="body-bold">{value}</Text></Stack>)}
      </Stack>
      {t.note ? <Stack gap="xs"><Text type="label">Note</Text><Text>{t.note}</Text></Stack> : null}
      {item.tags.length ? <Stack gap="xs"><Text type="label">Tags</Text><Stack direction="row" gap="xs" wrap>{item.tags.map((tag) => <Badge key={tag}>{tag}</Badge>)}</Stack></Stack> : null}
      {item.fields.length ? <Stack gap="sm"><Text as="h3" type="body-bold">Custom fields</Text>{item.fields.map((field) => <Stack key={field.id} direction="row" justify="between" gap="md"><Text type="body-muted">{field.name}</Text>{isSafeFieldLink(field.value) ? <Button variant="link" size="sm" onClick={() => host.openPage(field.value)}>{field.value.startsWith("/engage/") ? "View in Engage" : "Open link"}</Button> : <Text>{field.value}</Text>}</Stack>)}</Stack> : null}
      {item.files.length ? <Stack gap="sm"><Text as="h3" type="body-bold">Attachments</Text>{item.files.map((file) => <Stack key={file.id} direction="row" align="center" justify="between" gap="md"><Stack gap="xs"><Text>{file.name}</Text><Text type="caption">{file.file ? `${file.kind} · ${file.size} bytes` : "Waiting to upload"}</Text></Stack>{file.file ? <IconButton label={`Save ${file.name}`} disabled={saving === file.id} onClick={() => { setSaving(file.id); void host.call("kernel.file.download_link", { table: "fincal__transaction_file", key: [t.id, file.id], file: file.file!, name: file.name }).then((link) => host.openFile(link)).catch((error) => toast(messageOf(error), { tone: "error" })).finally(() => setSaving(null)); }}><Download /></IconButton> : null}</Stack>)}</Stack> : null}
    </Stack>
  </Drawer>;
}

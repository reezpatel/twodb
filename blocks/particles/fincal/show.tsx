import { AlertCircle, ArrowDownLeft, ArrowUpRight, Inbox, LoaderCircle, RotateCcw, TrendingDown, TrendingUp } from "lucide-react";
import type { ReactNode } from "react";
import { Alert, Avatar, Badge, Button, Card, CardContent, EmptyState, Stack, Text, Tile } from "../../src";
import type { Transaction, TransactionKind } from "./types";

const rupees = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });
export const money = (value: number, signed = false) => `${signed && value > 0 ? "+" : ""}${rupees.format(value)}`;
export const compactMoney = (value: number) => value >= 10000000 ? `₹${(value / 10000000).toFixed(2)} Cr` : value >= 100000 ? `₹${(value / 100000).toFixed(2)} L` : money(value);

export function Money({ value, signed = false, kind, large = false }: { value: number; signed?: boolean; kind?: TransactionKind; large?: boolean }) {
  const direction = kind === "income" ? "success" : kind === "expense" ? "danger" : undefined;
  return <Text as="span" type={direction ?? (large ? "heading-3" : "body-bold")} className="tabular-nums whitespace-nowrap">{money(value, signed)}</Text>;
}

export function TransactionTile({ kind, name }: { kind: TransactionKind; name: string }) {
  return <Tile name={name} size="md" icon={kind === "income" ? <ArrowDownLeft width={16} height={16} className="!size-4" strokeWidth={1.25} /> : kind === "expense" ? <ArrowUpRight width={16} height={16} className="!size-4" strokeWidth={1.25} /> : <Inbox width={16} height={16} className="!size-4" strokeWidth={1.25} />} />;
}

export function Trend({ value, down = false }: { value: string; down?: boolean }) {
  return <Badge tone={down ? "danger" : "success"}><span className="typ-body inline-flex items-center gap-1 whitespace-nowrap">{down ? <TrendingDown width={12} height={12} strokeWidth={1.25} /> : <TrendingUp width={12} height={12} strokeWidth={1.25} />}<span className="typ-body">{value}</span></span></Badge>;
}

export function PageState({ state, emptyTitle = "Nothing here yet", emptyText = "Add the first entry to get started.", action, children }: { state: string | null; emptyTitle?: string; emptyText?: string; action?: ReactNode; children: ReactNode }) {
  if (state === "loading") return <Stack gap="lg" role="status"><Stack direction="row" align="center" gap="sm"><LoaderCircle className="animate-spin" /><Text type="body-muted">Loading your finances…</Text></Stack><Card><CardContent><Stack gap="lg"><div className="h-5 w-1/3 rounded bg-stone" /><div className="h-24 rounded bg-stone" /><div className="h-4 w-2/3 rounded bg-stone" /></Stack></CardContent></Card></Stack>;
  if (state === "error") return <EmptyState icon={<AlertCircle />} title="Fincal could not load this screen" description="Your data is unchanged. Check your connection and try again." action={<Button><RotateCcw /> Try again</Button>} />;
  if (state === "empty") return <EmptyState icon={<Inbox />} title={emptyTitle} description={emptyText} action={action} />;
  return <>{state === "offline" ? <Alert tone="warning" icon title="You are offline" className="mb-4">You can keep entering transactions. Prices and attachments will update when you reconnect.</Alert> : null}{children}</>;
}

export function TransactionRows({ items, onOpen, balanceAfter }: { items: Transaction[]; onOpen?: (transaction: Transaction) => void; balanceAfter?: (transaction: Transaction, index: number) => number }) {
  return <Card><CardContent className="p-0"><ul className="divide-y divide-outline">{items.map((transaction, index) => <li key={transaction.id}>
    <button type="button" onClick={() => onOpen?.(transaction)} className="flex w-full min-w-0 items-center gap-3 px-4 py-3 text-left outline-none transition-colors hover:bg-stone focus-visible:bg-stone">
      <TransactionTile kind={transaction.kind} name={transaction.payee} />
      <span className="typ-base flex min-w-0 flex-1 flex-col gap-1"><Text as="span" type="body-bold" truncate>{transaction.payee}</Text><span className="typ-caption flex min-w-0 items-center gap-1.5"><Avatar name={transaction.owner === "arjun" ? "Arjun Mehta" : "Meera Mehta"} size="xs" /><span className="typ-caption truncate">{transaction.date} · {transaction.category} · {transaction.account}</span></span></span>
      <span className="typ-body flex shrink-0 flex-col items-end gap-1"><Money kind={transaction.kind} value={transaction.kind === "expense" ? -transaction.amount : transaction.amount} signed={transaction.kind === "income"} />{balanceAfter ? <Text type="micro" className="tabular-nums">Balance after {money(balanceAfter(transaction, index))}</Text> : null}</span>
    </button>
  </li>)}</ul></CardContent></Card>;
}

export function SectionTitle({ title, description, action }: { title: string; description?: string; action?: ReactNode }) {
  return <Stack direction="row" align="end" justify="between" gap="md" wrap><div><Text as="h3" type="heading-5">{title}</Text>{description ? <Text type="caption">{description}</Text> : null}</div>{action}</Stack>;
}

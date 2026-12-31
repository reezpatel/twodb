import type { ReactElement, ReactNode } from "react";
import type { LucideProps } from "lucide-react";
import type { PeriodBounds, Period } from "./period";

/** Design-only models. Fincal has no production plugin or API yet; these are never imported by one. */
export type PersonId = "all" | "arjun" | "meera";
export type TransactionKind = "expense" | "income" | "transfer";
export type AccountKind = "bank" | "card" | "cash" | "wallet";

export interface Person { id: Exclude<PersonId, "all">; name: string; short: string }
export interface Account {
  id: string;
  name: string;
  institution: string;
  kind: AccountKind;
  owner: Exclude<PersonId, "all">;
  balance: number;
  number: string;
  limit?: number;
  due?: string;
  reconciled?: boolean;
  changed?: boolean;
}
export interface Transaction {
  id: string;
  date: string;
  time: string;
  payee: string;
  category: string;
  account: string;
  owner: Exclude<PersonId, "all">;
  kind: TransactionKind;
  amount: number;
  note?: string;
  tags?: string[];
  attachment?: string;
}
export interface Budget { id: string; name: string; owner: PersonId; limit: number; spent: number; icon: ReactElement<LucideProps>; note: string }
export interface Envelope { id: string; name: string; owner: PersonId; balance: number; monthly: number; icon: ReactElement<LucideProps>; note: string }
export interface Goal { id: string; name: string; owner: PersonId; saved: number; target: number; monthly: number; date: string; icon: ReactNode }
export interface Holding { id: string; name: string; symbol: string; kind: "Shares" | "Mutual fund" | "Deposit"; owner: Exclude<PersonId, "all">; units: number; price: number; value: number; cost: number; change: number; updated: string }
export interface Loan { id: string; name: string; lender: string; owner: Exclude<PersonId, "all">; balance: number; principal: number; rate: number; emi: number; paid: number; end: string }
export interface Suggestion { id: string; title: string; detail: string; amount: number; category: string; account: string; kind: "repeating" | "transfer"; date: string }
export interface Fixture {
  person: PersonId;
  transactions: Transaction[];
  dismissed: string[];
  accepted: string[];
  transactionAdded: boolean;
  reconciled: boolean;
  period: Period;
  range: PeriodBounds;
}

export interface ScreenProps {
  state: string | null;
  dialog: string | null;
  query: URLSearchParams;
  fixture: Fixture;
  update: (change: (fixture: Fixture) => Fixture) => void;
  go: (path: string) => void;
  openDialog: (dialog: string | null) => void;
  toast: (message: string, tone?: "success" | "error" | "info") => void;
  summary: { income: number; spent: number; history: Transaction[] };
}

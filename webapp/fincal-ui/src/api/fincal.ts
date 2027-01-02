// Written by `twodb types`. Do not edit.
import type { Id } from "./client.ts";

/** Can be called from outside. */
export interface Methods {
  "fincal.start": { params: Start; result: Overview; error: never };
  "fincal.report.overview": { params: GetOverview; result: MonthOverview; error: never };
  "fincal.preference.save": { params: SavePreference; result: null; error: never };
  /** Not with an API key. */
  "fincal.setting.save": { params: SaveSetting; result: null; error: never };
  "fincal.account.list": { params: ListAccounts; result: AccountInfo[]; error: never };
  "fincal.account.save": { params: SaveAccount; result: null; error: never };
  /** Not with an API key. */
  "fincal.account.delete": { params: DeleteAccount; result: null; error: never };
  "fincal.account.compare": { params: CompareAccount; result: Comparison; error: never };
  "fincal.account.reconcile": { params: ReconcileAccount; result: AccountInfo; error: never };
  "fincal.transaction.list": { params: ListTransactions; result: TransactionPage; error: never };
  "fincal.transaction.save": { params: SaveTransaction; result: TransactionInfo; error: never };
  "fincal.transaction.change": { params: ChangeTransactions; result: null; error: never };
  "fincal.transaction.delete": { params: DeleteTransactions; result: null; error: never };
  "fincal.transaction.attach": { params: Attach; result: null; error: never };
  "fincal.transaction.field_names": { params: FieldNames; result: string[]; error: never };
  "fincal.transaction.export": { params: Export; result: string; error: never };
  "fincal.category.save": { params: SaveCategory; result: null; error: never };
  "fincal.category.delete": { params: DeleteCategory; result: null; error: never };
  "fincal.payee.suggest": { params: SuggestPayees; result: PayeeRow[]; error: never };
  "fincal.payee.save": { params: SavePayee; result: PayeeRow; error: never };
  "fincal.repeat.list": { params: ListRepeats; result: RepeatInfo[]; error: never };
  "fincal.repeat.save": { params: SaveRepeat; result: null; error: never };
  "fincal.repeat.delete": { params: DeleteRepeat; result: null; error: never };
  "fincal.budget.list": { params: ListBudgets; result: BudgetInfo[]; error: never };
  "fincal.budget.set": { params: SetBudget; result: null; error: never };
  "fincal.envelope.list": { params: ListEnvelopes; result: EnvelopeInfo[]; error: never };
  "fincal.envelope.save": { params: SaveEnvelope; result: null; error: never };
  "fincal.envelope.delete": { params: DeleteEnvelope; result: null; error: never };
  "fincal.envelope.put": { params: PutIntoEnvelope; result: null; error: never };
  "fincal.envelope.history": { params: EnvelopeHistory; result: EnvelopePage; error: never };
  "fincal.goal.list": { params: ListGoals; result: GoalInfo[]; error: never };
  "fincal.goal.save": { params: SaveGoal; result: null; error: never };
  "fincal.goal.delete": { params: DeleteGoal; result: null; error: never };
  "fincal.goal.put": { params: PutIntoGoal; result: null; error: never };
  "fincal.holding.list": { params: ListHoldings; result: HoldingInfo[]; error: never };
  "fincal.holding.get": { params: GetHolding; result: HoldingDetails; error: never };
  "fincal.holding.save": { params: SaveHolding; result: null; error: never };
  "fincal.holding.delete": { params: DeleteHolding; result: null; error: never };
  "fincal.holding.trade": { params: SaveTrade; result: HoldingInfo; error: never };
  "fincal.holding.set_values": { params: SetValues; result: null; error: never };
  "fincal.instrument.search": { params: SearchInstruments; result: InstrumentRow[]; error: never };
  "fincal.instrument.add": { params: AddInstrument; result: InstrumentRow; error: never };
  "fincal.instrument.prices": { params: GetPrices; result: DayPrice[]; error: never };
  "fincal.loan.list": { params: ListLoans; result: LoanInfo[]; error: never };
  "fincal.loan.save": { params: SaveLoan; result: null; error: never };
  "fincal.loan.delete": { params: DeleteLoan; result: null; error: never };
  "fincal.loan.schedule": { params: LoanSchedule; result: LoanMonth[]; error: never };
  "fincal.report.net_worth": { params: GetNetWorth; result: NetWorthDay[]; error: never };
  "fincal.report.spending": { params: GetSpending; result: SpendingCell[]; error: never };
  "fincal.plan.list": { params: ListPlans; result: PlanRow[]; error: never };
  "fincal.plan.save": { params: SavePlan; result: null; error: never };
  "fincal.plan.delete": { params: DeletePlan; result: null; error: never };
  "fincal.plan.calculate": { params: Calculate; result: PlanResult; error: never };
  /** Standalone financial calculators. Inputs use the same integer units as stored rows; `months`, `years`, `rate` and `inflation` are explicit. `name` is one of emi, sip, single, fd, rd, goal, withdrawal, fire, cagr, inflation, card_debt or ppf. */
  "fincal.calculator.calculate": { params: CalculateFinance; result: CalculatorResult; error: never };
  "fincal.suggestion.list": { params: ListSuggestions; result: SuggestionPage; error: never };
  "fincal.suggestion.accept": { params: AcceptSuggestions; result: TransactionInfo[]; error: never };
  "fincal.suggestion.save": { params: SaveSuggestion; result: null; error: never };
  "fincal.suggestion.join": { params: JoinSuggestion; result: null; error: never };
  "fincal.suggestion.dismiss": { params: DismissSuggestions; result: null; error: never };
}

/** Available offline. */
export interface Tables {
  "fincal.account": AccountRow;
  "fincal.reconciliation": ReconciliationRow;
  "fincal.transaction": TransactionRow;
  "fincal.transaction_tag": TransactionTagRow;
  "fincal.transaction_field": TransactionFieldRow;
  "fincal.transaction_file": TransactionFileRow;
  "fincal.category": CategoryRow;
  "fincal.payee": PayeeRow;
  "fincal.repeat": RepeatRow;
  "fincal.budget": BudgetRow;
  "fincal.envelope": EnvelopeRow;
  "fincal.envelope_entry": EnvelopeEntryRow;
  "fincal.goal": GoalRow;
  "fincal.goal_entry": GoalEntryRow;
  "fincal.instrument": InstrumentRow;
  "fincal.holding": HoldingRow;
  "fincal.trade": TradeRow;
  "fincal.holding_value": HoldingValueRow;
  "fincal.loan": LoanRow;
  "fincal.net_worth": NetWorthRow;
  "fincal.plan": PlanRow;
  "fincal.suggestion": SuggestionRow;
  "fincal.preference": PreferenceRow;
  "fincal.setting": SettingRow;
  "fincal.export": ExportRow;
}

export type AcceptSuggestions = {
  ids: Id<"SuggestionRow">[];
};

export type AccountInfo = {
  account: AccountRow;
  balance: number;
  changed_since: string | null;
  difference: number | null;
  due: (CardDue | null);
  last_reconciled: (ReconciliationRow | null);
};

export type AccountRow = {
  archived: boolean;
  color: string;
  credit_limit: number | null;
  due_day: number | null;
  /** Whose it is, as the household calls them. Only for showing; empty shows nobody. */
  holder: string | null;
  id: Id<"AccountRow">;
  in_net_worth: boolean;
  institution: string;
  /** bank, card, cash, wallet, other */
  kind: string;
  name: string;
  opened_on: string;
  opening: number;
  owner_id: Id<"User">;
  place: string;
  statement_day: number | null;
};

export type AccountRowInput = {
  archived: boolean;
  color: string;
  credit_limit?: number | null;
  due_day?: number | null;
  /** Whose it is, as the household calls them. Only for showing; empty shows nobody. */
  holder?: string | null;
  id: Id<"AccountRow">;
  in_net_worth: boolean;
  institution: string;
  /** bank, card, cash, wallet, other */
  kind: string;
  name: string;
  opened_on: string;
  opening: number;
  owner_id: Id<"User">;
  place: string;
  statement_day?: number | null;
};

export type AddInstrument = {
  code: string;
  source: string;
};

export type Attach = {
  file: TransactionFileRowInput;
  remove: boolean;
};

export type BigExpense = {
  amount: number;
  in_years: number;
  name: string;
};

export type BudgetInfo = {
  budget: BudgetRow;
  spent: number;
};

/** A household budget. The `owner_id` column is retained for wire/schema stability, but must be `None`: first-release budgets deliberately have no personal variant. */
export type BudgetRow = {
  amount: number;
  category_id: Id<"CategoryRow">;
  id: Id<"BudgetRow">;
  owner_id: Id<"User"> | null;
  since: string;
};

export type Calculate = {
  input: PlanInputInput;
};

/** Standalone financial calculators. Inputs use the same integer units as stored rows; `months`, `years`, `rate` and `inflation` are explicit. `name` is one of emi, sip, single, fd, rd, goal, withdrawal, fire, cagr, inflation, card_debt or ppf. */
export type CalculateFinance = {
  input: CalculatorInput;
  name: string;
};

export type CalculatorInput = {
  age: number;
  annual: number;
  current: number;
  extra: number;
  inflation: number;
  live_until: number;
  monthly: number;
  months: number;
  principal: number;
  rate: number;
  retire_at: number;
  step_up: number;
  target: number;
  times: number;
  years: number;
};

export type CalculatorResult = {
  /** The primary answer: EMI, required saving, future value, corpus, or adjusted value. */
  amount: number;
  interest: number;
  months: number | null;
  total: number;
  years: CalculatorYear[];
};

export type CalculatorYear = {
  interest: number;
  invested: number;
  value: number;
  year: number;
};

export type CardDue = {
  amount: number;
  day: string;
};

export type CategoryRow = {
  archived: boolean;
  color: string;
  id: Id<"CategoryRow">;
  inside: Id<"CategoryRow"> | null;
  kind: string;
  name: string;
  place: string;
};

export type CategoryRowInput = {
  archived: boolean;
  color: string;
  id: Id<"CategoryRow">;
  inside?: Id<"CategoryRow"> | null;
  kind: string;
  name: string;
  place: string;
};

export type Cause = ({
  MissingRepeat: {
    day: string;
    repeat: RepeatRow;
  };
} | {
  Waiting: {
    suggestion: SuggestionRow;
  };
} | {
  Twice: {
    first: TransactionInfo;
    second: TransactionInfo;
  };
} | {
  WrongWay: {
    transaction: TransactionInfo;
  };
} | {
  Typo: {
    amount: number;
    transaction: TransactionInfo;
  };
} | {
  NearDay: {
    transaction: TransactionInfo;
  };
});

export type ChangeTransactions = {
  add_tag?: string | null;
  category?: Id<"CategoryRow"> | null;
  envelope?: Id<"EnvelopeRow"> | null;
  ids: Id<"TransactionRow">[];
  remove_tag?: string | null;
};

export type CompareAccount = {
  balance: number;
  day: string;
  id: Id<"AccountRow">;
};

export type Comparison = {
  causes: Cause[];
  changed_before: number;
  difference: number;
  last: (ReconciliationRow | null);
};

export type DayPrice = {
  day: string;
  price: number;
};

export type DeleteAccount = {
  id: Id<"AccountRow">;
};

export type DeleteCategory = {
  id: Id<"CategoryRow">;
  instead?: Id<"CategoryRow"> | null;
};

export type DeleteEnvelope = {
  id: Id<"EnvelopeRow">;
};

export type DeleteGoal = {
  id: Id<"GoalRow">;
};

export type DeleteHolding = {
  id: Id<"HoldingRow">;
};

export type DeleteLoan = {
  id: Id<"LoanRow">;
};

export type DeletePlan = {
  id: Id<"PlanRow">;
};

export type DeleteRepeat = {
  id: Id<"RepeatRow">;
};

export type DeleteTransactions = {
  ids: Id<"TransactionRow">[];
};

export type Deposit = {
  amount: number;
  ends_on: string;
  rate: number;
  starts_on: string;
  /** 1, 2, 4 or 12; zero pays interest out instead of compounding it. */
  times: number;
};

export type DismissSuggestions = {
  back: boolean;
  ids: Id<"SuggestionRow">[];
};

export type EnvelopeEntryRow = {
  amount: number;
  by_user: Id<"User"> | null;
  day: string;
  envelope_id: Id<"EnvelopeRow">;
  id: Id<"EnvelopeEntryRow">;
  note: string;
  other_id: Id<"EnvelopeRow"> | null;
};

export type EnvelopeHistory = {
  after?: string | null;
  count: number;
  id: Id<"EnvelopeRow">;
};

export type EnvelopeInfo = {
  envelope: EnvelopeRow;
  left: number;
  put_in: number;
  spent: number;
};

export type EnvelopePage = {
  entries: EnvelopeEntryRow[];
  next: string | null;
  transactions: TransactionInfo[];
};

export type EnvelopeRow = {
  archived: boolean;
  color: string;
  id: Id<"EnvelopeRow">;
  monthly: number | null;
  name: string;
  owner_id: Id<"User"> | null;
  place: string;
  target: number | null;
};

export type EnvelopeRowInput = {
  archived: boolean;
  color: string;
  id: Id<"EnvelopeRow">;
  monthly?: number | null;
  name: string;
  owner_id?: Id<"User"> | null;
  place: string;
  target?: number | null;
};

export type Export = {
  filter: Filter;
  format: string;
};

export type ExportRow = {
  created_at: number;
  file: Id<"File">;
  format: string;
  id: Id<"ExportRow">;
  owner_id: Id<"User">;
};

export type FieldFilter = {
  name: string;
  value?: string | null;
};

export type FieldNames = {
  text: string;
};

export type Filter = {
  accounts: Id<"AccountRow">[];
  categories: Id<"CategoryRow">[];
  envelope?: Id<"EnvelopeRow"> | null;
  field?: (FieldFilter | null);
  first_day?: string | null;
  kinds: string[];
  last_day?: string | null;
  least?: number | null;
  loan?: Id<"LoanRow"> | null;
  most?: number | null;
  payee?: Id<"PayeeRow"> | null;
  tags: string[];
  text?: string | null;
  with_files: boolean;
  without_category: boolean;
};

export type FinanceInput = {
  age: number;
  big_expenses: BigExpense[];
  inflation: number;
  legacy: number;
  live_until: number;
  monthly_spending: number;
  retire_at: number;
  return_after: number;
  return_before: number;
  savings: number | null;
  step_up: number;
  step_years: number;
};

export type FinanceInputInput = {
  age: number;
  big_expenses: BigExpense[];
  inflation: number;
  legacy: number;
  live_until: number;
  monthly_spending: number;
  retire_at: number;
  return_after: number;
  return_before: number;
  savings?: number | null;
  step_up: number;
  step_years: number;
};

export type GetHolding = {
  id: Id<"HoldingRow">;
};

export type GetNetWorth = {
  first_day: string;
  last_day: string;
  who: Who;
};

export type GetOverview = {
  month: string;
  who: Who;
};

export type GetPrices = {
  first_day: string;
  id: Id<"InstrumentRow">;
  last_day: string;
};

export type GetSpending = {
  first_month: string;
  last_month: string;
  who: Who;
};

export type GoalEntryRow = {
  amount: number;
  by_user: Id<"User"> | null;
  day: string;
  goal_id: Id<"GoalRow">;
  id: Id<"GoalEntryRow">;
  note: string;
};

export type GoalEntryRowInput = {
  amount: number;
  by_user?: Id<"User"> | null;
  day: string;
  goal_id: Id<"GoalRow">;
  id: Id<"GoalEntryRow">;
  note: string;
};

export type GoalInfo = {
  entries: GoalEntryRow[];
  goal: GoalRow;
  invested: number;
  monthly_needed: number | null;
  saved: number;
};

export type GoalRow = {
  archived: boolean;
  color: string;
  due_on: string | null;
  id: Id<"GoalRow">;
  name: string;
  note: string;
  owner_id: Id<"User"> | null;
  place: string;
  target: number;
};

export type GoalRowInput = {
  archived: boolean;
  color: string;
  due_on?: string | null;
  id: Id<"GoalRow">;
  name: string;
  note: string;
  owner_id?: Id<"User"> | null;
  place: string;
  target: number;
};

export type HoldingDetails = {
  info: HoldingInfo;
  trades: TradeRow[];
  values: HoldingValueRow[];
};

export type HoldingInfo = {
  at_the_end: number | null;
  average: number;
  change: number;
  holding: HoldingRow;
  instrument: (InstrumentRow | null);
  invested: number;
  quantity: number;
  received: number;
  value: number;
  value_on: string | null;
  yearly: number | null;
};

export type HoldingRow = {
  archived: boolean;
  deposit: (Deposit | null);
  goal_id: Id<"GoalRow"> | null;
  id: Id<"HoldingRow">;
  institution: string;
  instrument_id: Id<"InstrumentRow"> | null;
  kind: string;
  name: string;
  note: string;
  owner_id: Id<"User">;
  place: string;
  retirement: boolean;
};

export type HoldingRowInput = {
  archived: boolean;
  deposit: (Deposit | null);
  goal_id?: Id<"GoalRow"> | null;
  id: Id<"HoldingRow">;
  institution: string;
  instrument_id?: Id<"InstrumentRow"> | null;
  kind: string;
  name: string;
  note: string;
  owner_id: Id<"User">;
  place: string;
  retirement: boolean;
};

export type HoldingValueRow = {
  day: string;
  holding_id: Id<"HoldingRow">;
  value: number;
};

/** An instrument used by a workspace holding. Maintained only by the server. */
export type InstrumentRow = {
  before: number | null;
  code: string;
  id: Id<"InstrumentRow">;
  isin: string | null;
  name: string;
  price: number | null;
  price_on: string | null;
  source: string;
};

export type JoinSuggestion = {
  id: Id<"SuggestionRow">;
  transaction: Id<"TransactionRow">;
};

export type KindValue = {
  kind: string;
  value: number;
};

export type ListAccounts = {
  archived: boolean;
  who: Who;
};

export type ListBudgets = {
  month: string;
  who: Who;
};

export type ListEnvelopes = {
  archived: boolean;
};

export type ListGoals = {
  archived: boolean;
};

export type ListHoldings = {
  archived: boolean;
  who: Who;
};

export type ListLoans = {
  who: Who;
};

export type ListPlans = Record<string, never>;

export type ListRepeats = Record<string, never>;

export type ListSuggestions = {
  after?: string | null;
  count: number;
  state: string;
};

export type ListTransactions = {
  after?: string | null;
  count: number;
  filter: Filter;
};

export type LoanInfo = {
  free_on: string | null;
  interest_left: number | null;
  interest_paid: number;
  loan: LoanRow;
  owed: number;
  paid: number;
};

export type LoanMonth = {
  interest: number;
  month: string;
  owed: number;
  principal: number;
};

export type LoanRow = {
  amount: number;
  archived: boolean;
  balance: number;
  balance_on: string;
  due_day: number;
  emi: number;
  ends_on: string | null;
  id: Id<"LoanRow">;
  kind: string;
  lender: string;
  name: string;
  note: string;
  owner_id: Id<"User">;
  rate: number;
};

export type LoanRowInput = {
  amount: number;
  archived: boolean;
  balance: number;
  balance_on: string;
  due_day: number;
  emi: number;
  ends_on?: string | null;
  id: Id<"LoanRow">;
  kind: string;
  lender: string;
  name: string;
  note: string;
  owner_id: Id<"User">;
  rate: number;
};

export type LoanSchedule = {
  extra: number;
  id: Id<"LoanRow">;
  once: number;
};

export type MonthOverview = {
  budgets: BudgetInfo[];
  income: number;
  latest: TransactionInfo[];
  net_worth: number;
  spent: number;
  upcoming: Upcoming[];
};

export type NetWorthDay = {
  cards: number;
  cash: number;
  day: string;
  holdings: KindValue[];
  loans: number;
  total: number;
};

/** A server-maintained historical projection. Clients may read but never change it. */
export type NetWorthRow = {
  cards: number;
  cash: number;
  day: string;
  holdings: KindValue[];
  id: Id<"NetWorthRow">;
  loans: number;
  owner_id: Id<"User">;
};

export type Overview = {
  accounts: AccountInfo[];
  categories: CategoryRow[];
  /** First financial day known on this device; lifetime reports start here. */
  earliest_day: string | null;
  envelopes: EnvelopeInfo[];
  preference: (PreferenceRow | null);
  setting: (SettingRow | null);
  waiting: number;
};

export type PayeeRow = {
  category_id: Id<"CategoryRow"> | null;
  id: Id<"PayeeRow">;
  name: string;
};

export type PlanInput = ({
  Retirement: {
    input: RetirementInput;
  };
} | {
  Finance: {
    input: FinanceInput;
  };
});

export type PlanInputInput = ({
  Retirement: {
    input: RetirementInputInput;
  };
} | {
  Finance: {
    input: FinanceInputInput;
  };
});

export type PlanResult = {
  expected: number;
  gone_at: number | null;
  monthly_saving: number;
  needed: number;
  years: PlanYear[];
};

export type PlanRow = {
  edited_at: number;
  id: Id<"PlanRow">;
  input: (PlanInput | null);
  name: string;
  owner_id: Id<"User"> | null;
  place: string;
};

export type PlanRowInput = {
  edited_at: number;
  id: Id<"PlanRow">;
  input: (PlanInputInput | null);
  name: string;
  owner_id?: Id<"User"> | null;
  place: string;
};

export type PlanYear = {
  age: number;
  balance: number;
  big_expenses: number;
  real_balance: number;
  saved: number;
  spent: number;
  year: number;
};

export type PreferenceRow = {
  default_account: Id<"AccountRow"> | null;
  id: Id<"PreferenceRow">;
  notify_budgets: boolean;
  notify_dues: boolean;
  notify_suggestions: boolean;
  owner_id: Id<"User">;
  time_zone: string;
  view: string;
};

export type PreferenceRowInput = {
  default_account?: Id<"AccountRow"> | null;
  id: Id<"PreferenceRow">;
  notify_budgets: boolean;
  notify_dues: boolean;
  notify_suggestions: boolean;
  owner_id: Id<"User">;
  time_zone: string;
  view: string;
};

export type PutIntoEnvelope = {
  amount: number;
  day: string;
  id: Id<"EnvelopeRow">;
  note: string;
  to?: Id<"EnvelopeRow"> | null;
};

export type PutIntoGoal = {
  entry: GoalEntryRowInput;
  remove: boolean;
};

export type ReconcileAccount = {
  correct: boolean;
  reconciliation: ReconciliationRow;
};

export type ReconciliationRow = {
  account_id: Id<"AccountRow">;
  balance: number;
  day: string;
  /** The bank balance less Fincal's balance on this day at reconciliation time. */
  difference: number;
};

export type RepeatInfo = {
  next: string | null;
  repeat: RepeatRow;
};

export type RepeatRow = {
  account_id: Id<"AccountRow">;
  amount: number;
  automatic: boolean;
  category_id: Id<"CategoryRow"> | null;
  ends_on: string | null;
  envelope_id: Id<"EnvelopeRow"> | null;
  holding_id: Id<"HoldingRow"> | null;
  id: Id<"RepeatRow">;
  kind: string;
  loan_id: Id<"LoanRow"> | null;
  method: string;
  name: string;
  paused: boolean;
  payee_id: Id<"PayeeRow"> | null;
  /** RFC 5545 RRULE without a leading RRULE:. */
  repeats: string;
  starts_on: string;
  to_account_id: Id<"AccountRow"> | null;
};

export type RepeatRowInput = {
  account_id: Id<"AccountRow">;
  amount: number;
  automatic: boolean;
  category_id?: Id<"CategoryRow"> | null;
  ends_on?: string | null;
  envelope_id?: Id<"EnvelopeRow"> | null;
  holding_id?: Id<"HoldingRow"> | null;
  id: Id<"RepeatRow">;
  kind: string;
  loan_id?: Id<"LoanRow"> | null;
  method: string;
  name: string;
  paused: boolean;
  payee_id?: Id<"PayeeRow"> | null;
  /** RFC 5545 RRULE without a leading RRULE:. */
  repeats: string;
  starts_on: string;
  to_account_id?: Id<"AccountRow"> | null;
};

export type RetirementInput = {
  age: number;
  inflation: number;
  live_until: number;
  monthly_saving: number;
  monthly_spending: number;
  retire_at: number;
  return_after: number;
  return_before: number;
  savings: number | null;
  step_up: number;
};

export type RetirementInputInput = {
  age: number;
  inflation: number;
  live_until: number;
  monthly_saving: number;
  monthly_spending: number;
  retire_at: number;
  return_after: number;
  return_before: number;
  savings?: number | null;
  step_up: number;
};

export type SaveAccount = {
  account: AccountRowInput;
};

export type SaveCategory = {
  category: CategoryRowInput;
};

export type SaveEnvelope = {
  envelope: EnvelopeRowInput;
};

export type SaveGoal = {
  goal: GoalRowInput;
};

export type SaveHolding = {
  holding: HoldingRowInput;
};

export type SaveLoan = {
  loan: LoanRowInput;
  pay_from?: Id<"AccountRow"> | null;
};

export type SavePayee = {
  category?: Id<"CategoryRow"> | null;
  id: Id<"PayeeRow">;
  name: string;
};

export type SavePlan = {
  plan: PlanRowInput;
};

export type SavePreference = {
  preference: PreferenceRowInput;
};

export type SaveRepeat = {
  repeat: RepeatRowInput;
};

export type SaveSetting = {
  setting: SettingRowInput;
};

export type SaveSuggestion = {
  suggestion: SuggestionRowInput;
};

export type SaveTrade = {
  account?: Id<"AccountRow"> | null;
  remove: boolean;
  trade: TradeRow;
};

export type SaveTransaction = {
  fields: TransactionFieldRow[];
  payee?: string | null;
  tags: string[];
  transaction: TransactionRowInput;
};

export type SearchInstruments = {
  kind?: string | null;
  text: string;
};

export type SetBudget = {
  amount: number;
  category: Id<"CategoryRow">;
  since: string;
  who: Who;
};

export type SetValues = {
  values: HoldingValueRow[];
};

export type SettingRow = {
  id: Id<"SettingRow">;
  net_worth_target: number | null;
};

export type SettingRowInput = {
  id: Id<"SettingRow">;
  net_worth_target?: number | null;
};

export type SpendingCell = {
  amount: number;
  category: Id<"CategoryRow"> | null;
  kind: string;
  month: string;
};

export type Start = Record<string, never>;

export type SuggestPayees = {
  text: string;
};

export type SuggestionInfo = {
  like: TransactionInfo[];
  suggestion: SuggestionRow;
};

export type SuggestionPage = {
  next: string | null;
  suggestions: SuggestionInfo[];
  /** Exact number in this state for the current user, including rows beyond this page. */
  total: number;
};

export type SuggestionRow = {
  account_id: Id<"AccountRow">;
  amount: number;
  category_id: Id<"CategoryRow"> | null;
  created_at: number;
  day: string;
  id: Id<"SuggestionRow">;
  kind: string;
  method: string;
  owner_id: Id<"User">;
  payee: string;
  source: string;
  source_id: string;
  state: string;
  to_account_id: Id<"AccountRow"> | null;
  transaction_id: Id<"TransactionRow"> | null;
};

export type SuggestionRowInput = {
  account_id: Id<"AccountRow">;
  amount: number;
  category_id?: Id<"CategoryRow"> | null;
  created_at: number;
  day: string;
  id: Id<"SuggestionRow">;
  kind: string;
  method: string;
  owner_id: Id<"User">;
  payee: string;
  source: string;
  source_id: string;
  state: string;
  to_account_id?: Id<"AccountRow"> | null;
  transaction_id?: Id<"TransactionRow"> | null;
};

export type TradeRow = {
  amount: number;
  day: string;
  fees: number;
  holding_id: Id<"HoldingRow">;
  id: Id<"TradeRow">;
  /** buy, sell, bonus, split, dividend, payment, withdrawal, interest */
  kind: string;
  note: string;
  price: number;
  quantity: number;
};

export type TransactionFieldRow = {
  id: Id<"TransactionFieldRow">;
  name: string;
  place: string;
  transaction_id: Id<"TransactionRow">;
  value: string;
};

export type TransactionFileRow = {
  file: Id<"File"> | null;
  id: Id<"TransactionFileRow">;
  kind: string;
  name: string;
  size: number;
  transaction_id: Id<"TransactionRow">;
};

export type TransactionFileRowInput = {
  file?: Id<"File"> | null;
  id: Id<"TransactionFileRow">;
  kind: string;
  name: string;
  size: number;
  transaction_id: Id<"TransactionRow">;
};

export type TransactionInfo = {
  fields: TransactionFieldRow[];
  files: TransactionFileRow[];
  payee: string;
  tags: string[];
  transaction: TransactionRow;
};

export type TransactionPage = {
  income: number;
  next: string | null;
  spent: number;
  transactions: TransactionInfo[];
};

export type TransactionRow = {
  accepted: boolean;
  account_id: Id<"AccountRow">;
  amount: number;
  category_id: Id<"CategoryRow"> | null;
  created_at: number;
  day: string;
  edited_at: number;
  envelope_id: Id<"EnvelopeRow"> | null;
  holding_id: Id<"HoldingRow"> | null;
  id: Id<"TransactionRow">;
  /** expense, income, transfer */
  kind: string;
  loan_id: Id<"LoanRow"> | null;
  method: string;
  note: string;
  payee_id: Id<"PayeeRow"> | null;
  reference: string | null;
  repeat_id: Id<"RepeatRow"> | null;
  to_account_id: Id<"AccountRow"> | null;
};

export type TransactionRowInput = {
  accepted: boolean;
  account_id: Id<"AccountRow">;
  amount: number;
  category_id?: Id<"CategoryRow"> | null;
  created_at: number;
  day: string;
  edited_at: number;
  envelope_id?: Id<"EnvelopeRow"> | null;
  holding_id?: Id<"HoldingRow"> | null;
  id: Id<"TransactionRow">;
  /** expense, income, transfer */
  kind: string;
  loan_id?: Id<"LoanRow"> | null;
  method: string;
  note: string;
  payee_id?: Id<"PayeeRow"> | null;
  reference?: string | null;
  repeat_id?: Id<"RepeatRow"> | null;
  to_account_id?: Id<"AccountRow"> | null;
};

export type TransactionTagRow = {
  tag: string;
  transaction_id: Id<"TransactionRow">;
};

export type Upcoming = {
  amount: number;
  day: string;
  id: string;
  kind: string;
  name: string;
};

export type Who = ("Household" | {
  Person: {
    user: Id<"User">;
  };
});

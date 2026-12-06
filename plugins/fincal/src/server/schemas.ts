import { Schema } from "effect";

// ---------------------------------------------------------------------------
// Request schemas (effect `Schema`), mirroring apps/fincal/src/routes/schemas.ts.
// Query-string values used to arrive as strings (`z.coerce`); the RPC payload is JSON, so numbers are numbers.
// ---------------------------------------------------------------------------

export const ACCOUNT_TYPES = ["bank", "cash", "upi", "credit_card", "wallet", "other"] as const;
export const TXN_KINDS = ["expense", "income", "transfer"] as const;
export const ASSET_CLASSES = [
  "stock",
  "mutual_fund",
  "etf",
  "gold",
  "silver",
  "platinum",
  "fd",
  "rd",
  "ppf",
  "epf",
  "nps",
  "bond",
  "crypto",
  "real_estate",
  "other",
] as const;
export const LIABILITY_KINDS = ["home_loan", "car_loan", "personal_loan", "education_loan", "credit_card", "other"] as const;
export const PAY_METHODS = ["upi", "card", "cash", "netbanking", "cheque", "auto_debit", "other"] as const;

export const Id = Schema.String.pipe(Schema.minLength(1), Schema.maxLength(128));
export const SpaceId = Schema.String.pipe(Schema.minLength(1), Schema.maxLength(128));
const SpaceIdInput = Schema.Struct({ spaceId: SpaceId });
export const IsoDate = Schema.String.pipe(Schema.pattern(/^\d{4}-\d{2}-\d{2}$/));
const Month = Schema.String.pipe(Schema.pattern(/^\d{4}-\d{2}$/));
/** Accepts a number or a numeric string (form/CSV inputs), as the legacy `z.coerce.number()` did. */
export const Money = Schema.Union(Schema.Number, Schema.NumberFromString);
const Positive = Money.pipe(Schema.greaterThan(0));
const NonNegative = Money.pipe(Schema.greaterThanOrEqualTo(0));
const Color = Schema.String.pipe(Schema.pattern(/^#[0-9a-fA-F]{6}$/));
const Day = Schema.Number.pipe(Schema.int(), Schema.between(1, 31));
const Percent = Schema.Number.pipe(Schema.greaterThanOrEqualTo(0), Schema.lessThanOrEqualTo(100));
const Note = Schema.String.pipe(Schema.maxLength(2000));

export const AccountShape = Schema.Struct({
  name: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(80)),
  type: Schema.Literal(...ACCOUNT_TYPES),
  institution: Schema.optional(Schema.NullOr(Schema.String.pipe(Schema.maxLength(80)))),
  openingBalance: Schema.optional(Money),
  creditLimit: Schema.optional(Schema.NullOr(Money)),
  statementDay: Schema.optional(Schema.NullOr(Day)),
  dueDay: Schema.optional(Schema.NullOr(Day)),
  color: Schema.optional(Color),
  includeInNetworth: Schema.optional(Schema.Boolean),
});
export const CategoryShape = Schema.Struct({
  name: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(60)),
  kind: Schema.Literal("expense", "income"),
  color: Schema.optional(Color),
});
export const EnvelopeShape = Schema.Struct({
  name: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(80)),
  color: Schema.optional(Color),
  target: Schema.optional(Schema.NullOr(Money)),
  monthlyFill: Schema.optional(Schema.NullOr(Money)),
});
export const GoalShape = Schema.Struct({
  name: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(80)),
  kind: Schema.optional(Schema.Literal("savings", "retirement", "emergency", "other")),
  targetAmount: Positive,
  targetDate: Schema.optional(Schema.NullOr(IsoDate)),
  color: Schema.optional(Color),
  note: Schema.optional(Schema.NullOr(Note)),
});
export const HoldingShape = Schema.Struct({
  assetClass: Schema.Literal(...ASSET_CLASSES),
  name: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(120)),
  symbol: Schema.optional(Schema.NullOr(Schema.String.pipe(Schema.maxLength(40)))),
  institution: Schema.optional(Schema.NullOr(Schema.String.pipe(Schema.maxLength(80)))),
  quantity: Schema.optional(Money),
  avgCost: Schema.optional(Money),
  currentPrice: Schema.optional(Schema.NullOr(Money)),
  principal: Schema.optional(Schema.NullOr(Money)),
  currentValue: Schema.optional(Schema.NullOr(Money)),
  interestRate: Schema.optional(Schema.NullOr(Money)),
  compounding: Schema.optional(Schema.Number.pipe(Schema.int(), Schema.between(1, 365))),
  installment: Schema.optional(Schema.NullOr(Money)),
  startDate: Schema.optional(Schema.NullOr(IsoDate)),
  maturityDate: Schema.optional(Schema.NullOr(IsoDate)),
  unit: Schema.optional(Schema.NullOr(Schema.String.pipe(Schema.maxLength(20)))),
  retirement: Schema.optional(Schema.Boolean),
  note: Schema.optional(Schema.NullOr(Note)),
});
export const LiabilityShape = Schema.Struct({
  name: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(120)),
  kind: Schema.optional(Schema.Literal(...LIABILITY_KINDS)),
  principal: Schema.optional(Money),
  outstanding: Schema.optional(Money),
  interestRate: Schema.optional(Schema.NullOr(Money)),
  emi: Schema.optional(Schema.NullOr(Money)),
  startDate: Schema.optional(Schema.NullOr(IsoDate)),
  endDate: Schema.optional(Schema.NullOr(IsoDate)),
  note: Schema.optional(Schema.NullOr(Note)),
});
export const TxnShape = Schema.Struct({
  accountId: Id,
  kind: Schema.Literal(...TXN_KINDS),
  amount: Positive,
  date: IsoDate,
  categoryId: Schema.optional(Schema.NullOr(Id)),
  toAccountId: Schema.optional(Schema.NullOr(Id)),
  payee: Schema.optional(Schema.NullOr(Schema.String.pipe(Schema.maxLength(120)))),
  note: Schema.optional(Schema.NullOr(Schema.String.pipe(Schema.maxLength(1000)))),
  method: Schema.optional(Schema.NullOr(Schema.Literal(...PAY_METHODS))),
  tags: Schema.optional(Schema.Array(Schema.String.pipe(Schema.minLength(1), Schema.maxLength(30))).pipe(Schema.maxItems(20))),
  envelopeId: Schema.optional(Schema.NullOr(Id)),
});

// Compound inputs ------------------------------------------------------------------------------

/** PATCH-style input: `id` plus any subset of the create shape (plus `archived` on archivable tables). */
/**
 * PATCH-style input: `id` plus any subset of the create shape. Built with `Schema.partial` (effect constructs the
 * optional parsers itself); `Schema.optional(field)` on an already-refined field produces a broken parser at runtime.
 * `archived` is added on archivable tables. The result is typed as a struct of `id` + optional fields.
 */
const partialInput = <A, I>(
  shape: Schema.Schema<A, I>,
  extra: Record<string, any> = {},
): Schema.Schema<{ readonly id: string } & Partial<A>, { readonly id: string } & Partial<I>> =>
  // built with `Schema.partial` (effect constructs the optional parsers itself); `Schema.optional(field)` on an
  // already-refined field produces a broken parser at runtime. The cast only names the type `extend` already has.
  Schema.extend(Schema.extend(Schema.Struct({ id: Id }), Schema.partial(shape as Schema.Schema<A, I, never>)), Schema.Struct(extra)) as any;

/** A three-letter ISO currency code, upper-cased on the way in. */
const Currency = Schema.transform(Schema.String.pipe(Schema.length(3)), Schema.Uppercase, { strict: true, decode: (s) => s.toUpperCase(), encode: (s) => s });

export const CreateAccountInput = Schema.extend(SpaceIdInput, AccountShape);
export const UpdateAccountInput = partialInput(AccountShape, { archived: Schema.optional(Schema.Boolean) });
export const CreateCategoryInput = Schema.extend(SpaceIdInput, CategoryShape);
export const UpdateCategoryInput = partialInput(CategoryShape);
export const CreateEnvelopeInput = Schema.extend(SpaceIdInput, EnvelopeShape);
export const UpdateEnvelopeInput = partialInput(EnvelopeShape, { archived: Schema.optional(Schema.Boolean) });
export const CreateGoalInput = Schema.extend(SpaceIdInput, GoalShape);
export const UpdateGoalInput = partialInput(GoalShape, { archived: Schema.optional(Schema.Boolean) });
export const CreateHoldingInput = Schema.extend(SpaceIdInput, HoldingShape);
export const UpdateHoldingInput = partialInput(HoldingShape, { archived: Schema.optional(Schema.Boolean) });
export const CreateLiabilityInput = Schema.extend(SpaceIdInput, LiabilityShape);
export const UpdateLiabilityInput = partialInput(LiabilityShape, { archived: Schema.optional(Schema.Boolean) });
export const CreateTxnInput = Schema.extend(SpaceIdInput, TxnShape);
export const UpdateTxnInput = partialInput(TxnShape);

export const ListAccountsInput = Schema.Struct({ spaceId: SpaceId, includeArchived: Schema.optional(Schema.Boolean) });
export const ListCategoriesInput = Schema.Struct({ spaceId: SpaceId, kind: Schema.optional(Schema.Literal("expense", "income")) });
export const ListEnvelopesInput = Schema.Struct({ spaceId: SpaceId, includeArchived: Schema.optional(Schema.Boolean) });
export const ListGoalsInput = Schema.Struct({ spaceId: SpaceId, includeArchived: Schema.optional(Schema.Boolean) });
export const ListHoldingsInput = Schema.Struct({
  spaceId: SpaceId,
  assetClass: Schema.optional(Schema.String),
  includeArchived: Schema.optional(Schema.Boolean),
});
export const ListLiabilitiesInput = Schema.Struct({ spaceId: SpaceId, includeArchived: Schema.optional(Schema.Boolean) });
export const SpaceOnlyInput = SpaceIdInput;
export const IdInput = Schema.Struct({ id: Id });
export const MonthInput = Schema.Struct({ spaceId: SpaceId, month: Schema.optional(Month) });

export const ListTransactionsInput = Schema.Struct({
  spaceId: SpaceId,
  from: Schema.optional(IsoDate),
  to: Schema.optional(IsoDate),
  accountId: Schema.optional(Id),
  categoryId: Schema.optional(Id),
  envelopeId: Schema.optional(Id),
  kind: Schema.optional(Schema.Literal(...TXN_KINDS)),
  method: Schema.optional(Schema.Literal(...PAY_METHODS)),
  tag: Schema.optional(Schema.String),
  q: Schema.optional(Schema.String),
  limit: Schema.optional(Schema.Number.pipe(Schema.int(), Schema.between(1, 1000))),
  offset: Schema.optional(Schema.Number.pipe(Schema.int(), Schema.greaterThanOrEqualTo(0))),
});

export const ContributeInput = Schema.Struct({
  id: Id,
  /** Positive adds, negative withdraws; never 0. */
  amount: Money.pipe(Schema.filter((n) => n !== 0 || "amount must not be 0")),
  date: Schema.optional(IsoDate),
  note: Schema.optional(Schema.String.pipe(Schema.maxLength(200))),
});
export const TransferEnvelopesInput = Schema.Struct({
  spaceId: SpaceId,
  fromId: Id,
  toId: Id,
  amount: Positive,
  note: Schema.optional(Schema.String.pipe(Schema.maxLength(200))),
});
export const SetBudgetInput = Schema.Struct({ spaceId: SpaceId, categoryId: Id, amount: NonNegative });
export const UpdatePricesInput = Schema.Struct({
  spaceId: SpaceId,
  prices: Schema.Array(Schema.Struct({ id: Id, price: NonNegative })).pipe(Schema.minItems(1), Schema.maxItems(500)),
});
export const TradeInput = Schema.Struct({
  id: Id,
  side: Schema.Literal("buy", "sell"),
  quantity: Positive,
  price: NonNegative,
  fees: Schema.optional(NonNegative),
  date: Schema.optional(IsoDate),
});
export const UpdateSettingsInput = Schema.Struct({
  spaceId: SpaceId,
  currency: Schema.optional(Currency),
  networthTarget: Schema.optional(Schema.NullOr(Money)),
});
export const AnalyticsInput = Schema.Struct({ spaceId: SpaceId, from: Schema.optional(IsoDate), to: Schema.optional(IsoDate) });

export const RetirementInput = Schema.Struct({
  spaceId: SpaceId,
  currentAge: Schema.optional(Schema.Number.pipe(Schema.int(), Schema.between(14, 100))),
  retirementAge: Schema.optional(Schema.Number.pipe(Schema.int(), Schema.between(15, 100))),
  lifeExpectancy: Schema.optional(Schema.Number.pipe(Schema.int(), Schema.between(16, 120))),
  monthlyExpense: Schema.optional(NonNegative),
  inflation: Schema.optional(Schema.Number.pipe(Schema.between(0, 30))),
  preReturn: Schema.optional(Schema.Number.pipe(Schema.between(0, 40))),
  postReturn: Schema.optional(Schema.Number.pipe(Schema.between(0, 30))),
  monthlySaving: Schema.optional(NonNegative),
  stepUp: Schema.optional(Schema.Number.pipe(Schema.between(0, 30))),
  otherCorpus: Schema.optional(NonNegative),
});

const BigExpense = Schema.Struct({
  id: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(40)),
  name: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(80)),
  amount: NonNegative,
  yearsFromNow: Schema.Number.pipe(Schema.between(0, 150)),
});
export const FinancePlanInput = Schema.Struct({
  spaceId: SpaceId,
  currentAge: Schema.optional(Schema.Number.pipe(Schema.int(), Schema.between(14, 100))),
  retirementAge: Schema.optional(Schema.Number.pipe(Schema.int(), Schema.between(15, 100))),
  lifeExpectancy: Schema.optional(Schema.Number.pipe(Schema.int(), Schema.between(16, 120))),
  postMonthlySpend: Schema.optional(NonNegative),
  currentSavings: Schema.optional(NonNegative),
  inflation: Schema.optional(Schema.Number.pipe(Schema.between(0, 30))),
  stepRate: Schema.optional(Schema.Number.pipe(Schema.between(0, 50))),
  stepYears: Schema.optional(Schema.Number.pipe(Schema.int(), Schema.between(1, 30))),
  legacyAmount: Schema.optional(NonNegative),
  preReturn: Schema.optional(Schema.Number.pipe(Schema.between(0, 40))),
  postReturn: Schema.optional(Schema.Number.pipe(Schema.between(0, 30))),
  bigExpenses: Schema.optional(Schema.Array(BigExpense).pipe(Schema.maxItems(50))),
});

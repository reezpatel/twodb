import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { valueHolding, fdValue, rdValue } from "./valuation.js";
import { projectRetirement } from "./retirement.js";
import { camel, num, round2, snake, toApi, toApiList } from "./rows.js";
import { addMonths, daysInMonth, monthRange } from "./dates.js";
import { summarize, assetGroup } from "./finance.js";
import { Money } from "./schemas.js";
import { Schema } from "effect";

const holding = (over: Record<string, unknown>) => ({ asset_class: "stock", quantity: "0", avg_cost: "0", compounding: 4, ...over });

describe("valuation", () => {
  it("prices quantity-based holdings at quantity × current price", () => {
    const v = valueHolding(holding({ asset_class: "stock", quantity: "10.5", avg_cost: "100", current_price: "120" }));
    assert.equal(v.invested, 1050);
    assert.equal(v.value, 1260);
    assert.equal(v.gain, 210);
    assert.equal(v.gainPct, 20);
    assert.equal(v.maturityValue, null);
  });

  it("values a fixed deposit from its terms and caps growth at maturity", () => {
    const today = new Date("2026-01-10T12:00:00");
    const v = valueHolding(
      holding({ asset_class: "fd", principal: "100000", interest_rate: "7", start_date: "2025-01-10", maturity_date: "2027-01-10" }),
      today,
    );
    assert.equal(v.invested, 100000);
    // elapsed years are measured in days / 365, so one calendar year is slightly more than "1 year" of interest
    const elapsed = (today.getTime() - new Date(2025, 0, 10).getTime()) / 86_400_000 / 365;
    assert.equal(v.value, round2(fdValue(100000, 7, 4, elapsed)));
    assert.equal(v.maturityValue, round2(fdValue(100000, 7, 4, (new Date(2027, 0, 10).getTime() - new Date(2025, 0, 10).getTime()) / 86_400_000 / 365)));
    const term = (new Date(2027, 0, 10).getTime() - new Date(2025, 0, 10).getTime()) / 86_400_000 / 365;
    assert.equal(v.progress, elapsed / term);
    assert.equal(v.daysToMaturity, 365);
    // after maturity the value stops growing
    const later = valueHolding(
      holding({ asset_class: "fd", principal: "100000", interest_rate: "7", start_date: "2025-01-10", maturity_date: "2027-01-10" }),
      new Date("2030-01-10"),
    );
    assert.equal(later.value, later.maturityValue);
  });

  it("values a recurring deposit from the installments paid so far", () => {
    const today = new Date("2026-01-10T12:00:00");
    const v = valueHolding(
      holding({ asset_class: "rd", installment: "5000", interest_rate: "6.5", start_date: "2025-01-10", maturity_date: "2027-01-10" }),
      today,
    );
    // the installment due today counts: 13 of 24 have been paid
    assert.equal(v.invested, 65000, "13 installments paid");
    const elapsed = (today.getTime() - new Date(2025, 0, 10).getTime()) / 86_400_000 / 365;
    assert.equal(v.value, round2(rdValue(5000, 6.5, 4, 13, elapsed)));
    assert.equal(v.maturityValue, round2(rdValue(5000, 6.5, 4, 24, 2)));
  });

  it("uses the manual current value for PPF/EPF/NPS/real estate, falling back to principal", () => {
    const manual = valueHolding(holding({ asset_class: "ppf", principal: "100000", current_value: "150000" }));
    assert.equal(manual.value, 150000);
    assert.equal(manual.invested, 100000);
    const fallback = valueHolding(holding({ asset_class: "epf", principal: "80000", current_value: null }));
    assert.equal(fallback.value, 80000);
  });
});

describe("retirement projection", () => {
  const base = {
    currentAge: 30,
    retirementAge: 60,
    lifeExpectancy: 85,
    monthlyExpense: 50000,
    inflation: 6,
    preReturn: 11,
    postReturn: 8,
    monthlySaving: 20000,
    stepUp: 5,
  };

  it("is linear in the monthly saving: the required saving lands on the required corpus (to the rupee)", () => {
    const p = projectRetirement({ ...base, monthlySaving: 0 }, 1_000_000);
    assert.ok(p.requiredMonthlySaving > 0 && p.shortfall > 0 && p.onTrack === false);
    const solved = projectRetirement({ ...base, monthlySaving: p.requiredMonthlySaving }, 1_000_000);
    // the solved saving is floored to a whole rupee, so the corpus lands within a rounding error (< 0.01%) of the target
    assert.ok(Math.abs(solved.projectedCorpus - solved.requiredCorpus) / solved.requiredCorpus < 1e-4, `${solved.projectedCorpus} vs ${solved.requiredCorpus}`);
    assert.equal(solved.coveragePct, 100, "coverage is shown with one decimal");
    assert.equal(solved.onTrack, false, "…but `onTrack` is the strict comparison, so the floored saving reads as a hair short");
    // one more rupee a month clears the target entirely
    const over = projectRetirement({ ...base, monthlySaving: p.requiredMonthlySaving + 1 }, 1_000_000);
    assert.equal(over.onTrack, true);
    assert.equal(over.shortfall, 0);
    // the plan as saved (₹20k/month) is comfortably on track
    const saved = projectRetirement(base, 1_000_000);
    assert.equal(saved.onTrack, true);
    assert.ok(saved.coveragePct > 100);
  });

  it("reports a shortfall and the depletion age when the corpus is too small", () => {
    const p = projectRetirement({ ...base, monthlySaving: 0 }, 0);
    assert.ok(p.shortfall > 0);
    assert.equal(p.onTrack, false);
    assert.ok(p.coveragePct === 0);
    assert.ok(p.depletesAtAge !== null && p.depletesAtAge >= base.retirementAge && p.depletesAtAge < base.lifeExpectancy);
    assert.equal(p.series[0].age, 30);
    assert.equal(p.series.at(-1)!.age, 85);
    assert.equal(p.series.filter((s) => s.phase === "retired").length, 25);
  });

  it("inflates today's expense to retirement age", () => {
    const p = projectRetirement(base, 0);
    assert.equal(p.yearsToRetire, 30);
    assert.equal(p.monthlyExpenseAtRetirement, Math.round((50000 * Math.pow(1.06, 30) * 12) / 12));
  });
});

describe("rows", () => {
  it("maps snake_case to camelCase and numeric strings to numbers", () => {
    const api = toApi({
      id: "a",
      opening_balance: "123.45",
      credit_limit: null,
      include_in_networth: true,
      created_at: new Date("2026-01-01T00:00:00Z"),
      date: new Date(2026, 0, 5),
    });
    assert.deepEqual(api, {
      id: "a",
      openingBalance: 123.45,
      creditLimit: null,
      includeInNetworth: true,
      createdAt: "2026-01-01T00:00:00.000Z",
      date: "2026-01-05",
    });
    assert.equal(camel("to_account_id"), "toAccountId");
    assert.equal(snake("toAccountId"), "to_account_id");
    assert.equal(num(null), 0);
    assert.equal(num("12.5"), 12.5);
    assert.equal(round2(1.005), 1); // floating point: 1.005*100 = 100.49999…
    assert.equal(toApiList([{ a_b: "1" }]).length, 1);
  });
});

describe("dates", () => {
  it("handles month arithmetic across year boundaries and leap years", () => {
    assert.deepEqual(monthRange("2026-12"), ["2026-12-01", "2027-01-01"]);
    assert.equal(addMonths("2026-11", 2), "2027-01");
    assert.equal(addMonths("2026-01", -1), "2025-12");
    assert.equal(daysInMonth("2024-02"), 29);
    assert.equal(daysInMonth("2026-02"), 28);
  });
});

describe("net worth", () => {
  it("splits cash, card dues, investments and loans", () => {
    const s = summarize(
      [
        { includeInNetworth: true, balance: 1000, type: "bank" },
        { includeInNetworth: true, balance: -500, type: "credit_card" },
        { includeInNetworth: false, balance: 9999, type: "cash" },
      ],
      [
        { assetClass: "stock", value: 2000 },
        { assetClass: "fd", value: 3000 },
      ],
      [{ outstanding: 4000 }],
    );
    assert.deepEqual(s, {
      assets: 6000,
      liabilities: 4500,
      netWorth: 1500,
      cash: 1000,
      investments: 5000,
      cardDues: 500,
      loans: 4000,
      byGroup: [
        { name: "Cash & bank", value: 1000 },
        { name: "Equity", value: 2000 },
        { name: "Fixed income", value: 3000 },
      ],
    });
    assert.equal(assetGroup("etf"), "Equity");
    assert.equal(assetGroup("silver"), "Metals");
    assert.equal(assetGroup("nps"), "Retirement funds");
  });
});

describe("schemas", () => {
  it("accepts numbers and numeric strings for money, rejecting anything else", async () => {
    const decode = Schema.decodeUnknownSync(Money);
    assert.equal(decode(12), 12);
    assert.equal(decode("12.5"), 12.5);
    assert.throws(() => decode("abc"));
    assert.throws(() => decode(""));
  });
});

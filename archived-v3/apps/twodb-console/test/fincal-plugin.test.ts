import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import * as fs from "node:fs/promises";
import * as net from "node:net";
import * as path from "node:path";
import { cleanupTestWorkDir } from "./test-utils.js";
import { stagePluginForTest } from "./stage-plugin.js";

const enabled = process.env.TWODB_INTEGRATION === "true";
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function freePort() {
  return new Promise<number>((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address() as net.AddressInfo;
      server.close(() => resolve(address.port));
    });
  });
}

describe("Fincal Effect plugin", { skip: !enabled }, () => {
  it(
    "runs the ledger lifecycle (accounts, transactions, budgets, envelopes, goals, holdings, net worth, planners) against the real runtime",
    { timeout: 240_000 },
    async () => {
      const root = path.resolve(import.meta.dirname, "../../..");
      const workDir = await fs.mkdtemp("/tmp/twodb-fincal-test-");
      // Never install the real `fincal` ID: provisioning rotates that PostgreSQL role's password, which would lock a live
      // console out of its own plugin. Stage the built artifact under a unique short identity (distinct role + schema).
      const { pluginId, source } = await stagePluginForTest(root, workDir, "plugins/fincal", "Fincal (integration)");
      const port = await freePort();
      let child: ChildProcess | undefined;
      let logs = "";
      try {
        child = spawn(path.join(root, "apps/twodb-console/node_modules/.bin/tsx"), [path.join(root, "apps/twodb-console/src/index.ts")], {
          cwd: path.join(root, "apps/twodb-console"),
          env: {
            ...process.env,
            WORK_DIR: workDir,
            AUTH_SECRET: `fincal-test-${crypto.randomUUID()}`,
            DOMAIN: "localhost",
            CONSOLE_URL: `http://localhost:${port}`,
            HOST: "127.0.0.1",
            PORT: String(port),
            PUBLIC_SCHEME: "http",
            TWODB_DEV_AUTH: "true",
            PRE_INSTALL_PLUGIN: source,
            PLUGIN_WATCH_LOCAL: "false",
            POSTGRES_ADMIN_URL: process.env.POSTGRES_ADMIN_URL ?? "postgres://twodb:twodb@localhost:5432/twodb",
            S3_ENDPOINT: process.env.S3_ENDPOINT ?? "http://localhost:9000",
            S3_BUCKET: process.env.S3_BUCKET ?? "twodb",
            S3_ACCESS_KEY_ID: process.env.S3_ACCESS_KEY_ID ?? "twodb",
            S3_SECRET_ACCESS_KEY: process.env.S3_SECRET_ACCESS_KEY ?? "twodb-secret",
          },
          stdio: ["ignore", "pipe", "pipe"],
          detached: true,
        });
        child.stdout?.on("data", (chunk) => (logs += chunk));
        child.stderr?.on("data", (chunk) => (logs += chunk));
        const request = async (pathname: string, options: { method?: string; token?: string; body?: unknown } = {}) => {
          const response = await fetch(`http://localhost:${port}${pathname}`, {
            method: options.method ?? (options.body === undefined ? "GET" : "POST"),
            headers: {
              ...(options.body === undefined ? {} : { "content-type": "application/json" }),
              ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
            },
            body: options.body === undefined ? undefined : JSON.stringify(options.body),
          });
          const text = await response.text();
          let body: any = text;
          try {
            body = JSON.parse(text);
          } catch {
            /* text */
          }
          return { status: response.status, body };
        };
        let identity: any;
        for (let attempt = 0; attempt < 300; attempt++) {
          const response = await request("/api/dev/bootstrap", { method: "POST", body: {} }).catch(() => null);
          if (response?.status === 200) {
            identity = response.body;
            break;
          }
          if (child.exitCode !== null) break;
          await delay(100);
        }
        assert.ok(identity?.accessToken, logs.slice(-12_000));
        const token = identity.accessToken as string;
        const workspaceId = identity.workspaceId as string;
        const spaceId = identity.spaceId as string;
        const raw = (method: string, payload: unknown = {}, spaces: string[] = [spaceId]) =>
          request(`/api/plugins/${pluginId}/${method}`, { token, body: { workspaceId, spaceIds: spaces, allSpaces: spaces.length === 0, payload } });
        const invoke = async (method: string, payload: unknown = {}, spaces?: string[]) => {
          const response = await raw(method, payload, spaces);
          assert.equal(response.status, 200, `${method}: ${JSON.stringify(response.body)}\n${logs.slice(-6000)}`);
          assert.ok(response.body && typeof response.body === "object" && "value" in response.body, `${method}: unexpected envelope`);
          return response.body.value;
        };

        // --- health + seeding: the first touch of a Space creates the default categories ------------------
        const cats = await invoke("categories.list", { spaceId });
        assert.ok(cats.length >= 20, "default categories are seeded");
        assert.ok(cats.some((c: any) => c.name === "Groceries" && c.kind === "expense"));
        assert.equal((await invoke("categories.list", { spaceId })).length, cats.length, "seeding happens once");
        const groceries = cats.find((c: any) => c.name === "Groceries");
        const salary = cats.find((c: any) => c.name === "Salary");

        // --- validation + scoping ----------------------------------------------------------------------
        assert.match((await raw("accounts.create", { name: "" })).body.error, /invalid_input/);
        assert.equal((await raw("accounts.list", { spaceId }, ["foreign-space"])).status, 403, "an unknown Space is forbidden");
        assert.equal((await raw("accounts.update", { id: "nope", name: "x" })).status, 404);
        assert.equal((await raw("accounts.delete", { id: "nope" })).status, 404);

        // --- accounts + transactions: balances, transfers, filters ------------------------------------
        const bank = await invoke("accounts.create", { spaceId, name: "HDFC", type: "bank", openingBalance: 10000 });
        assert.equal(bank.openingBalance, 10000);
        const card = await invoke("accounts.create", { spaceId, name: "Visa", type: "credit_card", creditLimit: 50000, dueDay: 5, statementDay: 1 });
        const cash = await invoke("accounts.create", { spaceId, name: "Wallet", type: "cash", openingBalance: 500 });
        assert.match(
          (await raw("transactions.create", { spaceId, accountId: "not-an-account", kind: "expense", amount: 10, date: "2026-01-01" })).body.message,
          /does not belong to this space/,
        );
        assert.match(
          (await raw("transactions.create", { spaceId, accountId: bank.id, kind: "transfer", amount: 10, date: "2026-01-01" })).body.message,
          /destination account/,
        );

        const t1 = await invoke("transactions.create", {
          spaceId,
          accountId: bank.id,
          kind: "income",
          amount: 50000,
          date: "2026-01-01",
          categoryId: salary.id,
          payee: "Employer",
        });
        await invoke("transactions.create", {
          spaceId,
          accountId: bank.id,
          kind: "expense",
          amount: 420.5,
          date: "2026-01-05",
          categoryId: groceries.id,
          payee: "Cafe",
          method: "card",
          tags: ["coffee"],
        });
        await invoke("transactions.create", {
          spaceId,
          accountId: card.id,
          kind: "expense",
          amount: 1500,
          date: "2026-01-06",
          categoryId: groceries.id,
          payee: "Supermarket",
        });
        const transfer = await invoke("transactions.create", {
          spaceId,
          accountId: bank.id,
          kind: "transfer",
          amount: 1500,
          date: "2026-01-07",
          toAccountId: card.id,
          note: "card payment",
        });
        assert.equal(transfer.categoryId, null, "transfers carry no category");
        const edited = await invoke("transactions.update", { id: t1.id, amount: 55000 });
        assert.equal(edited.amount, 55000);

        let accounts = await invoke("accounts.list", { spaceId });
        const byId = (id: string) => accounts.find((a: any) => a.id === id);
        assert.equal(byId(bank.id).balance, 10000 + 55000 - 420.5 - 1500);
        const cardNow = byId(card.id);
        assert.equal(cardNow.balance, -1500 + 1500, "the card payment cleared the swipe");
        assert.equal(cardNow.creditLimit, 50000);
        assert.equal(byId(cash.id).balance, 500);

        const txns = await invoke("transactions.list", { spaceId, limit: 100 });
        assert.equal(txns.total, 4);
        assert.equal(txns.income, 55000);
        assert.equal(txns.expense, 1920.5);
        const tagged = await invoke("transactions.list", { spaceId, tag: "coffee" });
        assert.equal(tagged.total, 1);
        assert.equal(tagged.items[0].categoryName, "Groceries");
        assert.equal(tagged.items[0].accountName, "HDFC");
        const byAccount = await invoke("transactions.list", { spaceId, accountId: card.id });
        assert.equal(byAccount.total, 2, "an account filter matches both legs of a transfer");
        const payees = await invoke("payees.list", { spaceId });
        assert.deepEqual(payees.payees.sort(), ["Cafe", "Employer", "Supermarket"]);
        assert.deepEqual(payees.tags, ["coffee"]);

        // a referenced account cannot be deleted (FK → in_use, 409)
        const inUse = await raw("accounts.delete", { id: bank.id });
        assert.equal(inUse.status, 409);
        assert.equal(inUse.body.error, "in_use");
        // a transfer leg can be deleted; then its account can go
        await invoke("transactions.delete", { id: transfer.id });
        await invoke("accounts.delete", { id: cash.id });
        accounts = await invoke("accounts.list", { spaceId });
        assert.ok(!accounts.some((a: any) => a.id === cash.id));

        // archive / restore
        const archived = await invoke("accounts.update", { id: card.id, archived: true });
        assert.ok(archived.archivedAt);
        assert.ok(!(await invoke("accounts.list", { spaceId })).some((a: any) => a.id === card.id), "archived accounts are hidden");
        assert.ok((await invoke("accounts.list", { spaceId, includeArchived: true })).some((a: any) => a.id === card.id));
        await invoke("accounts.update", { id: card.id, archived: false });

        // --- budgets -------------------------------------------------------------------------------------
        await invoke("budgets.set", { spaceId, categoryId: groceries.id, amount: 5000 });
        const budgets = await invoke("budgets.list", { spaceId, month: "2026-01" });
        const gb = budgets.items.find((b: any) => b.categoryId === groceries.id);
        assert.equal(gb.amount, 5000);
        assert.equal(gb.spent, 1920.5);
        assert.equal(gb.remaining, 3079.5);
        assert.equal(budgets.totals.budget, 5000);
        assert.equal(budgets.unbudgeted.length, 0, "nothing unbudgeted: the only spending is in a budgeted category");
        await invoke("budgets.delete", { id: gb.id });
        assert.equal((await invoke("budgets.list", { spaceId, month: "2026-01" })).items.length, 0);
        assert.equal((await invoke("budgets.list", { spaceId, month: "2026-01" })).unbudgeted.length, 1, "…and the spending shows up as unbudgeted");

        // --- envelopes -----------------------------------------------------------------------------------
        const env = await invoke("envelopes.create", { spaceId, name: "Groceries", target: 8000, monthlyFill: 8000 });
        const env2 = await invoke("envelopes.create", { spaceId, name: "Fun", target: 2000, monthlyFill: 500 });
        await invoke("envelopes.allocate", { id: env.id, amount: 5000 });
        await invoke("transactions.create", {
          spaceId,
          accountId: bank.id,
          kind: "expense",
          amount: 300,
          date: "2026-01-08",
          categoryId: groceries.id,
          envelopeId: env.id,
          payee: "Bazaar",
        });
        let envs = await invoke("envelopes.list", { spaceId });
        const e1 = envs.items.find((e: any) => e.id === env.id);
        assert.equal(e1.funded, 5000);
        assert.equal(e1.spent, 300);
        assert.equal(e1.balance, 4700);
        assert.equal(e1.pct, 58.75);
        await invoke("envelopes.transfer", { spaceId, fromId: env.id, toId: env2.id, amount: 700 });
        const filled = await invoke("envelopes.fill", { spaceId });
        assert.equal(filled.filled, 2);
        assert.equal(filled.total, 8500);
        envs = await invoke("envelopes.list", { spaceId });
        assert.equal(envs.items.find((e: any) => e.id === env.id).balance, 4000 + 8000);
        assert.equal(envs.items.find((e: any) => e.id === env2.id).balance, 700 + 500, "transfer-in + one monthly fill");
        const hist = await invoke("envelopes.history", { id: env.id });
        assert.equal(hist.allocations.length, 3, "fund, transfer-out, monthly fill");
        assert.equal(hist.expenses.length, 1);
        await invoke("envelopeAllocations.delete", { id: hist.allocations[0].id });
        assert.equal((await invoke("envelopes.history", { id: env.id })).allocations.length, 2);
        await invoke("envelopes.update", { id: env2.id, archived: true });
        assert.equal((await invoke("envelopes.list", { spaceId })).items.length, 1);

        // --- goals ---------------------------------------------------------------------------------------
        const goal = await invoke("goals.create", { spaceId, name: "Trip", targetAmount: 100000, targetDate: "2027-06-01", kind: "savings" });
        await invoke("goals.contribute", { id: goal.id, amount: 25000, date: "2026-01-15" });
        await invoke("goals.contribute", { id: goal.id, amount: -5000, date: "2026-01-20" });
        const goals = await invoke("goals.list", { spaceId });
        const g = goals[0];
        assert.equal(g.saved, 20000);
        assert.equal(g.pct, 20);
        assert.ok(g.monthlyNeeded > 0, "a dated goal needs a monthly figure");
        assert.equal((await invoke("goals.contributions", { id: goal.id })).length, 2);
        const contribs = await invoke("goals.contributions", { id: goal.id });
        await invoke("goalContributions.delete", { id: contribs.find((c: any) => c.amount === -5000).id });
        assert.equal((await invoke("goals.list", { spaceId }))[0].saved, 25000, "deleting the withdrawal leaves the deposit");

        // --- holdings (priced, FD, manual) + liabilities + trades -------------------------------------
        const stock = await invoke("holdings.create", { spaceId, assetClass: "stock", name: "TCS", quantity: 10, avgCost: 3000, currentPrice: 3500 });
        const fd = await invoke("holdings.create", {
          spaceId,
          assetClass: "fd",
          name: "SBI FD",
          principal: 100000,
          interestRate: 6.5,
          startDate: "2025-06-01",
          maturityDate: "2027-06-01",
        });
        const ppf = await invoke("holdings.create", { spaceId, assetClass: "ppf", name: "PPF", principal: 200000, currentValue: 250000, retirement: true });
        let holdings = await invoke("holdings.list", { spaceId });
        const h = (id: string) => holdings.items.find((x: any) => x.id === id);
        assert.equal(h(stock.id).invested, 30000);
        assert.equal(h(stock.id).value, 35000);
        assert.equal(h(stock.id).gainPct, Math.round((5000 / 30000) * 100 * 100) / 100);
        assert.equal(h(fd.id).invested, 100000);
        assert.ok(h(fd.id).value > 100000 && h(fd.id).maturityValue > h(fd.id).value, "an FD compounds toward its maturity value");
        assert.equal(h(ppf.id).value, 250000);
        assert.equal(holdings.items.length, 3);
        assert.equal(holdings.summary.invested, 330000);
        assert.equal(holdings.summary.value, Math.round((35000 + h(fd.id).value + 250000) * 100) / 100);
        const eq = holdings.summary.byClass.find((c: any) => c.assetClass === "stock");
        assert.equal(eq.group, "Equity");
        assert.equal((await invoke("holdings.list", { spaceId, assetClass: "fd" })).items.length, 1);

        const traded = await invoke("holdings.trade", { id: stock.id, side: "buy", quantity: 10, price: 4000, fees: 20 });
        assert.equal(traded.quantity, 20);
        assert.equal(traded.avgCost, (30000 + 40000 + 20) / 20);
        assert.equal(traded.currentPrice, 4000);
        const sold = await invoke("holdings.trade", { id: stock.id, side: "sell", quantity: 5, price: 4200 });
        assert.equal(sold.quantity, 15);
        assert.equal(sold.avgCost, traded.avgCost, "selling does not change the average cost");
        assert.equal((await raw("holdings.trade", { id: stock.id, side: "sell", quantity: 100, price: 1 })).status, 400);
        assert.equal((await invoke("holdings.trades", { id: stock.id })).length, 2);
        const prices = await invoke("holdings.updatePrices", {
          spaceId,
          prices: [
            { id: stock.id, price: 4100 },
            { id: "missing", price: 1 },
          ],
        });
        assert.equal(prices.updated, 1);
        assert.equal((await invoke("holdings.list", { spaceId })).items.find((x: any) => x.id === stock.id).currentPrice, 4100);

        const loan = await invoke("liabilities.create", {
          spaceId,
          name: "Home loan",
          kind: "home_loan",
          principal: 4000000,
          outstanding: 3200000,
          interestRate: 8.5,
          emi: 32000,
        });
        assert.equal(loan.outstanding, 3200000);
        assert.equal((await invoke("liabilities.update", { id: loan.id, outstanding: 3100000 })).outstanding, 3100000);

        // --- overview + net worth (snapshots) --------------------------------------------------------
        const overview = await invoke("overview.get", { spaceId, month: "2026-01" });
        assert.equal(overview.income, 55000);
        assert.equal(overview.expense, 2220.5);
        // the card payment (transfer) was deleted above, so the card's swipe is outstanding again
        assert.equal(overview.netWorth.cardDues, 1500);
        assert.equal(overview.cards.length, 1);
        assert.equal(overview.recent.length, 4, "income + three expenses (the transfer was deleted)");
        assert.equal(overview.topCategories[0].categoryName ?? overview.topCategories[0].name, "Groceries");
        const nw = await invoke("networth.get", { spaceId });
        assert.equal(nw.loans, 3100000);
        assert.equal(nw.holdingsCount, 3);
        assert.equal(nw.netWorth, nw.assets - nw.liabilities);
        assert.ok(nw.history.length >= 1, "reading net worth stores today's snapshot");
        // the cash trend runs from the first transaction month to the current month (capped at the last 12)
        const thisMonth = new Date().toISOString().slice(0, 7);
        assert.ok(nw.cashHistory.length >= 1 && nw.cashHistory.length <= 12);
        assert.equal(nw.cashHistory.at(-1).month, thisMonth);
        assert.equal(nw.accounts.find((a: any) => a.id === card.id).balance, -1500);
        assert.ok(nw.progressPct === null, "no target yet");
        const snap = await invoke("networth.snapshot", { spaceId });
        assert.equal(snap.netWorth, nw.netWorth);

        // --- settings ------------------------------------------------------------------------------------
        const settings = await invoke("settings.update", { spaceId, currency: "usd", networthTarget: 10000000 });
        assert.equal(settings.currency, "USD", "currency codes are upper-cased");
        assert.equal(settings.networthTarget, 10000000);
        assert.equal(
          (await invoke("networth.get", { spaceId })).progressPct,
          Math.round(Math.max(0, Math.min(100, (nw.netWorth / 10000000) * 100)) * 100) / 100,
        );
        assert.equal((await invoke("settings.update", { spaceId, networthTarget: null })).networthTarget, null);

        // --- analytics -----------------------------------------------------------------------------------
        const analytics = await invoke("analytics.get", { spaceId, from: "2026-01-01", to: "2026-01-31" });
        assert.equal(analytics.monthly.length, 1);
        assert.equal(analytics.stats.totalExpense, 2220.5);
        assert.equal(analytics.expenseByCategory[0].name, "Groceries");
        assert.equal(analytics.expenseByCategory[0].amount, 2220.5);
        assert.equal(analytics.incomeByCategory[0].name, "Salary");
        assert.equal(analytics.incomeByCategory[0].amount, 55000);
        assert.equal(analytics.stats.totalIncome, 55000);
        assert.equal(analytics.categoryTrend[0].month, "2026-01");
        assert.deepEqual(analytics.byMethod.map((m: any) => m.method).sort(), ["card", "other"], "unspecified methods bucket as other");
        // expense only: Visa carries the single biggest expense (₹1500); HDFC has two smaller ones
        assert.equal(analytics.byAccount[0].name, "Visa");
        assert.deepEqual(analytics.byAccount.map((a: any) => a.name).sort(), ["HDFC", "Visa"]);
        // payees are ranked by expense amount — income payees (the salary) are not included
        assert.equal(analytics.topPayees[0].payee, "Supermarket");
        assert.ok(!analytics.topPayees.some((p: any) => p.payee === "Employer"));
        assert.equal(analytics.recurring.length, 0, "recurring needs ≥ 3 months");
        assert.equal(analytics.biggest[0].amount, 1500, "biggest expense, not the income");
        assert.equal(analytics.biggest[0].payee, "Supermarket");
        assert.equal(analytics.forecast.length, 0, "a forecast needs ≥ 2 completed months");
        assert.equal(
          analytics.byWeekday.reduce((s: number, d: any) => s + d.count, 0),
          3,
          "three expenses in January (the fourth transaction is the income)",
        );

        // --- retirement planner -------------------------------------------------------------------------
        const retirement = await invoke("retirement.get", { spaceId });
        assert.equal(retirement.plan.retirementAge, 60);
        assert.equal(retirement.plan.saved, false, "defaults until saved");
        assert.equal(retirement.corpus.holdings.length, 1, "retirement-flagged holdings (+PPF/EPF/NPS) count toward the corpus");
        assert.equal(retirement.corpus.total, 250000);
        assert.ok(retirement.projection.requiredCorpus > 0 && retirement.projection.series.length > 0);
        const savedPlan = await invoke("retirement.save", { spaceId, retirementAge: 55, monthlySaving: 30000 });
        assert.equal(savedPlan.plan.retirementAge, 55);
        assert.equal(savedPlan.plan.monthlySaving, 30000);
        assert.equal((await invoke("retirement.get", { spaceId })).plan.retirementAge, 55);
        const whatIf = await invoke("retirement.project", { spaceId, retirementAge: 50 });
        assert.equal(whatIf.plan.retirementAge, 50);
        assert.equal((await invoke("retirement.get", { spaceId })).plan.retirementAge, 55, "a what-if projection saves nothing");
        assert.equal((await raw("retirement.save", { retirementAge: 25 })).status, 400);

        // --- finance plan -------------------------------------------------------------------------------
        const plan = await invoke("financePlan.get", { spaceId });
        assert.equal(plan.plan.legacyAmount, 10000000);
        const savedFp = await invoke("financePlan.save", {
          spaceId,
          currentSavings: 500000,
          bigExpenses: [{ id: "1", name: "House", amount: 2000000, yearsFromNow: 5 }],
        });
        assert.equal(savedFp.plan.currentSavings, 500000);
        assert.equal(savedFp.plan.bigExpenses.length, 1);
        assert.equal((await invoke("financePlan.get", { spaceId })).plan.bigExpenses[0].name, "House");
        assert.equal(
          (await raw("financePlan.save", { bigExpenses: [{ id: "2", name: "Late", amount: 1, yearsFromNow: 100 }] })).status,
          400,
          "after life expectancy",
        );
      } finally {
        if (child && child.pid) {
          try {
            process.kill(-child.pid, "SIGTERM");
          } catch {
            /* already gone */
          }
        }
        await delay(500);
        await cleanupTestWorkDir(workDir);
      }
    },
  );
});

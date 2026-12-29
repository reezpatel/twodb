//! Real Fincal plugin integration tests: users, offline sync and ownership.
use fincal::Fincal;
use fincal_api::*;
use twodb_sdk::{ContractInfo, Id, Json, Result, UserId};
use twodb_sdk_test::{Caller, TestDevice, TestKernel, user};

struct Test {
    kernel: TestKernel,
}
impl Test {
    async fn new() -> Self {
        Self { kernel: TestKernel::start(|k| k.plugin::<Fincal>()).await }
    }
    fn who(&self, name: &str) -> Caller<'_> {
        self.kernel.as_user(name)
    }
    async fn device(&self, name: &str) -> TestDevice<'_> {
        self.kernel.device::<Contract>(name).await
    }
}
fn account(owner: UserId, name: &str) -> AccountRow {
    AccountRow {
        id: Id::new(),
        owner_id: owner,
        name: name.into(),
        kind: "bank".into(),
        institution: "Test Bank".into(),
        color: "#112233".into(),
        opening: 100_000,
        opened_on: "2026-01-01".into(),
        credit_limit: None,
        statement_day: None,
        due_day: None,
        in_net_worth: true,
        place: "a0".into(),
        archived: false,
    }
}
fn transaction(account: Id<AccountRow>, kind: &str, amount: i64, day: &str) -> TransactionRow {
    TransactionRow {
        id: Id::new(),
        account_id: account,
        kind: kind.into(),
        amount,
        day: day.into(),
        payee_id: None,
        category_id: None,
        to_account_id: None,
        accepted: false,
        envelope_id: None,
        loan_id: None,
        holding_id: None,
        note: "test".into(),
        method: "upi".into(),
        reference: None,
        repeat_id: None,
        created_at: 1,
        edited_at: 1,
    }
}
fn save_transaction(t: TransactionRow) -> SaveTransaction {
    SaveTransaction { transaction: t, payee: Some("Shop".into()), tags: vec!["food".into()], fields: vec![] }
}
fn assert_code<T>(result: Result<T>, code: &str) {
    match result {
        Err(e) => assert_eq!(e.code, code, "{:?}", e.detail),
        Ok(_) => panic!("expected {code}"),
    }
}

#[tokio::test]
async fn accounts_transactions_and_ownership() {
    let t = Test::new().await;
    let asha = user("asha");
    let mine = account(asha, "Asha Bank");
    t.who("asha").call(SaveAccount { account: mine.clone() }).await.unwrap();
    assert_code(t.who("bob").call(SaveAccount { account: AccountRow { name: "Stolen".into(), ..mine.clone() } }).await, "fincal.not_yours");
    assert_code(t.who("bob").call(save_transaction(transaction(mine.id, "expense", 100, "2026-01-03"))).await, "fincal.not_yours");
    let tx = t.who("asha").call(save_transaction(transaction(mine.id, "expense", 1_250, "2026-01-03"))).await.unwrap();
    assert_eq!(tx.payee, "Shop");
    let accounts = t.who("bob").call(ListAccounts { who: Who::Household, archived: false }).await.unwrap();
    assert_eq!(accounts.len(), 1);
    assert_eq!(accounts[0].balance, 98_750);
    assert_eq!(t.kernel.emitted::<TransactionAdded>().await.len(), 1);
}

#[tokio::test]
async fn offline_changes_are_checked_and_synced() {
    let t = Test::new().await;
    let asha = user("asha");
    let bob = user("bob");
    let mine = account(asha, "Asha");
    let theirs = account(bob, "Bob");
    t.who("asha").call(SaveAccount { account: mine.clone() }).await.unwrap();
    t.who("bob").call(SaveAccount { account: theirs.clone() }).await.unwrap();
    let mut a = t.device("asha").await;
    let mut b = t.device("bob").await;
    a.sync().await;
    b.sync().await;
    b.insert(&transaction(mine.id, "expense", 100, "2026-01-04"), &[]);
    let report = b.sync().await;
    assert!(report.refused.iter().any(|r| r.code == "fincal.not_yours"), "{:?}", report.refused);
    assert_eq!(b.all::<TransactionRow>().len(), 0);
    a.insert(&transaction(mine.id, "income", 500, "2026-01-04"), &[]);
    assert!(a.sync().await.refused.is_empty());
    b.sync().await;
    assert_eq!(b.all::<TransactionRow>().len(), 1);
    assert_eq!(t.who("bob").call(ListAccounts { who: Who::Household, archived: false }).await.unwrap()[0].balance, 100_500);
}

#[tokio::test]
async fn transfers_require_the_receiver() {
    let t = Test::new().await;
    let asha = user("asha");
    let bob = user("bob");
    let a = account(asha, "Asha");
    let b = account(bob, "Bob");
    t.who("asha").call(SaveAccount { account: a.clone() }).await.unwrap();
    t.who("bob").call(SaveAccount { account: b.clone() }).await.unwrap();
    let mut transfer = transaction(a.id, "transfer", 2_000, "2026-01-05");
    transfer.to_account_id = Some(b.id);
    let saved =
        t.who("asha").call(SaveTransaction { transaction: transfer.clone(), payee: None, tags: vec![], fields: vec![] }).await.unwrap();
    assert!(!saved.transaction.accepted);
    assert_code(
        t.who("bob")
            .call(SaveTransaction {
                transaction: TransactionRow { amount: 3_000, ..saved.transaction.clone() },
                payee: None,
                tags: vec![],
                fields: vec![],
            })
            .await,
        "fincal.not_yours",
    );
    let accepted = t
        .who("bob")
        .call(SaveTransaction {
            transaction: TransactionRow { accepted: true, ..saved.transaction.clone() },
            payee: None,
            tags: vec![],
            fields: vec![],
        })
        .await
        .unwrap();
    assert!(accepted.transaction.accepted);
    let balances = t.who("asha").call(ListAccounts { who: Who::Household, archived: false }).await.unwrap();
    assert_eq!(balances.iter().find(|info| info.account.id == a.id).unwrap().balance, 98_000);
    assert_eq!(balances.iter().find(|info| info.account.id == b.id).unwrap().balance, 102_000);
}

#[tokio::test]
async fn budgets_are_household_only_and_reconcile_detects_changes() {
    let t = Test::new().await;
    let asha = user("asha");
    let a = account(asha, "Bank");
    t.who("asha").call(SaveAccount { account: a.clone() }).await.unwrap();
    let category = CategoryRow {
        id: Id::new(),
        name: "Food".into(),
        kind: "expense".into(),
        inside: None,
        color: "#112233".into(),
        place: "a0".into(),
        archived: false,
    };
    t.who("asha").call(SaveCategory { category: category.clone() }).await.unwrap();
    t.who("asha").call(SetBudget { who: Who::Household, category: category.id, since: "2026-01".into(), amount: 5_000 }).await.unwrap();
    assert_code(
        t.who("asha")
            .call(SetBudget { who: Who::Person { user: asha }, category: category.id, since: "2026-01".into(), amount: 5_000 })
            .await,
        "fincal.invalid",
    );
    let mut expense = transaction(a.id, "expense", 1_000, "2026-01-10");
    expense.category_id = Some(category.id);
    t.who("asha").call(save_transaction(expense)).await.unwrap();
    let budgets = t.who("bob").call(ListBudgets { who: Who::Household, month: "2026-01".into() }).await.unwrap();
    assert_eq!(budgets[0].spent, 1_000);
    let compared = t.who("asha").call(CompareAccount { id: a.id, day: "2026-01-31".into(), balance: 99_000 }).await.unwrap();
    assert_eq!(compared.difference, 0);
    t.who("asha")
        .call(ReconcileAccount {
            reconciliation: ReconciliationRow { account_id: a.id, day: "2026-01-31".into(), balance: 99_000, difference: 0 },
            correct: false,
        })
        .await
        .unwrap();
    t.who("asha").call(save_transaction(transaction(a.id, "expense", 200, "2026-01-15"))).await.unwrap();
    let changed = t.who("asha").call(ListAccounts { who: Who::Household, archived: false }).await.unwrap().remove(0);
    assert_eq!(changed.changed_since.as_deref(), Some("2026-01-31"));
}

#[tokio::test]
async fn offline_derived_payees_and_household_budget() {
    let t = Test::new().await;
    let a = account(user("asha"), "Bank");
    t.who("asha").call(SaveAccount { account: a.clone() }).await.unwrap();
    let category = CategoryRow {
        id: Id::new(),
        name: "Food".into(),
        kind: "expense".into(),
        inside: None,
        color: String::new(),
        place: "a0".into(),
        archived: false,
    };
    t.who("asha").call(SaveCategory { category: category.clone() }).await.unwrap();
    let budget = BudgetRow {
        id: fincal_core::budget_id(category.id, "2026-01"),
        owner_id: None,
        category_id: category.id,
        since: "2026-01".into(),
        amount: 1_000,
    };
    let mut x = t.device("asha").await;
    let mut y = t.device("bob").await;
    x.sync().await;
    y.sync().await;
    let one = PayeeRow { id: fincal_core::payee_id("Swiggy"), name: "Swiggy".into(), category_id: None };
    let two = PayeeRow { id: fincal_core::payee_id("swiggy"), name: "swiggy".into(), category_id: None };
    x.insert(&one, &[]);
    y.insert(&two, &[]);
    x.insert(&budget, &[]);
    // Same derived id may carry different case; last-writer-wins is one row, not two payees.
    assert_eq!(x.sync().await.refused.len(), 0);
    assert_eq!(y.sync().await.refused.len(), 0);
    y.run(&format!("UPDATE fincal__budget SET amount = 2000 WHERE id = '{}'", budget.id));
    assert!(y.sync().await.refused.is_empty());
    assert_eq!(t.who("asha").call(ListBudgets { who: Who::Household, month: "2026-01".into() }).await.unwrap()[0].budget.amount, 2_000);
}

#[tokio::test]
async fn repeats_are_idempotent_and_suggestions_stay_private() {
    let t = Test::new().await;
    let owner = user("asha");
    let a = account(owner, "Bank");
    t.who("asha").call(SaveAccount { account: a.clone() }).await.unwrap();
    let repeat = RepeatRow {
        id: Id::new(),
        account_id: a.id,
        name: "Rent".into(),
        kind: "expense".into(),
        amount: 10_000,
        payee_id: None,
        category_id: None,
        to_account_id: None,
        envelope_id: None,
        loan_id: None,
        holding_id: None,
        method: "debit".into(),
        repeats: "FREQ=DAILY".into(),
        starts_on: fincal_core::reports::today().to_string(),
        ends_on: None,
        automatic: true,
        paused: false,
    };
    t.who("asha").call(SaveRepeat { repeat: repeat.clone() }).await.unwrap();
    for _ in 0..2 {
        t.kernel.run_jobs().await;
        t.kernel.wait(std::time::Duration::from_secs(3601));
    }
    let all = t.who("asha").call(ListTransactions { filter: Filter::default(), after: None, count: 0 }).await.unwrap();
    assert_eq!(all.transactions.len(), 1);
    assert_eq!(all.transactions[0].transaction.repeat_id, Some(repeat.id));

    t.who("asha").call(SaveRepeat { repeat: RepeatRow { id: Id::new(), automatic: false, ..repeat } }).await.unwrap();
    t.kernel.run_jobs().await;
    let mine = t.who("asha").call(ListSuggestions { state: "waiting".into(), after: None, count: 0 }).await.unwrap();
    assert!(!mine.suggestions.is_empty());
    let other = t.who("bob").call(ListSuggestions { state: "waiting".into(), after: None, count: 0 }).await.unwrap();
    assert!(other.suggestions.is_empty());
}

#[tokio::test]
async fn holdings_loans_plans_and_calculators() {
    let t = Test::new().await;
    let owner = user("asha");
    let holding = HoldingRow {
        id: Id::new(),
        owner_id: owner,
        kind: "stock".into(),
        name: "Example".into(),
        institution: String::new(),
        instrument_id: None,
        deposit: Json(None),
        goal_id: None,
        retirement: true,
        note: String::new(),
        place: "a0".into(),
        archived: false,
    };
    t.who("asha").call(SaveHolding { holding: holding.clone() }).await.unwrap();
    let trade = TradeRow {
        holding_id: holding.id,
        id: Id::new(),
        day: "2025-01-01".into(),
        kind: "buy".into(),
        quantity: 100_000_000,
        price: 100_000,
        amount: 100_000,
        fees: 0,
        note: String::new(),
    };
    let info = t.who("asha").call(SaveTrade { trade: trade.clone(), account: None, remove: false }).await.unwrap();
    assert_eq!((info.quantity, info.invested), (100_000_000, 100_000));
    assert_code(
        t.who("bob").call(SaveTrade { trade: TradeRow { kind: "sell".into(), ..trade }, account: None, remove: false }).await,
        "fincal.not_yours",
    );
    let loan = LoanRow {
        id: Id::new(),
        owner_id: owner,
        name: "Home".into(),
        kind: "home".into(),
        lender: "Bank".into(),
        amount: 500_000_00,
        balance: 500_000_00,
        balance_on: "2026-01-01".into(),
        rate: 900,
        emi: 45_000_00,
        due_day: 5,
        ends_on: None,
        note: String::new(),
        archived: false,
    };
    t.who("asha").call(SaveLoan { loan: loan.clone(), pay_from: None }).await.unwrap();
    let schedule = t.who("asha").call(LoanSchedule { id: loan.id, extra: 0, once: 0 }).await.unwrap();
    assert!(!schedule.is_empty());
    assert!(schedule.iter().all(|m| m.principal >= 0 && m.interest >= 0));
    let result = t
        .who("asha")
        .call(CalculateFinance {
            name: "emi".into(),
            input: CalculatorInput { principal: 500_000_00, rate: 900, months: 240, ..Default::default() },
        })
        .await
        .unwrap();
    assert!(result.amount > 0 && result.interest > 0);
    let plan = t
        .who("asha")
        .call(Calculate {
            input: PlanInput::Retirement {
                input: RetirementInput {
                    age: 30,
                    retire_at: 60,
                    live_until: 90,
                    monthly_spending: 50_000_00,
                    monthly_saving: 20_000_00,
                    step_up: 500,
                    inflation: 600,
                    return_before: 1000,
                    return_after: 700,
                    savings: Some(1_000_000_00),
                },
            },
        })
        .await
        .unwrap();
    assert_eq!(plan.years.len(), 60);
}

#[tokio::test]
async fn holdings_loans_and_plans_work() {
    let t = Test::new().await;
    let asha = user("asha");
    let holding = HoldingRow {
        id: Id::new(),
        owner_id: asha,
        kind: "stock".into(),
        name: "Example".into(),
        institution: "Broker".into(),
        instrument_id: None,
        deposit: twodb_contract::Json(None),
        goal_id: None,
        retirement: true,
        note: String::new(),
        place: "a0".into(),
        archived: false,
    };
    t.who("asha").call(SaveHolding { holding: holding.clone() }).await.unwrap();
    let trade = TradeRow {
        holding_id: holding.id,
        id: Id::new(),
        day: "2025-01-01".into(),
        kind: "buy".into(),
        quantity: 10 * 100_000_000,
        price: 100 * 10_000,
        amount: 100_000,
        fees: 0,
        note: String::new(),
    };
    let valued = t.who("asha").call(SaveTrade { trade, account: None, remove: false }).await.unwrap();
    assert_eq!(valued.quantity, 1_000_000_000);
    let loan = LoanRow {
        id: Id::new(),
        owner_id: asha,
        name: "Home".into(),
        kind: "home".into(),
        lender: "Bank".into(),
        amount: 1_000_000,
        balance: 1_000_000,
        balance_on: "2026-01-01".into(),
        rate: 1_000,
        emi: 10_000,
        due_day: 5,
        ends_on: None,
        note: String::new(),
        archived: false,
    };
    t.who("asha").call(SaveLoan { loan, pay_from: None }).await.unwrap();
    assert_eq!(t.who("asha").call(ListLoans { who: Who::Household }).await.unwrap().len(), 1);
    let calculated = t
        .who("asha")
        .call(CalculateFinance {
            name: "emi".into(),
            input: CalculatorInput { principal: 1_000_000, rate: 1_000, months: 120, ..Default::default() },
        })
        .await
        .unwrap();
    assert!(calculated.amount > 0);
}

#[test]
fn no_methods_are_ai_tools_in_the_first_release() {
    assert!(Contract::METHODS.iter().all(|m| m.tool == twodb_sdk::ToolUse::Closed));
}

/// A server without object storage still serves finance data; only file exports are unavailable.
#[tokio::test]
async fn files_are_optional_on_a_server_without_storage() {
    let folder = tempfile::tempdir().unwrap();
    let kernel = twodb_kernel::Kernel::server()
        .master_key(twodb_kernel::MasterKey::new([7; 32]))
        .plugin::<Fincal>()
        .files_are_optional("fincal")
        .start(folder.path())
        .unwrap_or_else(|e| panic!("{e}"));
    kernel.workspaces().set_user_name(user("asha"), "asha");
    let workspace = kernel.workspaces().create("Test", user("asha")).await.unwrap();
    let scope = twodb_sdk::Scope {
        workspace: workspace.id(),
        user: Some(user("asha")),
        spaces: vec![],
        trace: Id::new(),
    };
    let saved = kernel.call_inside(scope.clone(), SaveAccount { account: account(user("asha"), "Bank") }).await.unwrap();
    assert_eq!(saved, ());
    let accounts = kernel.call_inside(scope.clone(), ListAccounts { who: Who::Household, archived: false }).await.unwrap();
    assert_eq!(accounts.len(), 1);
    let error = kernel
        .call_inside(scope, Export { filter: Filter::default(), format: "csv".into() })
        .await
        .map_err(twodb_sdk::Error::from)
        .unwrap_err();
    assert_eq!(error.code, "file.no_storage");
}

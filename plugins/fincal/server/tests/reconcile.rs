//! Reconciliation-specific integration tests.
use fincal::Fincal;
use fincal_api::*;
use twodb_sdk::{Id, Result, UserId};
use twodb_sdk_test::{Caller, TestKernel, user};

struct Test(TestKernel);
impl Test {
    async fn new() -> Self {
        Self(TestKernel::start(|k| k.plugin::<Fincal>()).await)
    }
    fn who(&self) -> Caller<'_> {
        self.0.as_user("asha")
    }
}
fn account(owner: UserId) -> AccountRow {
    AccountRow {
        id: Id::new(),
        owner_id: owner,
        holder: None,
        name: "Bank".into(),
        kind: "bank".into(),
        institution: String::new(),
        color: String::new(),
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
fn transaction(account: Id<AccountRow>, kind: &str, amount: i64, day: &str, id: &str) -> TransactionRow {
    TransactionRow {
        id: Id::derived("reconcile.tx", id),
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
        note: String::new(),
        method: "upi".into(),
        reference: None,
        repeat_id: None,
        created_at: 1,
        edited_at: 1,
    }
}
fn save(t: TransactionRow) -> SaveTransaction {
    SaveTransaction { transaction: t, payee: Some("Shop".into()), tags: vec![], fields: vec![] }
}
fn reconcile(id: Id<AccountRow>, day: &str, balance: i64) -> ReconcileAccount {
    ReconcileAccount { reconciliation: ReconciliationRow { account_id: id, day: day.into(), balance, difference: 0 }, correct: false }
}

#[tokio::test]
async fn causes_are_hints_and_an_open_difference_stays_in_its_period() -> Result<()> {
    let t = Test::new().await;
    let a = account(user("asha"));
    t.who().call(SaveAccount { account: a.clone() }).await?;
    let repeat = RepeatRow {
        id: Id::new(),
        account_id: a.id,
        name: "Rent".into(),
        kind: "expense".into(),
        amount: 1_000,
        payee_id: None,
        category_id: None,
        to_account_id: None,
        envelope_id: None,
        loan_id: None,
        holding_id: None,
        method: "debit".into(),
        repeats: "FREQ=MONTHLY;BYMONTHDAY=10".into(),
        starts_on: "2026-01-10".into(),
        ends_on: None,
        automatic: false,
        paused: false,
    };
    t.who().call(SaveRepeat { repeat: repeat.clone() }).await?;
    let compare = t.who().call(CompareAccount { id: a.id, day: "2026-01-31".into(), balance: 101_000 }).await?;
    assert!(compare.causes.iter().any(|c| matches!(c, Cause::MissingRepeat { repeat: r, .. } if r.id == repeat.id)));
    t.who().call(reconcile(a.id, "2026-01-31", 101_000)).await?;
    let next = t.who().call(CompareAccount { id: a.id, day: "2026-02-28".into(), balance: 100_000 }).await?;
    assert_eq!(next.difference, 0, "an accepted open difference belongs only to the previous period");

    let first = transaction(a.id, "expense", 500, "2026-02-03", "one");
    t.who().call(save(first.clone())).await?;
    t.who().call(save(transaction(a.id, "expense", 500, "2026-02-04", "two"))).await?;
    let compare = t.who().call(CompareAccount { id: a.id, day: "2026-02-28".into(), balance: 99_500 }).await?;
    assert!(compare.causes.iter().any(|c| matches!(c, Cause::Twice { .. })));
    let wrong = t.who().call(save(transaction(a.id, "expense", 250, "2026-02-10", "wrong"))).await?;
    let compare = t.who().call(CompareAccount { id: a.id, day: "2026-02-28".into(), balance: 99_250 }).await?;
    assert!(
        compare.causes.iter().any(|c| matches!(c, Cause::WrongWay { transaction } if transaction.transaction.id == wrong.transaction.id))
    );
    Ok(())
}

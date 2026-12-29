//! Additional real-kernel tests for child permissions, server projections and bulk atomicity.
use fincal::Fincal;
use fincal_api::*;
use twodb_sdk::{Id, Result, UserId};
use twodb_sdk_test::{Caller, TestDevice, TestKernel, user};

struct Test(TestKernel);
impl Test {
    async fn new() -> Self {
        Self(TestKernel::start(|k| k.plugin::<Fincal>()).await)
    }
    fn who(&self, name: &str) -> Caller<'_> {
        self.0.as_user(name)
    }
    async fn device(&self, name: &str) -> TestDevice<'_> {
        self.0.device::<Contract>(name).await
    }
}
fn account(owner: UserId) -> AccountRow {
    AccountRow {
        id: Id::new(),
        owner_id: owner,
        name: "Bank".into(),
        kind: "bank".into(),
        institution: String::new(),
        color: String::new(),
        opening: 0,
        opened_on: "2026-01-01".into(),
        credit_limit: None,
        statement_day: None,
        due_day: None,
        in_net_worth: true,
        place: "a0".into(),
        archived: false,
    }
}
fn transaction(_owner: UserId, account: Id<AccountRow>) -> TransactionRow {
    TransactionRow {
        id: Id::new(),
        account_id: account,
        kind: "expense".into(),
        amount: 100,
        day: "2026-01-02".into(),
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
    SaveTransaction { transaction: t, payee: None, tags: vec![], fields: vec![] }
}
fn assert_code<T>(result: Result<T>, code: &str) {
    match result {
        Err(e) => assert_eq!(e.code, code, "{:?}", e.detail),
        Ok(_) => panic!("expected {code}"),
    }
}

#[tokio::test]
async fn child_rows_server_rows_and_bulk_changes_are_protected() {
    let t = Test::new().await;
    let (asha, bob) = (user("asha"), user("bob"));
    let (a, b) = (account(asha), account(bob));
    t.who("asha").call(SaveAccount { account: a.clone() }).await.unwrap();
    t.who("bob").call(SaveAccount { account: b.clone() }).await.unwrap();
    let saved = t.who("asha").call(save(transaction(asha, a.id))).await.unwrap();
    let field = TransactionFieldRow {
        transaction_id: saved.transaction.id,
        id: Id::new(),
        name: "Order".into(),
        value: "1".into(),
        place: "a0".into(),
    };
    t.who("asha")
        .call(SaveTransaction { transaction: saved.transaction.clone(), payee: None, tags: vec![], fields: vec![field.clone()] })
        .await
        .unwrap();
    let file = TransactionFileRow {
        transaction_id: saved.transaction.id,
        id: Id::new(),
        name: "receipt.pdf".into(),
        kind: "application/pdf".into(),
        size: 1,
        file: None,
    };
    t.who("asha").call(Attach { file: file.clone(), remove: false }).await.unwrap();
    assert_code(t.who("bob").call(Attach { file, remove: false }).await, "fincal.not_yours");
    let instrument = InstrumentRow {
        id: Id::new(),
        source: "nse".into(),
        code: "X".into(),
        isin: None,
        name: "X".into(),
        price: Some(1),
        price_on: None,
        before: None,
    };
    let mut device = t.device("asha").await;
    device.sync().await;
    device.insert(&instrument, &[]);
    assert!(device.sync().await.refused.iter().any(|r| r.code == "fincal.server_only"));
    let other = t.who("bob").call(save(transaction(bob, b.id))).await.unwrap();
    assert_code(
        t.who("asha")
            .call(ChangeTransactions {
                ids: vec![saved.transaction.id, other.transaction.id],
                category: None,
                envelope: None,
                add_tag: Some("x".into()),
                remove_tag: None,
            })
            .await,
        "fincal.not_yours",
    );
    let page = t.who("asha").call(ListTransactions { filter: Filter::default(), after: None, count: 0 }).await.unwrap();
    assert!(page.transactions.iter().all(|i| !i.tags.contains(&"x".into())));
}

#[tokio::test]
async fn pagination_filter_totals_and_field_names() {
    let t = Test::new().await;
    let owner = user("asha");
    let a = account(owner);
    t.who("asha").call(SaveAccount { account: a.clone() }).await.unwrap();
    for n in 0..5 {
        let mut row = transaction(owner, a.id);
        row.id = Id::derived("test.tx", &n.to_string());
        row.amount = 100 + n;
        row.day = format!("2026-01-{:02}", n + 1);
        t.who("asha")
            .call(SaveTransaction {
                transaction: row,
                payee: Some("Same Shop".into()),
                tags: vec![],
                fields: vec![TransactionFieldRow {
                    transaction_id: Id::new(),
                    id: Id::new(),
                    name: "Order".into(),
                    value: n.to_string(),
                    place: "a0".into(),
                }],
            })
            .await
            .unwrap();
    }
    let first = t
        .who("asha")
        .call(ListTransactions { filter: Filter { text: Some("same".into()), ..Default::default() }, after: None, count: 2 })
        .await
        .unwrap();
    assert_eq!((first.transactions.len(), first.spent, first.next.is_some()), (2, 510, true));
    let second = t.who("asha").call(ListTransactions { filter: Filter::default(), after: first.next, count: 2 }).await.unwrap();
    assert_eq!((second.transactions.len(), second.next.is_some()), (2, true));
    let names = t.who("asha").call(FieldNames { text: "ord".into() }).await.unwrap();
    assert_eq!(names, ["Order"]);
}

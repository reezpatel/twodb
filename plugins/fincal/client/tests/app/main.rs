//! Offline native methods against a real Fincal server and two synchronized devices.
mod common;
mod files;
use common::*;
use fincal_api::*;
use twodb_contract::{Id, UserId};

fn account(owner: UserId, name: &str) -> AccountRow {
    AccountRow {
        id: Id::new(),
        owner_id: owner,
        holder: None,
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
fn transaction(account: Id<AccountRow>, amount: i64) -> TransactionRow {
    TransactionRow {
        id: Id::new(),
        account_id: account,
        kind: "expense".into(),
        amount,
        day: "2026-01-10".into(),
        payee_id: None,
        category_id: None,
        to_account_id: None,
        accepted: false,
        envelope_id: None,
        loan_id: None,
        holding_id: None,
        note: "offline".into(),
        method: "upi".into(),
        reference: None,
        repeat_id: None,
        created_at: 1,
        edited_at: 1,
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn writes_and_reports_work_offline_then_sync() {
    let Some((_storage, s)) = files::storage().await else { return };
    let a = Device::new(&s, &s.asha).await;
    let bob = s.member("Bob").await;
    let b = Device::new(&s, &bob).await;
    let bank = account(s.asha.id, "Offline bank");
    a.save_account(SaveAccount { account: bank.clone() }).await.unwrap();
    a.sync().await;
    b.sync().await;
    s.net.set(Mode::Off);
    let saved = a
        .save_transaction(SaveTransaction {
            transaction: transaction(bank.id, 1_250),
            payee: Some("Offline shop".into()),
            tags: vec!["food".into()],
            fields: vec![],
        })
        .await
        .unwrap();
    assert_eq!(saved.payee, "Offline shop");
    let local = a.accounts(ListAccounts { who: Who::Household, archived: false }).await.unwrap();
    assert_eq!(local[0].balance, 98_750);
    let page = a.transactions(ListTransactions { filter: Filter::default(), after: None, count: 50 }).await.unwrap();
    assert_eq!(page.spent, 1_250);
    assert!(a.workspace().state().unsent);
    s.net.set(Mode::Works);
    a.sync().await;
    b.sync().await;
    assert_eq!(b.rows::<TransactionRow>().len(), 1);
    let remote = b.accounts(ListAccounts { who: Who::Household, archived: false }).await.unwrap();
    assert_eq!(remote[0].balance, 98_750);
    let report = b.overview(GetOverview { who: Who::Household, month: "2026-01".into() }).await.unwrap();
    assert_eq!(report.spent, 1_250);
}

#[tokio::test(flavor = "multi_thread")]
async fn attachment_survives_a_restart_and_uploads_when_the_network_returns() {
    let Some((_storage, s)) = files::storage().await else { return };
    let phone = Phone::new();
    let a = Device::on(&phone, &s, &s.asha).await;
    let bob = s.member("Bob").await;
    let b = Device::new(&s, &bob).await;
    let bank = account(s.asha.id, "Receipts");
    a.save_account(SaveAccount { account: bank.clone() }).await.unwrap();
    a.sync().await;
    b.sync().await;
    s.net.set(Mode::Off);
    let saved = a
        .save_transaction(SaveTransaction {
            transaction: transaction(bank.id, 1_250),
            payee: Some("Offline shop".into()),
            tags: vec![],
            fields: vec![],
        })
        .await
        .unwrap();
    let row = files::attach_offline(&a, saved.transaction.id, Id::new(), b"a receipt saved while offline");
    assert_eq!(files::read_file(&a, &row).await, b"a receipt saved while offline");
    assert!(a.workspace().state().files_waiting > 0);
    drop(a);
    // Reopening the encrypted local database must neither hang nor discard the pending file.
    let a = phone.reopen().await;
    assert_eq!(files::read_file(&a, &row).await, b"a receipt saved while offline");
    s.net.set(Mode::Works);
    a.sync().await;
    b.sync().await;
    assert_eq!(b.rows::<TransactionFileRow>(), vec![row.clone()]);
    assert_eq!(files::read_file(&b, &row).await, b"a receipt saved while offline");
    assert_eq!(a.workspace().uploads().unwrap(), []);
}

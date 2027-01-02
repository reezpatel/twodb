//! The exact old Fincal app schema upgrades without losing rows, pending edits or stable sync slots.
#![allow(dead_code)]
use db_sync::{Device, Hub, Outcome};
use twodb_contract::{ContractInfo, prelude::*};
use twodb_workspace::app_schema;

mod old_fincal {
    use twodb_contract::prelude::*;
    contract!(
        "fincal",
        methods = [],
        tables = [
            AccountRow,
            ReconciliationRow,
            TransactionRow,
            TransactionTagRow,
            TransactionFieldRow,
            TransactionFileRow,
            CategoryRow,
            PayeeRow,
            RepeatRow,
            BudgetRow,
            EnvelopeRow,
            EnvelopeEntryRow,
            GoalRow,
            GoalEntryRow,
            InstrumentRow,
            HoldingRow,
            TradeRow,
            HoldingValueRow,
            LoanRow,
            NetWorthRow,
            PlanRow,
            SuggestionRow,
            PreferenceRow,
            SettingRow,
            ExportRow
        ]
    );
    include!("../../tests/fixtures/old_tables.rs");
}

#[test]
fn exact_old_native_schema_shares_suggestions_and_keeps_pending_edits() {
    let owner = user("asha");
    let account = Id::<old_fincal::AccountRow>::new();
    let suggestion = Id::<old_fincal::SuggestionRow>::new();
    let old = app_schema(&[(old_fincal::Contract::VERSION, old_fincal::Contract::TABLES)]);
    let current = app_schema(&[(fincal_api::Contract::VERSION, fincal_api::Contract::TABLES)])
        .share(fincal_core::migration::SUGGESTION_TABLE, fincal_core::migration::OWNER_SUGGESTIONS);
    let mut hub = Hub::open(rusqlite::Connection::open_in_memory().unwrap(), old.clone()).unwrap();
    let file = tempfile::tempdir().unwrap();
    let path = file.path().join("fincal.db");
    let mut device = Device::open(rusqlite::Connection::open(&path).unwrap(), old).unwrap();
    sync(&mut hub, &mut device);
    device
        .conn()
        .execute(
            "INSERT INTO fincal__account(id, owner_id, name, kind, institution, color, opening, opened_on, in_net_worth, place, archived)
         VALUES(?1, ?2, 'Bank', 'bank', '', '', 1000, '2027-01-01', 1, '', 0)",
            (&account.to_string(), &owner.to_string()),
        )
        .unwrap();
    device.conn().execute(
        "INSERT INTO fincal__suggestion(id, owner_id, source, source_id, account_id, kind, amount, day, payee, method, state, created_at)
         VALUES(?1, ?2, 'repeat', 'old', ?3, 'expense', 250, '2027-01-02', 'offline', 'upi', 'waiting', 1)",
        (&suggestion.to_string(), &owner.to_string(), &account.to_string()),
    ).unwrap();
    sync(&mut hub, &mut device);
    device.conn().execute("UPDATE fincal__suggestion SET payee='kept offline' WHERE id=?1", [&suggestion.to_string()]).unwrap();
    assert!(device.has_unsent().unwrap());
    let before = slots(device.conn());
    let old_slot = before.iter().find(|(_, name)| name == "fincal__suggestion").unwrap().0;
    assert!(before.iter().any(|(slot, _)| *slot > old_slot), "the changed table is not the last one");
    drop(device);

    let mut device = Device::open(rusqlite::Connection::open(&path).unwrap(), current.clone()).unwrap();
    assert_eq!(slots(device.conn()), before, "the native upgrade preserves every table slot");
    assert_eq!(device.conn().query_row("SELECT payee FROM fincal__suggestion", [], |r| r.get::<_, String>(0)).unwrap(), "kept offline");
    assert!(device.has_unsent().unwrap(), "opening the new schema keeps the unsent edit");
    hub = Hub::open(hub.into_conn(), current.clone()).unwrap();
    assert_eq!(slots(hub.conn()), slots(device.conn()));
    sync(&mut hub, &mut device);
    assert!(!device.has_unsent().unwrap());
    assert_eq!(hub.conn().query_row("SELECT payee FROM fincal__suggestion", [], |r| r.get::<_, String>(0)).unwrap(), "kept offline");
    let logs = hub.version().unwrap();
    drop(device);

    let device = Device::open(rusqlite::Connection::open(path).unwrap(), current).unwrap();
    assert!(!device.has_unsent().unwrap());
    assert_eq!(hub.version().unwrap(), logs, "restarting the migrated native app needs no further changes");
}

fn slots(c: &rusqlite::Connection) -> Vec<(i64, String)> {
    let mut q = c.prepare("SELECT t, name FROM _sync_schema WHERE c=0 ORDER BY t").unwrap();
    q.query_map([], |r| Ok((r.get(0)?, r.get(1)?))).unwrap().collect::<Result<Vec<_>, _>>().unwrap()
}
fn sync(hub: &mut Hub, device: &mut Device) {
    for _ in 0..100 {
        let request = device.request().unwrap();
        let reply = hub.handle(&user("asha").to_string(), &request).unwrap();
        match device.receive(&reply).unwrap() {
            Outcome::Repeat | Outcome::More(_) => {}
            Outcome::Done(report) => {
                assert!(report.refused.is_empty(), "{:?}", report.refused);
                return;
            }
        }
    }
    panic!("sync did not finish");
}
fn user(name: &str) -> twodb_contract::UserId {
    Id::derived("test.user", name)
}

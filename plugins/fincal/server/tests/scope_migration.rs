//! The exact production Fincal schema before suggestions became household-wide still opens.
use fincal::Fincal;
use twodb_sdk::{ContractInfo, Error, Id, Result};
use twodb_sdk_test::{TestKernel, user};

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

#[tokio::test]
async fn owner_suggestions_are_shared_without_losing_rows_or_sync_slots() {
    let folder = tempfile::tempdir().unwrap();
    let old = twodb_workspace::Tables { tables: old_fincal::Contract::TABLES.iter().map(|t| t()).collect(), ..Default::default() };
    let all = twodb_workspace::Workspaces::open(folder.path(), old, Default::default()).unwrap();
    let asha = user("the owner");
    let id = all.create("Fincal before sharing", asha).await.unwrap().id();
    let account = Id::<fincal_api::AccountRow>::new();
    let suggestion = Id::<fincal_api::SuggestionRow>::new();
    all.get(id).unwrap().transaction({
        let account = account.to_string();
        let suggestion = suggestion.to_string();
        move |c| {
            c.execute(
                "INSERT INTO fincal__account(id, owner_id, name, kind, institution, color, opening, opened_on, in_net_worth, place, archived)
                 VALUES(?1, ?2, 'Home', 'bank', '', '', 1000, '2026-01-01', 1, '', 0)",
                (&account, &asha.to_string()),
            ).map_err(Error::internal)?;
            c.execute(
                "INSERT INTO fincal__suggestion(id, owner_id, source, source_id, account_id, kind, amount, day, payee, method, state, created_at)
                 VALUES(?1, ?2, 'repeat', 'old', ?3, 'expense', 250, '2027-01-02', 'Keep me', 'upi', 'new', 1)",
                (&suggestion, &asha.to_string(), &account),
            ).map_err(Error::internal)?;
            Ok::<(), Error>(())
        }
    }).await.unwrap();
    let before: Vec<(i64, String)> = {
        let db = rusqlite::Connection::open(folder.path().join(id.to_string()).join("db.sqlite")).unwrap();
        let mut q = db.prepare("SELECT t, name FROM _sync_schema WHERE c = 0 ORDER BY t").unwrap();
        q.query_map([], |r| Ok((r.get(0)?, r.get(1)?))).unwrap().collect::<Result<Vec<_>, _>>().unwrap()
    };
    drop(all);

    let t = TestKernel::start_in(folder.path(), |k| k.plugin::<Fincal>()).await;
    assert_eq!(t.workspace().id(), id);
    assert!(t.kernel().workspaces().broken_plugin(id, "fincal").is_none(), "Fincal must migrate, not quarantine");
    t.workspace()
        .transaction({
            let account = account.to_string();
            let suggestion = suggestion.to_string();
            move |c| {
                let found = c
                    .query_row("SELECT owner_id, source, account_id, payee FROM fincal__suggestion WHERE id=?1", [&suggestion], |r| {
                        Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?))
                    })
                    .unwrap();
                assert_eq!(found, (asha.to_string(), "repeat".into(), account, "Keep me".into()));
                assert_eq!(
                    c.query_row("SELECT kind FROM _sync_schema WHERE c=0 AND name='fincal__suggestion'", [], |r| r.get::<_, String>(0))
                        .unwrap(),
                    "id all"
                );
                let after = c
                    .prepare("SELECT t, name FROM _sync_schema WHERE c = 0 ORDER BY t")
                    .map_err(Error::internal)?
                    .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
                    .map_err(Error::internal)?
                    .collect::<std::result::Result<Vec<_>, _>>()
                    .map_err(Error::internal)?;
                assert_eq!(after, before, "all Fincal tables retain their stored sync slots");
                Ok::<(), Error>(())
            }
        })
        .await
        .unwrap();

    // A current app for another member gets the replayed historical suggestion, not only later edits.
    let mut bob = t.device::<fincal_api::Contract>("bob").await;
    bob.sync().await;
    let found = bob.get(&format!("SELECT payee FROM fincal__suggestion WHERE id='{suggestion}'"));
    assert_eq!(found, "Keep me");
    let versions = hub_version(folder.path(), id);
    drop(t);

    let t = TestKernel::start_in(folder.path(), |k| k.plugin::<Fincal>()).await;
    assert!(t.kernel().workspaces().broken_plugin(id, "fincal").is_none());
    assert_eq!(hub_version(folder.path(), id), versions, "restart does not duplicate the migration log");
}

fn hub_version(folder: &std::path::Path, id: twodb_sdk::WorkspaceId) -> i64 {
    rusqlite::Connection::open(folder.join(id.to_string()).join("db.sqlite"))
        .unwrap()
        .query_row("SELECT coalesce(max(v), 0) FROM _sync_log", [], |r| r.get(0))
        .unwrap()
}

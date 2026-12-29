//! Repeats, historical net worth, dues and cleanup jobs.
use crate::{Cx, Fincal, store::Store};
use fincal_api::*;
use fincal_core::{dates, net_worth_id, now, repeat_suggestion_id, repeat_transaction_id, repeats::Rule, store::save, wealth};
use std::collections::BTreeSet;
use twodb_sdk::prelude::*;

const DAY: i64 = 86_400_000;
pub fn register(r: &mut Registrar<Fincal>) {
    r.every("repeats", Duration::from_secs(3600), repeats);
    r.cron("net_worth", "7 0 * * *", nightly_net_worth);
    r.cron("soon", "9 6 * * *", soon);
    r.cron("tidy", "13 3 * * *", tidy);
    r.job(update_net_worth);
}

async fn repeats(cx: Cx) -> Result<()> {
    let day = cx.now() / DAY;
    let today = chrono::DateTime::from_timestamp_millis(cx.now()).map(|t| t.date_naive()).unwrap_or_else(|| fincal_core::reports::today());
    let _ = day;
    cx.db()
        .unfiltered("create due repeats for their owners")
        .tx(move |tx| {
            let repeats = tx.all(RepeatRow::query().filter(RepeatRow::PAUSED.eq(false)))?;
            for repeat in repeats {
                let start = dates::day(&repeat.starts_on)?;
                let Some(rule) = Rule::parse(&repeat.repeats) else { continue };
                for due in rule.between(start, today, today, 1) {
                    if repeat.ends_on.as_deref().is_some_and(|end| due.to_string().as_str() > end) {
                        continue;
                    }
                    if repeat.automatic {
                        let id = repeat_transaction_id(repeat.id, &due.to_string());
                        if tx.get::<TransactionRow>(&id)?.is_some() {
                            continue;
                        }
                        let transaction = TransactionRow {
                            id,
                            account_id: repeat.account_id,
                            kind: repeat.kind.clone(),
                            amount: repeat.amount,
                            day: due.to_string(),
                            payee_id: repeat.payee_id,
                            category_id: repeat.category_id,
                            to_account_id: repeat.to_account_id,
                            accepted: repeat.kind == "transfer"
                                && repeat.to_account_id.and_then(|id| tx.get::<AccountRow>(&id).ok().flatten()).is_some_and(|target| {
                                    tx.get::<AccountRow>(&repeat.account_id)
                                        .ok()
                                        .flatten()
                                        .is_some_and(|source| source.owner_id == target.owner_id)
                                }),
                            envelope_id: repeat.envelope_id,
                            loan_id: repeat.loan_id,
                            holding_id: repeat.holding_id,
                            note: repeat.name.clone(),
                            method: repeat.method.clone(),
                            reference: None,
                            repeat_id: Some(repeat.id),
                            created_at: now(),
                            edited_at: now(),
                        };
                        tx.insert(&transaction)?;
                        // A SIP with no current-day NAV is left as the cash transaction. The daily price
                        // fetch follows with a unit buy once a price exists (see prices::sip_for_repeat).
                    } else {
                        let id = repeat_suggestion_id(repeat.id, &due.to_string());
                        if tx.get::<SuggestionRow>(&id)?.is_some() {
                            continue;
                        }
                        let account = tx.get::<AccountRow>(&repeat.account_id)?.ok_or_else(fincal_core::not_found)?;
                        let payee = repeat
                            .payee_id
                            .and_then(|id| tx.get::<PayeeRow>(&id).ok().flatten())
                            .map(|p| p.name)
                            .unwrap_or_else(|| repeat.name.clone());
                        let suggestion = SuggestionRow {
                            id,
                            owner_id: account.owner_id,
                            source: "repeat".into(),
                            source_id: repeat.id.to_string(),
                            account_id: repeat.account_id,
                            kind: repeat.kind.clone(),
                            amount: repeat.amount,
                            day: due.to_string(),
                            to_account_id: repeat.to_account_id,
                            payee,
                            category_id: repeat.category_id,
                            method: repeat.method.clone(),
                            state: "waiting".into(),
                            transaction_id: None,
                            created_at: now(),
                        };
                        tx.insert(&suggestion)?;
                    }
                }
            }
            Ok(())
        })
        .await
}

async fn nightly_net_worth(cx: Cx) -> Result<()> {
    cx.db()
        .unfiltered("nightly net worth")
        .tx(|tx| {
            let owners: BTreeSet<_> = tx
                .all(AccountRow::query())?
                .into_iter()
                .map(|a| a.owner_id)
                .chain(tx.all(HoldingRow::query())?.into_iter().map(|h| h.owner_id))
                .chain(tx.all(LoanRow::query())?.into_iter().map(|l| l.owner_id))
                .collect();
            for owner in owners {
                tx.enqueue(UpdateNetWorth { owner, since: fincal_core::reports::today().to_string() })?;
            }
            Ok(())
        })
        .await
}
async fn update_net_worth(cx: Cx, job: UpdateNetWorth) -> Result<()> {
    cx.db()
        .unfiltered("server-maintained net worth")
        .tx(move |tx| {
            let today = fincal_core::reports::today();
            let mut at = dates::day(&job.since)?;
            if at > today {
                return Ok(());
            }
            // A changed historical row recalculates forward. Each row is derived by user/day and can be
            // replaced idempotently after a retry.
            while at <= today {
                let result = wealth::for_user(&Store(tx), job.owner, at)?;
                let row = NetWorthRow {
                    id: net_worth_id(job.owner, &job.since),
                    owner_id: job.owner,
                    day: at.to_string(),
                    cash: result.cash,
                    cards: result.cards,
                    loans: result.loans,
                    holdings: Json(result.holdings),
                };
                let row = NetWorthRow { id: net_worth_id(job.owner, &at.to_string()), ..row };
                save(&Store(tx), row)?;
                at = dates::add_days(at, 1).ok_or_else(|| fincal_core::invalid("The net-worth calendar is exhausted."))?;
            }
            Ok(())
        })
        .await
}

async fn soon(cx: Cx) -> Result<()> {
    // Upcoming calculation is shared; push transport, when installed, receives only ids and generic
    // labels through the framework. This schedule intentionally creates no finance rows.
    cx.db()
        .unfiltered("calculate upcoming dues")
        .tx(|tx| {
            let _ = wealth::upcoming(&Store(tx), &Who::Household, fincal_core::reports::today(), 3)?;
            Ok(())
        })
        .await
}
async fn tidy(cx: Cx) -> Result<()> {
    let cutoff = now() - 90 * DAY;
    cx.db()
        .unfiltered("remove dismissed suggestions and old generated exports")
        .tx(move |tx| {
            for suggestion in tx.all(SuggestionRow::query().filter(SuggestionRow::STATE.eq("dismissed")))? {
                if suggestion.created_at < cutoff {
                    tx.delete::<SuggestionRow>(&suggestion.id)?;
                }
            }
            for export in tx.all(ExportRow::query())? {
                tx.delete::<ExportRow>(&export.id)?;
            }
            Ok(())
        })
        .await
}

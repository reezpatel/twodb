//! Reactions to method and offline edits. These writes are server-authoritative and intentionally
//! bypass user checks, as the framework's on_change hooks are designed to do.
use crate::{Fincal, Tx, store::Store};
use fincal_api::*;
use fincal_core::{now, reports, transfer_suggestion_id};
use std::collections::BTreeSet;
use twodb_sdk::prelude::*;

pub fn register(r: &mut Registrar<Fincal>) {
    r.on_change(transaction);
    r.on_change(budget_notice);
    r.on_change(queue_net_worth);
}
fn transaction(tx: &Tx, change: &Change<TransactionRow>) -> Result<()> {
    if let Some(new) = &change.new {
        if change.old.is_none() {
            tx.emit(TransactionAdded { transaction: new.id, account: new.account_id })?;
        }
        if new.kind == "transfer"
            && let Some(to_id) = new.to_account_id
        {
            let source = tx.get::<AccountRow>(&new.account_id)?.ok_or_else(fincal_core::not_found)?;
            let target = tx.get::<AccountRow>(&to_id)?.ok_or_else(fincal_core::not_found)?;
            if source.owner_id != target.owner_id {
                let id = transfer_suggestion_id(new.id);
                if new.accepted {
                    if tx.get::<SuggestionRow>(&id)?.is_some() {
                        tx.edit(&id, |s: &mut SuggestionRow| {
                            s.state = "accepted".into();
                            s.transaction_id = Some(new.id);
                        })?;
                    }
                } else if change.old.as_ref().is_none_or(|old| !old.accepted) {
                    let payee = new.payee_id.and_then(|id| tx.get::<PayeeRow>(&id).ok().flatten()).map(|p| p.name).unwrap_or_default();
                    let suggestion = SuggestionRow {
                        id,
                        owner_id: target.owner_id,
                        source: "transfer".into(),
                        source_id: new.id.to_string(),
                        account_id: to_id,
                        kind: "income".into(),
                        amount: new.amount,
                        day: new.day.clone(),
                        to_account_id: Some(new.account_id),
                        payee,
                        category_id: new.category_id,
                        method: new.method.clone(),
                        state: "waiting".into(),
                        transaction_id: None,
                        created_at: now(),
                    };
                    if tx.get::<SuggestionRow>(&id)?.is_some() {
                        tx.edit(&id, |s: &mut SuggestionRow| *s = suggestion.clone())?;
                    } else {
                        tx.insert(&suggestion)?;
                    }
                }
            }
        }
    }
    if change.new.is_none()
        && let Some(old) = &change.old
    {
        let id = transfer_suggestion_id(old.id);
        if let Some(suggestion) = tx.get::<SuggestionRow>(&id)?
            && suggestion.state == "waiting"
        {
            tx.delete::<SuggestionRow>(&id)?;
        }
    }
    Ok(())
}
fn budget_notice(tx: &Tx, change: &Change<TransactionRow>) -> Result<()> {
    let Some(new) = &change.new else { return Ok(()) };
    let Some(category) = new.category_id else { return Ok(()) };
    if new.kind != "expense" {
        return Ok(());
    }
    let month = fincal_core::month_of(&new.day)?;
    for info in reports::list_budgets(&Store(tx), ListBudgets { who: Who::Household, month: month.clone() })?
        .into_iter()
        .filter(|b| b.budget.category_id == category)
    {
        let before = change
            .old
            .as_ref()
            .filter(|old| old.kind == "expense" && old.category_id == Some(category) && old.day.starts_with(&month))
            .map(|old| old.amount)
            .unwrap_or(0);
        let previous = info.spent.saturating_sub(before);
        let threshold = |percent: i64| info.budget.amount.saturating_mul(percent) / 100;
        if (previous < threshold(80) && info.spent >= threshold(80)) || (previous < info.budget.amount && info.spent >= info.budget.amount)
        {
            tx.emit(BudgetExceeded { budget: info.budget.id, month: month.clone() })?;
        }
    }
    Ok(())
}
fn queue_net_worth(tx: &Tx, change: &Change<TransactionRow>) -> Result<()> {
    let mut jobs = BTreeSet::new();
    for row in [&change.old, &change.new].into_iter().flatten() {
        let account = tx.get::<AccountRow>(&row.account_id)?;
        if let Some(account) = account {
            jobs.insert((account.owner_id, row.day.clone()));
        }
        if let Some(to) = row.to_account_id
            && let Some(account) = tx.get::<AccountRow>(&to)?
        {
            jobs.insert((account.owner_id, row.day.clone()));
        }
    }
    for (owner, since) in jobs {
        tx.enqueue(UpdateNetWorth { owner, since }.key(format!("{owner}/changed")))?;
    }
    Ok(())
}

//! Suggestion listing and explicit accept/edit/dismiss/join operations.
use crate::{
    accounts, invalid, mutations, not_found, now, page_size,
    store::{Changes, Rows, save},
};
use fincal_api::*;
use twodb_contract::{Id, Result, Row};

pub fn list(s: &impl Rows, r: ListSuggestions) -> Result<SuggestionPage> {
    if !["waiting", "dismissed", "accepted"].contains(&r.state.as_str()) {
        return Err(invalid("Suggestion state is waiting, dismissed or accepted."));
    }
    let mut rows = s.all(SuggestionRow::query().filter(SuggestionRow::OWNER_ID.eq(s.user()?)).filter(SuggestionRow::STATE.eq(r.state)))?;
    let total = rows.len() as u64;
    rows.sort_by(|a, b| (&a.day, &a.id).cmp(&(&b.day, &b.id)));
    rows.retain(|suggestion| r.after.as_ref().is_none_or(|after| format!("{}|{}", suggestion.day, suggestion.id) > *after));
    let count = page_size(r.count);
    let more = rows.len() > count;
    rows.truncate(count);
    let next = more.then(|| rows.last().map(|s| format!("{}|{}", s.day, s.id))).flatten();
    let suggestions = rows
        .into_iter()
        .map(|suggestion| {
            let mut like = vec![];
            for t in s.all(TransactionRow::query().filter(TransactionRow::ACCOUNT_ID.eq(suggestion.account_id)))? {
                let close_day = crate::dates::day(&t.day)
                    .ok()
                    .zip(crate::dates::day(&suggestion.day).ok())
                    .is_some_and(|(a, b)| crate::dates::days_between(a, b).abs() <= 3);
                if t.amount == suggestion.amount && t.kind == suggestion.kind && close_day {
                    like.push(accounts::transaction_info(s, t)?);
                }
            }
            like.truncate(10);
            Ok(SuggestionInfo { suggestion, like })
        })
        .collect::<Result<Vec<_>>>()?;
    Ok(SuggestionPage { suggestions, next, total })
}

fn owned(s: &impl Rows, id: Id<SuggestionRow>) -> Result<SuggestionRow> {
    let suggestion = s.get::<SuggestionRow>(&id)?.ok_or_else(not_found)?;
    if suggestion.owner_id != s.user()? {
        return Err(crate::not_yours());
    }
    Ok(suggestion)
}

pub fn accept(s: &impl Changes, r: AcceptSuggestions) -> Result<Vec<TransactionInfo>> {
    if r.ids.len() > 500 {
        return Err(invalid("At most 500 suggestions can be accepted at once."));
    }
    let mut result = vec![];
    for id in r.ids {
        let suggestion = owned(s, id)?;
        if suggestion.state != "waiting" {
            continue;
        }
        if let Some(transaction) = match suggestion.transaction_id {
            Some(id) => s.get::<TransactionRow>(&id)?,
            None => None,
        } {
            result.push(accounts::transaction_info(s, transaction)?);
            continue;
        }
        let transaction = TransactionRow {
            id: Id::derived("fincal.suggestion_transaction", &id.to_string()),
            account_id: suggestion.account_id,
            kind: suggestion.kind.clone(),
            amount: suggestion.amount,
            day: suggestion.day.clone(),
            payee_id: None,
            category_id: suggestion.category_id,
            to_account_id: suggestion.to_account_id,
            accepted: false,
            envelope_id: None,
            loan_id: None,
            holding_id: None,
            note: String::new(),
            method: suggestion.method.clone(),
            reference: None,
            repeat_id: if suggestion.source == "repeat" { suggestion.source_id.parse().ok() } else { None },
            created_at: now(),
            edited_at: now(),
        };
        let mut saved = mutations::save_transaction(
            s,
            SaveTransaction { transaction, payee: Some(suggestion.payee.clone()), tags: vec![], fields: vec![] },
        )?;
        if saved.transaction.kind == "transfer" {
            let me = s.user()?;
            // Accepting an incoming transfer sets accepted as the destination owner in one transaction.
            if saved.transaction.to_account_id.and_then(|id| s.get::<AccountRow>(&id).ok().flatten()).is_some_and(|a| a.owner_id == me) {
                saved = mutations::save_transaction(
                    s,
                    SaveTransaction {
                        transaction: TransactionRow { accepted: true, ..saved.transaction },
                        payee: None,
                        tags: saved.tags,
                        fields: saved.fields,
                    },
                )?;
            }
        }
        s.edit(&id, |row: &mut SuggestionRow| {
            row.state = "accepted".into();
            row.transaction_id = Some(saved.transaction.id);
        })?;
        result.push(saved);
    }
    Ok(result)
}

pub fn save_suggestion(s: &impl Changes, r: SaveSuggestion) -> Result<()> {
    let old = owned(s, r.suggestion.id)?;
    let mut new = r.suggestion;
    new.transaction_id = old.transaction_id;
    save(s, new)
}
pub fn join(s: &impl Changes, r: JoinSuggestion) -> Result<()> {
    let suggestion = owned(s, r.id)?;
    if suggestion.state != "waiting" {
        return Err(invalid("Only a waiting suggestion can be joined."));
    }
    let transaction = s.get::<TransactionRow>(&r.transaction)?.ok_or_else(not_found)?;
    if transaction.account_id != suggestion.account_id || transaction.amount != suggestion.amount || transaction.kind != suggestion.kind {
        return Err(invalid("This transaction has a different account, amount or direction."));
    }
    // Server-side provenance update is explicitly allowed by the method, not by a generic offline
    // suggestion edit. The server adapter performs the row replacement after the core check.
    s.edit(&suggestion.id, |row: &mut SuggestionRow| {
        row.state = "accepted".into();
        row.transaction_id = Some(transaction.id);
    })
    .map(drop)
}
pub fn dismiss(s: &impl Changes, r: DismissSuggestions) -> Result<()> {
    if r.ids.len() > 500 {
        return Err(invalid("At most 500 suggestions can be changed at once."));
    }
    for id in r.ids {
        let old = owned(s, id)?;
        let state = if r.back { "waiting" } else { "dismissed" };
        s.edit(&id, |suggestion: &mut SuggestionRow| suggestion.state = state.into())?;
        let _ = old;
    }
    Ok(())
}

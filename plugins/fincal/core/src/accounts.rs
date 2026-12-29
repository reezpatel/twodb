//! Account balances, card dues and reconciliation, including likely causes without automatic fixes.
use crate::{dates, invalid, not_found, repeats::Rule, store::Rows};
use chrono::{Datelike, NaiveDate};
use fincal_api::*;
use std::collections::{BTreeMap, BTreeSet};
use twodb_contract::Row;
use twodb_contract::{Id, Result};

pub fn account(s: &impl Rows, id: Id<AccountRow>) -> Result<AccountRow> {
    s.get(&id)?.ok_or_else(not_found)
}

pub fn signed_amount(transaction: &TransactionRow, account: Id<AccountRow>) -> i64 {
    if transaction.account_id == account {
        match transaction.kind.as_str() {
            "income" => transaction.amount,
            "expense" | "transfer" => -transaction.amount,
            _ => 0,
        }
    } else if transaction.kind == "transfer" && transaction.accepted && transaction.to_account_id == Some(account) {
        transaction.amount
    } else {
        0
    }
}

pub fn balance(account: &AccountRow, transactions: &[TransactionRow], through: Option<NaiveDate>) -> i64 {
    let opening = account.opening as i128;
    let sum: i128 = transactions
        .iter()
        .filter(|t| {
            through.is_none_or(|d| dates::day(&t.day).is_ok_and(|at| at <= d && at >= dates::day(&account.opened_on).unwrap_or(at)))
        })
        .map(|t| signed_amount(t, account.id) as i128)
        .sum();
    opening.saturating_add(sum).clamp(i64::MIN as i128, i64::MAX as i128) as i64
}

pub fn account_transactions(s: &impl Rows, id: Id<AccountRow>) -> Result<Vec<TransactionRow>> {
    let mut all = s.all(TransactionRow::query().filter(TransactionRow::ACCOUNT_ID.eq(id)))?;
    all.extend(s.all(TransactionRow::query().filter(TransactionRow::TO_ACCOUNT_ID.eq(id)))?);
    all.sort_by(|a, b| (&a.day, &a.id).cmp(&(&b.day, &b.id)));
    all.dedup_by(|a, b| a.id == b.id);
    Ok(all)
}

pub fn transaction_info(s: &impl Rows, transaction: TransactionRow) -> Result<TransactionInfo> {
    let mut tags: Vec<_> = s
        .all(TransactionTagRow::query().filter(TransactionTagRow::TRANSACTION_ID.eq(transaction.id)))?
        .into_iter()
        .map(|t| t.tag)
        .collect();
    tags.sort();
    let payee = match transaction.payee_id {
        Some(id) => s.get::<PayeeRow>(&id)?,
        None => None,
    }
    .map(|p| p.name)
    .unwrap_or_default();
    let mut fields = s.all(TransactionFieldRow::query().filter(TransactionFieldRow::TRANSACTION_ID.eq(transaction.id)))?;
    fields.sort_by(|a, b| (&a.place, &a.id).cmp(&(&b.place, &b.id)));
    let files = s.all(TransactionFileRow::query().filter(TransactionFileRow::TRANSACTION_ID.eq(transaction.id)))?;
    Ok(TransactionInfo { transaction, payee, tags, fields, files })
}

pub fn info(s: &impl Rows, account: AccountRow, today: NaiveDate) -> Result<AccountInfo> {
    let transactions = account_transactions(s, account.id)?;
    let mut reconciliations = s.all(ReconciliationRow::query().filter(ReconciliationRow::ACCOUNT_ID.eq(account.id)))?;
    reconciliations.sort_by(|a, b| a.day.cmp(&b.day));
    let last = reconciliations.last().cloned();
    let mut changed_since = None;
    let mut difference = None;
    for r in &reconciliations {
        let now = balance(&account, &transactions, dates::day(&r.day).ok());
        let current = r.balance.saturating_sub(now);
        if current != r.difference {
            changed_since.get_or_insert_with(|| r.day.clone());
        }
    }
    if let Some(last) = &last {
        difference = Some(last.balance.saturating_sub(balance(&account, &transactions, dates::day(&last.day).ok())));
    }
    let due = card_due(&account, &transactions, today)?;
    Ok(AccountInfo { balance: balance(&account, &transactions, None), account, last_reconciled: last, changed_since, difference, due })
}

fn card_due(account: &AccountRow, transactions: &[TransactionRow], today: NaiveDate) -> Result<Option<CardDue>> {
    if account.kind != "card" {
        return Ok(None);
    }
    let due_day = account.due_day.ok_or_else(|| invalid("A card needs a due day."))?;
    let this_month = today.with_day(1).ok_or_else(|| invalid("Invalid current date."))?;
    let mut due = dates::on_day(this_month, due_day).unwrap();
    if due < today {
        due = dates::on_day(dates::add_months(this_month, 1).unwrap(), due_day).unwrap();
    }
    let statement = account.statement_day.and_then(|d| dates::on_day(this_month, d));
    let statement = match statement {
        Some(d) if d < due => d,
        Some(_) => dates::on_day(dates::add_months(this_month, -1).unwrap(), account.statement_day.unwrap()).unwrap(),
        None => dates::add_days(due, -20).unwrap(),
    };
    let owed = balance(account, transactions, Some(statement));
    Ok(Some(CardDue { amount: (-owed).max(0), day: due.to_string() }))
}

pub fn compare(s: &impl Rows, request: CompareAccount) -> Result<Comparison> {
    let account = account(s, request.id)?;
    let day = dates::day(&request.day)?;
    let mut reconciliations = s.all(ReconciliationRow::query().filter(ReconciliationRow::ACCOUNT_ID.eq(account.id)))?;
    reconciliations.retain(|r| dates::day(&r.day).is_ok_and(|d| d < day));
    reconciliations.sort_by(|a, b| a.day.cmp(&b.day));
    let last = reconciliations.last().cloned();
    let first = last
        .as_ref()
        .map(|r| dates::day(&r.day))
        .transpose()?
        .map(|d| dates::add_days(d, 1).unwrap())
        .unwrap_or(dates::day(&account.opened_on)?);
    let all = account_transactions(s, account.id)?;
    let current: Vec<_> = all.iter().filter(|t| dates::day(&t.day).is_ok_and(|d| d >= first && d <= day)).cloned().collect();
    let previous_balance = match &last {
        Some(last) => last.balance.saturating_sub(last.difference),
        None => balance(&account, &all, dates::add_days(first, -1)),
    };
    let difference =
        request.balance.saturating_sub(previous_balance).saturating_sub(current.iter().map(|t| signed_amount(t, account.id)).sum::<i64>());
    let changed_before = reconciliations
        .iter()
        .map(|r| {
            let calculated = r.balance.saturating_sub(balance(&account, &all, dates::day(&r.day).ok()));
            calculated.saturating_sub(r.difference)
        })
        .sum();
    let causes = if difference == 0 { vec![] } else { causes(s, &account, first, day, difference, &current, &last)? };
    Ok(Comparison { last, difference, changed_before, causes })
}

fn causes(
    s: &impl Rows,
    account: &AccountRow,
    first: NaiveDate,
    day: NaiveDate,
    difference: i64,
    current: &[TransactionRow],
    last: &Option<ReconciliationRow>,
) -> Result<Vec<Cause>> {
    let mut found = vec![];
    for repeat in s.all(RepeatRow::query().filter(RepeatRow::ACCOUNT_ID.eq(account.id)).filter(RepeatRow::PAUSED.eq(false)))? {
        let Some(rule) = Rule::parse(&repeat.repeats) else { continue };
        for due in rule.between(dates::day(&repeat.starts_on)?, first, day, 1000) {
            if repeat.ends_on.as_deref().is_some_and(|end| due.to_string().as_str() > end) {
                continue;
            }
            if current.iter().any(|t| t.repeat_id == Some(repeat.id)) {
                continue;
            }
            let missing = Cause::MissingRepeat { repeat: repeat.clone(), day: due.to_string() };
            if repeat.amount == difference.abs() {
                found.insert(0, missing);
            } else {
                found.push(missing);
            }
        }
    }
    if let Some(me) = s.user().ok() {
        for suggestion in s.all(SuggestionRow::query().filter(SuggestionRow::OWNER_ID.eq(me)).filter(SuggestionRow::STATE.eq("waiting")))? {
            if suggestion.account_id == account.id && dates::day(&suggestion.day).is_ok_and(|d| d >= first && d <= day) {
                found.push(Cause::Waiting { suggestion });
            }
        }
    }
    for (n, t) in current.iter().enumerate() {
        for other in current.iter().skip(n + 1) {
            if t.amount == other.amount && t.kind == other.kind && t.payee_id == other.payee_id && t.account_id == other.account_id {
                let a = dates::day(&t.day)?;
                let b = dates::day(&other.day)?;
                if dates::days_between(a, b).abs() <= 3 {
                    found.push(Cause::Twice { first: transaction_info(s, t.clone())?, second: transaction_info(s, other.clone())? });
                }
            }
        }
        if ["expense", "income"].contains(&t.kind.as_str())
            && difference == t.amount.saturating_mul(2) * if t.kind == "expense" { 1 } else { -1 }
        {
            found.push(Cause::WrongWay { transaction: transaction_info(s, t.clone())? });
        }
        for amount in typo_amounts(t.amount) {
            let actual = if t.kind == "income" { amount - t.amount } else { t.amount - amount };
            if actual == difference {
                found.push(Cause::Typo { transaction: transaction_info(s, t.clone())?, amount });
            }
        }
        let at = dates::day(&t.day)?;
        if dates::days_between(at, day).abs() <= 3 && t.amount == difference.abs() && last.as_ref().is_none_or(|r| r.day != t.day) {
            found.push(Cause::NearDay { transaction: transaction_info(s, t.clone())? });
        }
    }
    found.truncate(10);
    Ok(found)
}

fn typo_amounts(amount: i64) -> BTreeSet<i64> {
    let text = amount.to_string();
    let chars: Vec<_> = text.chars().collect();
    let mut result = BTreeSet::new();
    for n in 0..chars.len().saturating_sub(1) {
        let mut changed = chars.clone();
        changed.swap(n, n + 1);
        if let Ok(v) = changed.into_iter().collect::<String>().parse() {
            result.insert(v);
        }
    }
    result.insert(amount.saturating_mul(10));
    if amount % 10 == 0 {
        result.insert(amount / 10);
    }
    result.remove(&amount);
    result
}

/// Deterministic test helper: changing the opening and all movements conserves transfers.
pub fn total_delta(before: &BTreeMap<Id<AccountRow>, i64>, after: &BTreeMap<Id<AccountRow>, i64>) -> i64 {
    before
        .keys()
        .chain(after.keys())
        .copied()
        .collect::<BTreeSet<_>>()
        .into_iter()
        .map(|id| after.get(&id).unwrap_or(&0).saturating_sub(*before.get(&id).unwrap_or(&0)))
        .sum()
}

#[cfg(test)]
mod tests {
    use super::*;
    fn tx(id: Id<TransactionRow>, account: Id<AccountRow>, kind: &str, amount: i64, day: &str) -> TransactionRow {
        TransactionRow {
            id,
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
            method: "other".into(),
            reference: None,
            repeat_id: None,
            created_at: 1,
            edited_at: 1,
        }
    }
    #[test]
    fn balances_include_accepted_transfers_once() {
        let a = Id::new();
        let b = Id::new();
        let account = AccountRow {
            id: a,
            owner_id: Id::new(),
            name: "Bank".into(),
            kind: "bank".into(),
            institution: String::new(),
            color: "#112233".into(),
            opening: 1000,
            opened_on: "2026-01-01".into(),
            credit_limit: None,
            statement_day: None,
            due_day: None,
            in_net_worth: true,
            place: "a0".into(),
            archived: false,
        };
        let mut t = tx(Id::new(), a, "transfer", 300, "2026-01-03");
        t.to_account_id = Some(b);
        t.accepted = true;
        assert_eq!(balance(&account, &[t.clone()], None), 700);
        let account = AccountRow { id: b, opening: 0, ..account };
        assert_eq!(balance(&account, &[t], None), 300);
    }
    #[test]
    fn random_transactions_conserve_transfers() {
        let a = Id::new();
        let b = Id::new();
        let make = |id, opening| AccountRow {
            id,
            owner_id: Id::new(),
            name: "Bank".into(),
            kind: "bank".into(),
            institution: String::new(),
            color: String::new(),
            opening,
            opened_on: "2020-01-01".into(),
            credit_limit: None,
            statement_day: None,
            due_day: None,
            in_net_worth: true,
            place: "a0".into(),
            archived: false,
        };
        let (aa, bb) = (make(a, 10_000), make(b, 20_000));
        let mut all = vec![];
        let mut income = 0i64;
        let mut expense = 0i64;
        let mut seed = 17u64;
        for n in 0..1000 {
            seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1);
            let source = if seed & 1 == 0 { a } else { b };
            let amount = ((seed >> 32) % 100_000 + 1) as i64;
            let kind = match seed % 3 {
                0 => "income",
                1 => "expense",
                _ => "transfer",
            };
            let mut t = tx(Id::derived("random.tx", &n.to_string()), source, kind, amount, "2026-01-01");
            if kind == "income" {
                income += amount;
            }
            if kind == "expense" {
                expense += amount;
            }
            if kind == "transfer" {
                t.to_account_id = Some(if source == a { b } else { a });
                t.accepted = true;
            }
            all.push(t);
        }
        let left = balance(&aa, &all, None) + balance(&bb, &all, None);
        assert_eq!(left, 30_000 + income - expense);
        assert!(all.iter().all(|t| t.amount > 0 && t.amount == t.amount as i64));
    }
}

//! Net worth, spending reports and upcoming dues.
use crate::{
    accounts, dates, holdings, includes,
    repeats::Rule,
    reports::{self},
    store::Rows,
};
use chrono::{Datelike, NaiveDate};
use fincal_api::*;
use std::collections::{BTreeMap, BTreeSet};
use twodb_contract::Result;
use twodb_contract::Row;

pub fn total(s: &impl Rows, who: &Who, on: NaiveDate) -> Result<i64> {
    let mut total = 0i64;
    for account in s.all(AccountRow::query())? {
        if account.in_net_worth && includes(who, account.owner_id) {
            let transactions = accounts::account_transactions(s, account.id)?;
            total = total.saturating_add(accounts::balance(&account, &transactions, Some(on)));
        }
    }
    for holding in s.all(HoldingRow::query())? {
        if includes(who, holding.owner_id) && !holding.archived {
            total = total.saturating_add(holdings::holding_info(s, holding, on)?.value);
        }
    }
    for loan in s.all(LoanRow::query())? {
        if includes(who, loan.owner_id) && !loan.archived {
            total = total.saturating_sub(reports::loan_info(s, loan, on)?.owed);
        }
    }
    Ok(total)
}

pub fn for_user(s: &impl Rows, owner: twodb_contract::UserId, on: NaiveDate) -> Result<NetWorthDay> {
    let mut cash: i64 = 0;
    let mut cards: i64 = 0;
    for account in s.all(AccountRow::query().filter(AccountRow::OWNER_ID.eq(owner)))? {
        if !account.in_net_worth {
            continue;
        }
        let value = accounts::balance(&account, &accounts::account_transactions(s, account.id)?, Some(on));
        if account.kind == "card" {
            cards = cards.saturating_add(value);
        } else {
            cash = cash.saturating_add(value);
        }
    }
    let mut loans: i64 = 0;
    for loan in s.all(LoanRow::query().filter(LoanRow::OWNER_ID.eq(owner)))? {
        if !loan.archived {
            loans = loans.saturating_sub(reports::loan_info(s, loan, on)?.owed);
        }
    }
    let mut kinds = BTreeMap::<String, i64>::new();
    for holding in s.all(HoldingRow::query().filter(HoldingRow::OWNER_ID.eq(owner)))? {
        if holding.archived {
            continue;
        }
        let value = holdings::holding_info(s, holding.clone(), on)?.value;
        *kinds.entry(holding.kind).or_default() = kinds.get(&holding.kind).unwrap_or(&0).saturating_add(value);
    }
    let holdings: Vec<_> = kinds.into_iter().map(|(kind, value)| KindValue { kind, value }).collect();
    let total = cash.saturating_add(cards).saturating_add(loans).saturating_add(holdings.iter().map(|h| h.value).sum::<i64>());
    Ok(NetWorthDay { day: on.to_string(), cash, cards, loans, holdings, total })
}

pub fn net_worth(s: &impl Rows, r: GetNetWorth) -> Result<Vec<NetWorthDay>> {
    let first = dates::day(&r.first_day)?;
    let last = dates::day(&r.last_day)?;
    if last < first || dates::days_between(first, last) > 3660 {
        return Err(crate::invalid("The net-worth range must be increasing and at most ten years."));
    }
    let owners: Vec<_> = match r.who {
        Who::Person { user } => vec![user],
        Who::Household => s
            .all(AccountRow::query())?
            .into_iter()
            .map(|a| a.owner_id)
            .chain(s.all(HoldingRow::query())?.into_iter().map(|h| h.owner_id))
            .collect::<BTreeSet<_>>()
            .into_iter()
            .collect(),
    };
    let mut days = vec![];
    let mut at = first;
    loop {
        let per_user = owners.iter().map(|owner| for_user(s, *owner, at)).collect::<Result<Vec<_>>>()?;
        days.push(combine(at, per_user));
        if at == last {
            break;
        }
        at = dates::add_days(at, 1).ok_or_else(|| crate::invalid("The date range is too large."))?;
    }
    Ok(days)
}
fn combine(day: NaiveDate, users: Vec<NetWorthDay>) -> NetWorthDay {
    let mut holdings = BTreeMap::<String, i64>::new();
    let mut total: i64 = 0;
    let mut cash: i64 = 0;
    let mut cards: i64 = 0;
    let mut loans: i64 = 0;
    for user in users {
        cash = cash.saturating_add(user.cash);
        cards = cards.saturating_add(user.cards);
        loans = loans.saturating_add(user.loans);
        total = total.saturating_add(user.total);
        for value in user.holdings {
            *holdings.entry(value.kind).or_default() = holdings.get(&value.kind).unwrap_or(&0).saturating_add(value.value);
        }
    }
    NetWorthDay {
        day: day.to_string(),
        cash,
        cards,
        loans,
        holdings: holdings.into_iter().map(|(kind, value)| KindValue { kind, value }).collect(),
        total,
    }
}

pub fn spending(s: &impl Rows, r: GetSpending) -> Result<Vec<SpendingCell>> {
    dates::month(&r.first_month)?;
    dates::month(&r.last_month)?;
    if r.first_month > r.last_month || dates::months_between(&r.first_month, &r.last_month)? > 120 {
        return Err(crate::invalid("The spending range must be increasing and at most ten years."));
    }
    let accounts: BTreeMap<_, _> = s.all(AccountRow::query())?.into_iter().map(|a| (a.id, a)).collect();
    let mut cells = BTreeMap::<(String, String, Option<_>), i64>::new();
    for t in s.all(TransactionRow::query())? {
        if !["income", "expense"].contains(&t.kind.as_str()) || !accounts.get(&t.account_id).is_some_and(|a| includes(&r.who, a.owner_id)) {
            continue;
        }
        let month = t.day[..7].to_string();
        if month < r.first_month || month > r.last_month {
            continue;
        }
        *cells.entry((month, t.kind.clone(), t.category_id)).or_default() += t.amount;
    }
    Ok(cells.into_iter().map(|((month, kind, category), amount)| SpendingCell { month, kind, category, amount }).collect())
}

pub fn upcoming(s: &impl Rows, who: &Who, from: NaiveDate, days: i64) -> Result<Vec<Upcoming>> {
    let until = dates::add_days(from, days).ok_or_else(|| crate::invalid("The upcoming range is too large."))?;
    let mut result = vec![];
    let accounts: BTreeMap<_, _> = s.all(AccountRow::query())?.into_iter().map(|a| (a.id, a)).collect();
    for account in accounts.values() {
        if includes(who, account.owner_id) && account.kind == "card" && !account.archived {
            if let Some(due) = dates::on_day(from.with_day(1).unwrap(), account.due_day.unwrap_or(1)) {
                let due =
                    if due < from { dates::on_day(dates::add_months(due, 1).unwrap(), account.due_day.unwrap_or(1)).unwrap() } else { due };
                if due <= until {
                    let balance = accounts::balance(account, &accounts::account_transactions(s, account.id)?, Some(from));
                    result.push(Upcoming {
                        kind: "card".into(),
                        name: account.name.clone(),
                        day: due.to_string(),
                        amount: (-balance).max(0),
                        id: account.id.to_string(),
                    });
                }
            }
        }
    }
    for repeat in s.all(RepeatRow::query().filter(RepeatRow::PAUSED.eq(false)))? {
        if !accounts.get(&repeat.account_id).is_some_and(|a| includes(who, a.owner_id)) {
            continue;
        }
        if let Some(rule) = Rule::parse(&repeat.repeats) {
            for day in rule.between(dates::day(&repeat.starts_on)?, from, until, 100) {
                if repeat.ends_on.as_deref().is_none_or(|end| day.to_string().as_str() <= end) {
                    result.push(Upcoming {
                        kind: "repeat".into(),
                        name: repeat.name.clone(),
                        day: day.to_string(),
                        amount: repeat.amount,
                        id: repeat.id.to_string(),
                    });
                }
            }
        }
    }
    for loan in s.all(LoanRow::query())? {
        if includes(who, loan.owner_id) && !loan.archived {
            if let Some(mut due) = dates::on_day(from.with_day(1).unwrap(), loan.due_day) {
                if due < from {
                    due = dates::on_day(dates::add_months(due, 1).unwrap(), loan.due_day).unwrap();
                }
                if due <= until {
                    result.push(Upcoming {
                        kind: "loan".into(),
                        name: loan.name.clone(),
                        day: due.to_string(),
                        amount: loan.emi,
                        id: loan.id.to_string(),
                    });
                }
            }
        }
    }
    for holding in s.all(HoldingRow::query())? {
        if includes(who, holding.owner_id)
            && !holding.archived
            && let Some(deposit) = &holding.deposit.0
        {
            let end = dates::day(&deposit.ends_on)?;
            if end >= from && end <= until {
                result.push(Upcoming {
                    kind: "deposit".into(),
                    name: holding.name.clone(),
                    day: end.to_string(),
                    amount: crate::calculations::deposit_value(deposit, end, true)?,
                    id: holding.id.to_string(),
                });
            }
        }
    }
    result.sort_by(|a, b| (&a.day, &a.id).cmp(&(&b.day, &b.id)));
    Ok(result)
}

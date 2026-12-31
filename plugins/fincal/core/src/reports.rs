//! Calculated views for accounts, transactions, budgets, envelopes, goals, holdings and loans.
use crate::{accounts, calculations::loan_schedule, dates, holdings, includes, invalid, not_found, page_size, repeats::Rule, store::Rows};
use chrono::{NaiveDate, Utc};
use fincal_api::*;
use std::collections::BTreeMap;
use twodb_contract::{Id, Result, Row};

pub fn today() -> NaiveDate {
    Utc::now().date_naive()
}
pub fn list_accounts(s: &impl Rows, r: ListAccounts) -> Result<Vec<AccountInfo>> {
    let mut accounts: Vec<_> = s
        .all(AccountRow::query().filter(AccountRow::ARCHIVED.eq(r.archived)))?
        .into_iter()
        .filter(|a| includes(&r.who, a.owner_id))
        .collect();
    accounts.sort_by(|a, b| (&a.place, &a.id).cmp(&(&b.place, &b.id)));
    accounts.into_iter().map(|a| accounts::info(s, a, today())).collect()
}

pub fn start(s: &impl Rows, _: Start) -> Result<Overview> {
    let accounts = list_accounts(s, ListAccounts { who: Who::Household, archived: false })?;
    let mut categories = s.all(CategoryRow::query())?;
    categories.sort_by(|a, b| (&a.place, &a.id).cmp(&(&b.place, &b.id)));
    let envelopes = list_envelopes(s, ListEnvelopes { archived: false })?;
    let preference = s.get(&crate::preference_id(s.user()?))?;
    let setting = s.get(&crate::setting_id())?;
    let waiting =
        s.count(SuggestionRow::query().filter(SuggestionRow::OWNER_ID.eq(s.user()?)).filter(SuggestionRow::STATE.eq("waiting")))? as u32;
    let earliest_day = s
        .all(AccountRow::query())?
        .into_iter()
        .map(|row| row.opened_on)
        .chain(s.all(TransactionRow::query())?.into_iter().map(|row| row.day))
        .chain(s.all(TradeRow::query())?.into_iter().map(|row| row.day))
        .chain(s.all(LoanRow::query())?.into_iter().map(|row| row.balance_on))
        .min();
    Ok(Overview { accounts, categories, envelopes, preference, setting, waiting, earliest_day })
}

fn matches_filter(s: &impl Rows, info: &TransactionInfo, filter: &Filter) -> Result<bool> {
    let t = &info.transaction;
    if !filter.accounts.is_empty()
        && !filter.accounts.contains(&t.account_id)
        && t.to_account_id.as_ref().is_none_or(|id| !filter.accounts.contains(id))
    {
        return Ok(false);
    }
    if !filter.categories.is_empty() && t.category_id.as_ref().is_none_or(|id| !filter.categories.contains(id)) {
        return Ok(false);
    }
    if filter.payee.is_some() && filter.payee != t.payee_id
        || filter.envelope.is_some() && filter.envelope != t.envelope_id
        || filter.loan.is_some() && filter.loan != t.loan_id
    {
        return Ok(false);
    }
    if !filter.kinds.is_empty() && !filter.kinds.contains(&t.kind) || filter.without_category && t.category_id.is_some() {
        return Ok(false);
    }
    if !filter.tags.is_empty() && !filter.tags.iter().all(|tag| info.tags.contains(tag)) {
        return Ok(false);
    }
    if filter.first_day.as_deref().is_some_and(|day| t.day.as_str() < day)
        || filter.last_day.as_deref().is_some_and(|day| t.day.as_str() > day)
    {
        return Ok(false);
    }
    if filter.least.is_some_and(|n| t.amount < n) || filter.most.is_some_and(|n| t.amount > n) {
        return Ok(false);
    }
    if filter.with_files && info.files.is_empty() {
        return Ok(false);
    }
    if let Some(field) = &filter.field {
        let name = field.name.to_lowercase();
        if !info.fields.iter().any(|f| {
            f.name.to_lowercase() == name && field.value.as_ref().is_none_or(|v| f.value.to_lowercase().contains(&v.to_lowercase()))
        }) {
            return Ok(false);
        }
    }
    if let Some(text) = filter.text.as_ref().filter(|text| !text.trim().is_empty()) {
        let text = text.to_lowercase();
        let account = s.get::<AccountRow>(&t.account_id)?.map(|a| a.name).unwrap_or_default();
        let found = [Some(&t.note), t.reference.as_ref(), Some(&info.payee), Some(&account)]
            .into_iter()
            .flatten()
            .any(|v| v.to_lowercase().contains(&text))
            || info.tags.iter().any(|v| v.to_lowercase().contains(&text))
            || info.fields.iter().any(|f| f.name.to_lowercase().contains(&text) || f.value.to_lowercase().contains(&text));
        if !found {
            return Ok(false);
        }
    }
    Ok(true)
}

fn before_cursor(t: &TransactionRow, after: &Option<String>) -> Result<bool> {
    let Some(after) = after else { return Ok(true) };
    let (day, id) = after.split_once('|').ok_or_else(|| invalid("The page cursor is invalid."))?;
    let id: Id<TransactionRow> = id.parse().map_err(|_| invalid("The page cursor is invalid."))?;
    dates::day(day)?;
    Ok(t.day.as_str() < day || t.day.as_str() == day && t.id < id)
}

pub fn list_transactions(s: &impl Rows, r: ListTransactions) -> Result<TransactionPage> {
    r.filter.first_day.as_deref().map(dates::day).transpose()?;
    r.filter.last_day.as_deref().map(dates::day).transpose()?;
    let mut transactions = s.all(TransactionRow::query())?;
    transactions.sort_by(|a, b| (&b.day, &b.id).cmp(&(&a.day, &a.id)));
    let mut matching = vec![];
    let mut income = 0i64;
    let mut spent = 0i64;
    for transaction in transactions {
        let info = accounts::transaction_info(s, transaction)?;
        if matches_filter(s, &info, &r.filter)? {
            match info.transaction.kind.as_str() {
                "income" => income = income.saturating_add(info.transaction.amount),
                "expense" => spent = spent.saturating_add(info.transaction.amount),
                _ => {}
            }
            matching.push(info);
        }
    }
    let count = page_size(r.count);
    let mut page = vec![];
    for info in matching.into_iter().filter(|i| before_cursor(&i.transaction, &r.after).unwrap_or(false)) {
        if page.len() == count {
            break;
        }
        page.push(info);
    }
    let next = page.last().map(|i| format!("{}|{}", i.transaction.day, i.transaction.id));
    // `next` exists only if another matching row follows the page.
    if let Some(last) = page.last() {
        let cursor = next.clone();
        let more = list_has_more(s, &r.filter, &last.transaction, cursor.as_ref())?;
        return Ok(TransactionPage { transactions: page, next: more.then_some(cursor).flatten(), income, spent });
    }
    Ok(TransactionPage { transactions: page, next: None, income, spent })
}
fn list_has_more(s: &impl Rows, filter: &Filter, last: &TransactionRow, cursor: Option<&String>) -> Result<bool> {
    let mut all = s.all(TransactionRow::query())?;
    all.sort_by(|a, b| (&b.day, &b.id).cmp(&(&a.day, &a.id)));
    for t in all {
        if !before_cursor(&t, &cursor.cloned())? {
            continue;
        }
        if matches_filter(s, &accounts::transaction_info(s, t)?, filter)? {
            return Ok(true);
        }
    }
    let _ = last;
    Ok(false)
}

pub fn list_repeats(s: &impl Rows, _: ListRepeats) -> Result<Vec<RepeatInfo>> {
    let today = today();
    let mut repeats = s.all(RepeatRow::query())?;
    repeats.sort_by(|a, b| (&a.name, &a.id).cmp(&(&b.name, &b.id)));
    repeats
        .into_iter()
        .map(|repeat| {
            let next = if repeat.paused {
                None
            } else {
                Rule::parse(&repeat.repeats)
                    .and_then(|rule| {
                        let start = dates::day(&repeat.starts_on).ok()?;
                        let mut at = today;
                        if at < start {
                            at = dates::add_days(start, -1)?;
                        }
                        rule.next_after(start, at)
                    })
                    .filter(|next| repeat.ends_on.as_deref().is_none_or(|end| next.to_string().as_str() <= end))
                    .map(|d| d.to_string())
            };
            Ok(RepeatInfo { repeat, next })
        })
        .collect()
}

fn budget_for_month(rows: &[BudgetRow], category: Id<CategoryRow>, month: &str) -> Option<BudgetRow> {
    rows.iter()
        .filter(|b| b.category_id == category && b.since.as_str() <= month)
        .max_by(|a, b| (&a.since, &a.id).cmp(&(&b.since, &b.id)))
        .cloned()
        .filter(|b| b.amount > 0)
}
pub fn list_budgets(s: &impl Rows, r: ListBudgets) -> Result<Vec<BudgetInfo>> {
    dates::month(&r.month)?;
    let rows = s.all(BudgetRow::query())?;
    let mut selected: BTreeMap<_, _> = BTreeMap::new();
    for category in s.all(CategoryRow::query().filter(CategoryRow::KIND.eq("expense")))? {
        if let Some(budget) = budget_for_month(&rows, category.id, &r.month) {
            selected.insert(category.id, budget);
        }
    }
    let transactions = s.all(TransactionRow::query().filter(TransactionRow::KIND.eq("expense")))?;
    let accounts: BTreeMap<_, _> = s.all(AccountRow::query())?.into_iter().map(|a| (a.id, a)).collect();
    let mut result = vec![];
    for budget in selected.into_values() {
        let spent = transactions
            .iter()
            .filter(|t| {
                t.category_id == Some(budget.category_id)
                    && t.day.starts_with(&r.month)
                    && accounts.get(&t.account_id).is_some_and(|a| includes(&r.who, a.owner_id))
            })
            .map(|t| t.amount)
            .sum();
        result.push(BudgetInfo { budget, spent });
    }
    result.sort_by(|a, b| a.budget.id.cmp(&b.budget.id));
    Ok(result)
}

pub fn envelope_info(s: &impl Rows, envelope: EnvelopeRow) -> Result<EnvelopeInfo> {
    let put_in =
        s.all(EnvelopeEntryRow::query().filter(EnvelopeEntryRow::ENVELOPE_ID.eq(envelope.id)))?.iter().map(|e| e.amount).sum::<i64>();
    let spent = s
        .all(TransactionRow::query().filter(TransactionRow::ENVELOPE_ID.eq(envelope.id)))?
        .iter()
        .map(|t| match t.kind.as_str() {
            "expense" => t.amount,
            "income" => -t.amount,
            _ => 0,
        })
        .sum::<i64>();
    Ok(EnvelopeInfo { left: put_in.saturating_sub(spent), envelope, put_in, spent })
}
pub fn list_envelopes(s: &impl Rows, r: ListEnvelopes) -> Result<Vec<EnvelopeInfo>> {
    let mut rows: Vec<_> = s.all(EnvelopeRow::query().filter(EnvelopeRow::ARCHIVED.eq(r.archived)))?;
    rows.sort_by(|a, b| (&a.place, &a.id).cmp(&(&b.place, &b.id)));
    rows.into_iter().map(|e| envelope_info(s, e)).collect()
}
pub fn envelope_history(s: &impl Rows, r: EnvelopeHistory) -> Result<EnvelopePage> {
    s.get::<EnvelopeRow>(&r.id)?.ok_or_else(not_found)?;
    let count = page_size(r.count);
    let mut entries = s.all(EnvelopeEntryRow::query().filter(EnvelopeEntryRow::ENVELOPE_ID.eq(r.id)))?;
    entries.sort_by(|a, b| (&b.day, &b.id).cmp(&(&a.day, &a.id)));
    entries.retain(|e| r.after.as_ref().is_none_or(|after| format!("{}|{}", e.day, e.id) < *after));
    let more = entries.len() > count;
    entries.truncate(count);
    let next = more.then(|| entries.last().map(|e| format!("{}|{}", e.day, e.id))).flatten();
    let transactions = list_transactions(
        s,
        ListTransactions { filter: Filter { envelope: Some(r.id), ..Default::default() }, after: None, count: count as u32 },
    )?
    .transactions;
    Ok(EnvelopePage { entries, transactions, next })
}

pub fn list_goals(s: &impl Rows, r: ListGoals) -> Result<Vec<GoalInfo>> {
    let mut goals: Vec<_> = s.all(GoalRow::query().filter(GoalRow::ARCHIVED.eq(r.archived)))?;
    goals.sort_by(|a, b| (&a.place, &a.id).cmp(&(&b.place, &b.id)));
    goals
        .into_iter()
        .map(|goal| {
            let mut entries = s.all(GoalEntryRow::query().filter(GoalEntryRow::GOAL_ID.eq(goal.id)))?;
            entries.sort_by(|a, b| (&a.day, &a.id).cmp(&(&b.day, &b.id)));
            let saved = entries.iter().map(|e| e.amount).sum::<i64>();
            let holdings = s.all(HoldingRow::query().filter(HoldingRow::GOAL_ID.eq(goal.id)))?;
            let invested = holdings
                .into_iter()
                .map(|h| holdings::holding_info(s, h, today()))
                .collect::<Result<Vec<_>>>()?
                .iter()
                .map(|h| h.value)
                .sum::<i64>();
            let monthly_needed = goal.due_on.as_deref().map(|due| {
                let months = dates::months_between(&dates::month_text(today()), &due[..7]).unwrap_or(0).max(1) as i64;
                goal.target.saturating_sub(saved).saturating_sub(invested).max(0).saturating_add(months - 1) / months
            });
            Ok(GoalInfo { goal, saved, invested, monthly_needed, entries })
        })
        .collect()
}

pub fn list_holdings(s: &impl Rows, r: ListHoldings) -> Result<Vec<HoldingInfo>> {
    let mut rows: Vec<_> = s
        .all(HoldingRow::query().filter(HoldingRow::ARCHIVED.eq(r.archived)))?
        .into_iter()
        .filter(|h| includes(&r.who, h.owner_id))
        .collect();
    rows.sort_by(|a, b| (&a.place, &a.id).cmp(&(&b.place, &b.id)));
    rows.into_iter().map(|h| holdings::holding_info(s, h, today())).collect()
}
pub fn get_holding(s: &impl Rows, r: GetHolding) -> Result<HoldingDetails> {
    let holding = s.get::<HoldingRow>(&r.id)?.ok_or_else(not_found)?;
    let info = holdings::holding_info(s, holding, today())?;
    let mut trades = s.all(TradeRow::query().filter(TradeRow::HOLDING_ID.eq(r.id)))?;
    trades.sort_by(|a, b| (&a.day, &a.id).cmp(&(&b.day, &b.id)));
    let mut values = s.all(HoldingValueRow::query().filter(HoldingValueRow::HOLDING_ID.eq(r.id)))?;
    values.sort_by(|a, b| a.day.cmp(&b.day));
    Ok(HoldingDetails { info, trades, values })
}

pub fn loan_info(s: &impl Rows, loan: LoanRow, today: NaiveDate) -> Result<LoanInfo> {
    let payments = s.all(TransactionRow::query().filter(TransactionRow::LOAN_ID.eq(loan.id)))?;
    let paid = payments.iter().filter(|t| t.kind == "expense" && t.day <= today.to_string()).map(|t| t.amount).sum::<i64>();
    let schedule = if loan.archived || loan.emi == 0 { Ok(vec![]) } else { loan_schedule(&loan, &payments, today, 0, 0) };
    let (_owed, free_on, interest_left) = match schedule {
        Ok(schedule) => (
            schedule.first().map(|m| m.owed + m.principal).unwrap_or(loan.balance),
            schedule.last().map(|m| m.month.clone()),
            Some(schedule.iter().map(|m| m.interest).sum()),
        ),
        Err(_) => (loan.balance, None, None),
    };
    // Current owed is independent of whether a complete payoff schedule is possible.
    let mut owed_now = loan.balance;
    let mut at = dates::day(&loan.balance_on)?;
    let daily = crate::calculations::rate(loan.rate) / 365.0;
    let mut ordered: Vec<_> = payments.iter().filter(|p| p.kind == "expense").collect();
    ordered.sort_by(|a, b| (&a.day, &a.id).cmp(&(&b.day, &b.id)));
    let mut amount = owed_now as f64;
    for p in ordered {
        let day = dates::day(&p.day)?;
        if day < at || day > today {
            continue;
        }
        amount *= 1.0 + daily * dates::days_between(at, day) as f64;
        at = day;
        amount = (amount - p.amount as f64).max(0.0);
    }
    amount *= 1.0 + daily * dates::days_between(at, today).max(0) as f64;
    owed_now = crate::round(amount);
    let interest_paid = paid.saturating_sub(loan.balance.saturating_sub(owed_now).max(0)).max(0);
    Ok(LoanInfo { loan, owed: owed_now, paid, interest_paid, free_on, interest_left })
}
pub fn list_loans(s: &impl Rows, r: ListLoans) -> Result<Vec<LoanInfo>> {
    let mut loans: Vec<_> = s.all(LoanRow::query())?.into_iter().filter(|l| includes(&r.who, l.owner_id)).collect();
    loans.sort_by(|a, b| (&a.name, &a.id).cmp(&(&b.name, &b.id)));
    loans.into_iter().map(|l| loan_info(s, l, today())).collect()
}
pub fn schedule(s: &impl Rows, r: LoanSchedule) -> Result<Vec<LoanMonth>> {
    let loan = s.get::<LoanRow>(&r.id)?.ok_or_else(not_found)?;
    let payments = s.all(TransactionRow::query().filter(TransactionRow::LOAN_ID.eq(r.id)))?;
    loan_schedule(&loan, &payments, today(), r.extra, r.once)
}

pub fn overview(s: &impl Rows, r: GetOverview) -> Result<MonthOverview> {
    dates::month(&r.month)?;
    let first = dates::month(&r.month)?;
    let last = dates::last_day_of_month(first);
    let accounts: BTreeMap<_, _> = s.all(AccountRow::query())?.into_iter().map(|a| (a.id, a)).collect();
    let mut all = s.all(TransactionRow::query())?;
    all.retain(|t| {
        t.day >= first.to_string() && t.day <= last.to_string() && accounts.get(&t.account_id).is_some_and(|a| includes(&r.who, a.owner_id))
    });
    all.sort_by(|a, b| (&b.day, &b.id).cmp(&(&a.day, &a.id)));
    let (income, spent) = all.iter().fold((0i64, 0i64), |(income, spent), t| match t.kind.as_str() {
        "income" => (income.saturating_add(t.amount), spent),
        "expense" => (income, spent.saturating_add(t.amount)),
        _ => (income, spent),
    });
    let latest = all.into_iter().take(10).map(|t| crate::accounts::transaction_info(s, t)).collect::<Result<Vec<_>>>()?;
    let net_worth = crate::wealth::total(s, &r.who, today())?;
    let budgets = list_budgets(s, ListBudgets { who: r.who.clone(), month: r.month.clone() })?;
    let upcoming = crate::wealth::upcoming(s, &r.who, today(), 30)?;
    Ok(MonthOverview { income, spent, net_worth, budgets, upcoming, latest })
}

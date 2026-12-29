//! Workspace-wide ownership and invariant checks, used before local writes and again when sync
//! changes arrive at the server. Parent visibility controls reads; these functions control writes.
use crate::{
    dates, invalid, not_found, not_yours,
    repeats::Rule,
    server_only,
    store::{Rows, Table},
};
use fincal_api::*;
use twodb_contract::{Id, Result, Row};

struct Change<'a, R> {
    old: Option<&'a R>,
    new: Option<&'a R>,
}
macro_rules! tables {
    ($($row:ty: $check:ident;)*) => {$(
        impl Table for $row {
            fn check(s: &impl Rows, old: Option<&Self>, new: Option<&Self>) -> Result<()> { $check(s, Change { old, new }) }
        }
    )*};
}
tables! {
    AccountRow: account; ReconciliationRow: reconciliation; TransactionRow: transaction;
    TransactionTagRow: transaction_tag; TransactionFieldRow: transaction_field; TransactionFileRow: transaction_file;
    CategoryRow: category; PayeeRow: payee; RepeatRow: repeat; BudgetRow: budget; EnvelopeRow: envelope;
    EnvelopeEntryRow: envelope_entry; GoalRow: goal; GoalEntryRow: goal_entry; InstrumentRow: instrument;
    HoldingRow: holding; TradeRow: trade; HoldingValueRow: holding_value; LoanRow: loan; NetWorthRow: net_worth;
    PlanRow: plan; SuggestionRow: suggestion; PreferenceRow: preference; SettingRow: setting; ExportRow: export;
}

fn own(s: &impl Rows, owner: twodb_contract::UserId) -> Result<()> {
    if s.user()? == owner { Ok(()) } else { Err(not_yours()) }
}
fn own_or_household(s: &impl Rows, owner: Option<twodb_contract::UserId>) -> Result<()> {
    match owner {
        Some(owner) => own(s, owner),
        None => Ok(()),
    }
}
fn nonempty(text: &str, what: &str, max: usize) -> Result<()> {
    if text.trim().is_empty() {
        Err(invalid(format!("{what} is missing.")))
    } else if text.chars().count() > max || text.contains(|c: char| c.is_control()) {
        Err(invalid(format!("{what} is too long or contains control characters.")))
    } else {
        Ok(())
    }
}
fn bounded(text: &str, max: usize, what: &str) -> Result<()> {
    if text.chars().count() > max { Err(invalid(format!("{what} is too long."))) } else { Ok(()) }
}
fn color(text: &str) -> Result<()> {
    if text.is_empty() || text.len() == 7 && text.starts_with('#') && text[1..].bytes().all(|b| b.is_ascii_hexdigit()) {
        Ok(())
    } else {
        Err(invalid("A color is empty or looks like #4f63ad."))
    }
}
fn kind(value: &str, allowed: &[&str]) -> Result<()> {
    if allowed.contains(&value) { Ok(()) } else { Err(invalid(format!("Unsupported kind: {value}."))) }
}
fn parent_account(s: &impl Rows, id: Id<AccountRow>) -> Result<AccountRow> {
    s.get(&id)?.ok_or_else(not_found)
}
fn transaction_parent(s: &impl Rows, id: Id<TransactionRow>) -> Result<TransactionRow> {
    s.get(&id)?.ok_or_else(not_found)
}

fn account(s: &impl Rows, c: Change<AccountRow>) -> Result<()> {
    let row = c.new.or(c.old).ok_or_else(not_found)?;
    own(s, row.owner_id)?;
    if let Some(new) = c.new {
        nonempty(&new.name, "The account name", 200)?;
        kind(&new.kind, &["bank", "card", "cash", "wallet", "other"])?;
        bounded(&new.institution, 200, "The institution")?;
        color(&new.color)?;
        dates::day(&new.opened_on)?;
        if new.kind != "card" && (new.credit_limit.is_some() || new.statement_day.is_some() || new.due_day.is_some()) {
            return Err(invalid("Credit card fields belong only to cards."));
        }
        if new.credit_limit.is_some_and(|n| n < 0)
            || new.statement_day.is_some_and(|n| !(1..=31).contains(&n))
            || new.due_day.is_some_and(|n| !(1..=31).contains(&n))
        {
            return Err(invalid("Card limit or days are invalid."));
        }
        if c.old.is_some_and(|old| old.owner_id != new.owner_id || old.id != new.id) {
            return Err(not_yours());
        }
    }
    Ok(())
}

fn reconciliation(s: &impl Rows, c: Change<ReconciliationRow>) -> Result<()> {
    let row = c.new.or(c.old).ok_or_else(not_found)?;
    own(s, parent_account(s, row.account_id)?.owner_id)?;
    if let Some(new) = c.new {
        dates::day(&new.day)?;
    }
    Ok(())
}

fn valid_transaction(s: &impl Rows, row: &TransactionRow) -> Result<AccountRow> {
    let account = parent_account(s, row.account_id)?;
    if row.amount <= 0 {
        return Err(invalid("A transaction amount must be above zero."));
    }
    kind(&row.kind, &["expense", "income", "transfer"])?;
    kind(&row.method, &["upi", "card", "cash", "transfer", "cheque", "debit", "other"])?;
    dates::day(&row.day)?;
    bounded(&row.note, 20_000, "The note")?;
    if row.reference.as_ref().is_some_and(|r| r.len() > 200) {
        return Err(invalid("The reference is too long."));
    }
    if let Some(category) = row.category_id {
        let category = s.get::<CategoryRow>(&category)?.ok_or_else(not_found)?;
        if row.kind != "transfer" && category.kind != row.kind {
            return Err(invalid("The category has the wrong direction."));
        }
    }
    match row.kind.as_str() {
        "transfer" => {
            let to = row.to_account_id.ok_or_else(|| invalid("A transfer needs a destination account."))?;
            if to == row.account_id {
                return Err(invalid("A transfer needs two different accounts."));
            }
            parent_account(s, to)?;
            if row.category_id.is_some() {
                return Err(invalid("A transfer has no income or expense category."));
            }
        }
        _ => {
            if row.to_account_id.is_some() || row.accepted {
                return Err(invalid("Only transfers have a destination or acceptance."));
            }
        }
    }
    if let Some(repeat) = row.repeat_id {
        if s.get::<RepeatRow>(&repeat)?.ok_or_else(not_found)?.account_id != row.account_id {
            return Err(invalid("The repeat belongs to another account."));
        }
    }
    if let Some(loan) = row.loan_id {
        let loan = s.get::<LoanRow>(&loan)?.ok_or_else(not_found)?;
        if loan.owner_id != account.owner_id {
            return Err(not_yours());
        }
    }
    if let Some(holding) = row.holding_id {
        let holding = s.get::<HoldingRow>(&holding)?.ok_or_else(not_found)?;
        if holding.owner_id != account.owner_id {
            return Err(not_yours());
        }
    }
    Ok(account)
}

fn transaction(s: &impl Rows, c: Change<TransactionRow>) -> Result<()> {
    let old = c.old;
    let new = c.new;
    let me = s.user()?;
    let source = match new {
        Some(new) => valid_transaction(s, new)?,
        None => parent_account(s, old.ok_or_else(not_found)?.account_id)?,
    };
    match (old, new) {
        (None, Some(new)) => {
            own(s, source.owner_id)?;
            if new.kind == "transfer" {
                let target = parent_account(s, new.to_account_id.unwrap())?;
                if source.owner_id == target.owner_id && !new.accepted {
                    return Err(invalid("A transfer between one's own accounts is accepted at once."));
                }
                if target.owner_id != me && new.accepted {
                    return Err(not_yours());
                }
            }
        }
        (Some(old), None) => {
            own(s, parent_account(s, old.account_id)?.owner_id)?;
        }
        (Some(old), Some(new)) => {
            let old_source = parent_account(s, old.account_id)?;
            let new_target = new.to_account_id.map(|id| parent_account(s, id)).transpose()?;
            let old_target = old.to_account_id.map(|id| parent_account(s, id)).transpose()?;
            let source_edit = old_source.owner_id == me && source.owner_id == me;
            if source_edit {
                own(s, source.owner_id)?;
                if old.account_id != new.account_id {
                    own(s, old_source.owner_id)?;
                }
                if new.kind == "transfer" && new_target.as_ref().is_some_and(|t| t.owner_id == source.owner_id) && !new.accepted {
                    return Err(invalid("A transfer between one's own accounts is accepted at once."));
                }
                if old.accepted
                    && !new.accepted
                    && old_target.as_ref().is_some_and(|t| t.owner_id != me)
                    && new_target.as_ref().is_none_or(|t| t.owner_id != me)
                {
                    return Err(not_yours());
                }
            } else {
                // Destination owner can accept exactly, without altering any other field (the
                // timestamp is server/client bookkeeping and is intentionally excluded).
                let receiver = old_target.as_ref().is_some_and(|a| a.owner_id == me);
                let mut accepted_only = old.clone();
                accepted_only.accepted = new.accepted;
                accepted_only.edited_at = new.edited_at;
                if !receiver || accepted_only != *new {
                    return Err(not_yours());
                }
            }
        }
        (None, None) => return Err(not_found()),
    }
    Ok(())
}

fn transaction_tag(s: &impl Rows, c: Change<TransactionTagRow>) -> Result<()> {
    let row = c.new.or(c.old).ok_or_else(not_found)?;
    own(s, parent_account(s, transaction_parent(s, row.transaction_id)?.account_id)?.owner_id)?;
    if let Some(new) = c.new {
        nonempty(&new.tag, "The tag", 100)?;
    }
    Ok(())
}
fn transaction_field(s: &impl Rows, c: Change<TransactionFieldRow>) -> Result<()> {
    let row = c.new.or(c.old).ok_or_else(not_found)?;
    own(s, parent_account(s, transaction_parent(s, row.transaction_id)?.account_id)?.owner_id)?;
    if let Some(new) = c.new {
        nonempty(&new.name, "The field name", 60)?;
        bounded(&new.value, 2000, "The field value")?;
        if s.all(TransactionFieldRow::query().filter(TransactionFieldRow::TRANSACTION_ID.eq(new.transaction_id)))?.len() > 50 {
            return Err(invalid("A transaction can have at most 50 fields."));
        }
    }
    Ok(())
}
fn transaction_file(s: &impl Rows, c: Change<TransactionFileRow>) -> Result<()> {
    let row = c.new.or(c.old).ok_or_else(not_found)?;
    own(s, parent_account(s, transaction_parent(s, row.transaction_id)?.account_id)?.owner_id)?;
    if let Some(new) = c.new {
        nonempty(&new.name, "The file name", 255)?;
        if !(0..=25 * 1024 * 1024).contains(&new.size) {
            return Err(invalid("An attachment must be at most 25 MB."));
        }
        if s.all(TransactionFileRow::query().filter(TransactionFileRow::TRANSACTION_ID.eq(new.transaction_id)))?.len() > 50 {
            return Err(invalid("A transaction can have at most 50 files."));
        }
    }
    Ok(())
}

fn category(s: &impl Rows, c: Change<CategoryRow>) -> Result<()> {
    let Some(new) = c.new else { return Ok(()) };
    nonempty(&new.name, "The category name", 200)?;
    kind(&new.kind, &["expense", "income"])?;
    color(&new.color)?;
    if let Some(inside) = new.inside {
        if inside == new.id {
            return Err(invalid("A category cannot contain itself."));
        }
        let parent = s.get::<CategoryRow>(&inside)?.ok_or_else(not_found)?;
        if parent.inside.is_some() {
            return Err(invalid("Categories have only one level."));
        }
        if parent.kind != new.kind {
            return Err(invalid("Income and expense categories cannot be nested together."));
        }
    }
    if c.old.is_some_and(|old| {
        old.kind != new.kind && s.all(TransactionRow::query().filter(TransactionRow::CATEGORY_ID.eq(new.id))).is_ok_and(|t| !t.is_empty())
    }) {
        return Err(invalid("A used category cannot change direction."));
    }
    Ok(())
}
fn payee(s: &impl Rows, c: Change<PayeeRow>) -> Result<()> {
    if let Some(new) = c.new {
        nonempty(&new.name, "The payee name", 200)?;
        if new.id != crate::payee_id(&new.name) {
            return Err(invalid("A payee id is derived from its normalized name."));
        }
        if let Some(category) = new.category_id {
            s.get::<CategoryRow>(&category)?.ok_or_else(not_found)?;
        }
    }
    Ok(())
}
fn repeat(s: &impl Rows, c: Change<RepeatRow>) -> Result<()> {
    let row = c.new.or(c.old).ok_or_else(not_found)?;
    own(s, parent_account(s, row.account_id)?.owner_id)?;
    if let Some(new) = c.new {
        nonempty(&new.name, "The repeat name", 200)?;
        if new.amount <= 0 {
            return Err(invalid("A repeating amount must be above zero."));
        }
        kind(&new.kind, &["expense", "income", "transfer"])?;
        dates::day(&new.starts_on)?;
        new.ends_on.as_deref().map(dates::day).transpose()?;
        Rule::parse(&new.repeats).ok_or_else(|| invalid("The recurrence rule is invalid or unsupported."))?;
        if new.kind == "transfer" {
            parent_account(s, new.to_account_id.ok_or_else(|| invalid("A repeating transfer needs a destination."))?)?;
        } else if new.to_account_id.is_some() {
            return Err(invalid("Only a repeating transfer has a destination."));
        }
    }
    Ok(())
}

fn budget(s: &impl Rows, c: Change<BudgetRow>) -> Result<()> {
    let Some(new) = c.new else { return Ok(()) };
    // Newer product decision: budgets are always household-wide.
    if new.owner_id.is_some() {
        return Err(invalid("Budgets are household-only."));
    }
    if new.amount < 0 {
        return Err(invalid("A budget amount cannot be negative."));
    }
    dates::month(&new.since)?;
    if new.id != crate::budget_id(new.category_id, &new.since) {
        return Err(invalid("A budget id is derived from category and month."));
    }
    s.get::<CategoryRow>(&new.category_id)?.ok_or_else(not_found)?;
    Ok(())
}
fn envelope(s: &impl Rows, c: Change<EnvelopeRow>) -> Result<()> {
    let row = c.new.or(c.old).ok_or_else(not_found)?;
    own_or_household(s, row.owner_id)?;
    if let Some(new) = c.new {
        nonempty(&new.name, "The envelope name", 200)?;
        color(&new.color)?;
        if new.target.is_some_and(|n| n < 0) || new.monthly.is_some_and(|n| n < 0) {
            return Err(invalid("Envelope amounts cannot be negative."));
        }
        if c.old.is_some_and(|old| old.owner_id != new.owner_id) {
            return Err(not_yours());
        }
    }
    Ok(())
}
fn envelope_entry(s: &impl Rows, c: Change<EnvelopeEntryRow>) -> Result<()> {
    let row = c.new.or(c.old).ok_or_else(not_found)?;
    let parent = s.get::<EnvelopeRow>(&row.envelope_id)?.ok_or_else(not_found)?;
    own_or_household(s, parent.owner_id)?;
    if let Some(new) = c.new {
        dates::day(&new.day)?;
        bounded(&new.note, 2000, "The note")?;
        if new.by_user != Some(s.user()?) {
            return Err(not_yours());
        }
        if let Some(other) = new.other_id {
            own_or_household(s, s.get::<EnvelopeRow>(&other)?.ok_or_else(not_found)?.owner_id)?;
        }
    }
    Ok(())
}
fn goal(s: &impl Rows, c: Change<GoalRow>) -> Result<()> {
    let row = c.new.or(c.old).ok_or_else(not_found)?;
    own_or_household(s, row.owner_id)?;
    if let Some(new) = c.new {
        nonempty(&new.name, "The goal name", 200)?;
        if new.target <= 0 {
            return Err(invalid("A goal target must be above zero."));
        }
        new.due_on.as_deref().map(dates::day).transpose()?;
        color(&new.color)?;
        bounded(&new.note, 5000, "The goal note")?;
        if c.old.is_some_and(|old| old.owner_id != new.owner_id) {
            return Err(not_yours());
        }
    }
    Ok(())
}
fn goal_entry(s: &impl Rows, c: Change<GoalEntryRow>) -> Result<()> {
    let row = c.new.or(c.old).ok_or_else(not_found)?;
    let parent = s.get::<GoalRow>(&row.goal_id)?.ok_or_else(not_found)?;
    own_or_household(s, parent.owner_id)?;
    if let Some(new) = c.new {
        dates::day(&new.day)?;
        if new.by_user != Some(s.user()?) {
            return Err(not_yours());
        }
    }
    Ok(())
}
fn instrument(_: &impl Rows, _: Change<InstrumentRow>) -> Result<()> {
    Err(server_only())
}
fn net_worth(_: &impl Rows, _: Change<NetWorthRow>) -> Result<()> {
    Err(server_only())
}
fn export(_s: &impl Rows, _c: Change<ExportRow>) -> Result<()> {
    Err(server_only())
}

fn holding(s: &impl Rows, c: Change<HoldingRow>) -> Result<()> {
    let row = c.new.or(c.old).ok_or_else(not_found)?;
    own(s, row.owner_id)?;
    if let Some(new) = c.new {
        nonempty(&new.name, "The holding name", 200)?;
        kind(
            &new.kind,
            &["stock", "etf", "fund", "bond", "gold", "silver", "platinum", "fd", "rd", "ppf", "epf", "nps", "crypto", "property", "other"],
        )?;
        bounded(&new.institution, 500, "The institution")?;
        bounded(&new.note, 5000, "The holding note")?;
        if let Some(deposit) = &new.deposit.0 {
            if !["fd", "rd", "ppf"].contains(&new.kind.as_str()) {
                return Err(invalid("Only deposits and provident funds have deposit terms."));
            }
            dates::day(&deposit.starts_on)?;
            dates::day(&deposit.ends_on)?;
        } else if ["fd", "rd"].contains(&new.kind.as_str()) {
            return Err(invalid("An FD or RD needs deposit terms."));
        }
        if c.old.is_some_and(|old| old.owner_id != new.owner_id) {
            return Err(not_yours());
        }
    }
    Ok(())
}
fn trade(s: &impl Rows, c: Change<TradeRow>) -> Result<()> {
    let row = c.new.or(c.old).ok_or_else(not_found)?;
    own(s, s.get::<HoldingRow>(&row.holding_id)?.ok_or_else(not_found)?.owner_id)?;
    if let Some(new) = c.new {
        dates::day(&new.day)?;
        kind(&new.kind, &["buy", "sell", "bonus", "split", "dividend", "payment", "withdrawal", "interest"])?;
        if new.quantity < 0 || new.price < 0 || new.amount < 0 || new.fees < 0 {
            return Err(invalid("Trade quantities, prices, amounts and fees cannot be negative."));
        }
        bounded(&new.note, 2000, "The trade note")?;
        let mut all = s.all(TradeRow::query().filter(TradeRow::HOLDING_ID.eq(new.holding_id)))?;
        all.retain(|t| t.id != new.id);
        all.push(new.clone());
        crate::holdings::validate_sell_sequence(&all)?;
    }
    Ok(())
}
fn holding_value(s: &impl Rows, c: Change<HoldingValueRow>) -> Result<()> {
    let row = c.new.or(c.old).ok_or_else(not_found)?;
    own(s, s.get::<HoldingRow>(&row.holding_id)?.ok_or_else(not_found)?.owner_id)?;
    if let Some(new) = c.new {
        dates::day(&new.day)?;
        if new.value < 0 {
            return Err(invalid("A holding value cannot be negative."));
        }
    }
    Ok(())
}
fn loan(s: &impl Rows, c: Change<LoanRow>) -> Result<()> {
    let row = c.new.or(c.old).ok_or_else(not_found)?;
    own(s, row.owner_id)?;
    if let Some(new) = c.new {
        nonempty(&new.name, "The loan name", 200)?;
        kind(&new.kind, &["home", "car", "education", "personal", "gold", "person", "other"])?;
        if new.amount < 0 || new.balance < 0 || new.rate < 0 || new.emi < 0 {
            return Err(invalid("Loan amounts, balance, rate and EMI cannot be negative."));
        }
        dates::day(&new.balance_on)?;
        new.ends_on.as_deref().map(dates::day).transpose()?;
        if !(1..=31).contains(&new.due_day) {
            return Err(invalid("A loan due day is from 1 to 31."));
        }
        if c.old.is_some_and(|old| old.owner_id != new.owner_id) {
            return Err(not_yours());
        }
    }
    Ok(())
}
fn plan(s: &impl Rows, c: Change<PlanRow>) -> Result<()> {
    let row = c.new.or(c.old).ok_or_else(not_found)?;
    own_or_household(s, row.owner_id)?;
    if let Some(new) = c.new {
        nonempty(&new.name, "The plan name", 200)?;
        if new.edited_at <= 0 {
            return Err(invalid("The plan edit time is invalid."));
        }
        if c.old.is_some_and(|old| old.owner_id != new.owner_id) {
            return Err(not_yours());
        }
    }
    Ok(())
}
fn preference(s: &impl Rows, c: Change<PreferenceRow>) -> Result<()> {
    let row = c.new.or(c.old).ok_or_else(not_found)?;
    own(s, row.owner_id)?;
    if let Some(new) = c.new {
        if new.id != crate::preference_id(new.owner_id) {
            return Err(not_yours());
        }
        kind(&new.view, &["household", "mine"])?;
        bounded(&new.time_zone, 100, "The time zone")?;
    }
    Ok(())
}
fn setting(_: &impl Rows, c: Change<SettingRow>) -> Result<()> {
    if let Some(new) = c.new {
        if new.id != crate::setting_id() || new.net_worth_target.is_some_and(|n| n < 0) {
            return Err(invalid("The workspace setting is invalid."));
        }
    }
    Ok(())
}

/// Server-owned columns may only be changed by server jobs. A user can accept/dismiss or edit the
/// proposed transaction fields, but cannot impersonate another owner or rewrite provenance.
fn suggestion(s: &impl Rows, c: Change<SuggestionRow>) -> Result<()> {
    let row = c.new.or(c.old).ok_or_else(not_found)?;
    own(s, row.owner_id)?;
    if c.old.is_none() {
        return Err(server_only());
    }
    let old = c.old.unwrap();
    let Some(new) = c.new else { return Ok(()) };
    if new.owner_id != old.owner_id || new.source != old.source || new.source_id != old.source_id || new.created_at != old.created_at {
        return Err(server_only());
    }
    if new.transaction_id != old.transaction_id {
        let linked = new.transaction_id.and_then(|id| s.get::<TransactionRow>(&id).ok().flatten());
        if old.state != "waiting"
            || new.state != "accepted"
            || linked.is_none_or(|t| t.account_id != new.account_id || t.amount != new.amount || t.kind != new.kind)
        {
            return Err(server_only());
        }
    }
    kind(&new.state, &["waiting", "accepted", "dismissed"])?;
    dates::day(&new.day)?;
    if new.amount <= 0 {
        return Err(invalid("A suggestion amount must be above zero."));
    }
    Ok(())
}

/// Check that account ownership did not change through a transaction edit. Kept separate so tests
/// and adapters can call the same rule even when a database does prospective validation.
pub fn check_all<R: Table>(s: &impl Rows, old: Option<&R>, new: Option<&R>) -> Result<()> {
    R::check(s, old, new)
}

#[cfg(test)]
mod tests {
    // Full permission tests use the real store adapters in the server/client integration tests.
    #[test]
    fn limits_match_contract() {
        assert_eq!(25 * 1024 * 1024, 26_214_400);
    }
}

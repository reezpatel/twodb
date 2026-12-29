//! Checked, atomic mutations. These functions are registered by the server and invoked directly
//! inside `twodb-client` transactions, so offline and online behavior is shared.
use crate::{
    accounts, budget_id, error, holdings, invalid, not_found, not_yours, now, payee_id, preference_id, reports, setting_id,
    store::{Changes, Rows, Table, save},
};
use fincal_api::*;
use std::collections::{BTreeMap, BTreeSet};
use twodb_contract::{Id, Result, Row};

pub fn save_account(s: &impl Changes, r: SaveAccount) -> Result<()> {
    save(s, r.account)
}
pub fn delete_account(s: &impl Changes, r: DeleteAccount) -> Result<()> {
    let account = s.get::<AccountRow>(&r.id)?.ok_or_else(not_found)?;
    AccountRow::check(s, Some(&account), None)?;
    if !s.all(TransactionRow::query().filter(TransactionRow::ACCOUNT_ID.eq(r.id)))?.is_empty()
        || !s.all(TransactionRow::query().filter(TransactionRow::TO_ACCOUNT_ID.eq(r.id)))?.is_empty()
    {
        return Err(error("fincal.in_use", "An account with transactions cannot be deleted. Archive it instead."));
    }
    for row in s.all(ReconciliationRow::query().filter(ReconciliationRow::ACCOUNT_ID.eq(r.id)))? {
        s.delete::<ReconciliationRow>(&(r.id, row.day))?;
    }
    for row in s.all(RepeatRow::query().filter(RepeatRow::ACCOUNT_ID.eq(r.id)))? {
        s.delete::<RepeatRow>(&row.id)?;
    }
    s.delete::<AccountRow>(&r.id)
}

fn payee(s: &impl Changes, name: Option<String>, previous: Option<Id<PayeeRow>>) -> Result<Option<Id<PayeeRow>>> {
    let Some(name) = name else { return Ok(previous) };
    if name.trim().is_empty() {
        return Ok(None);
    }
    let id = payee_id(&name);
    if let Some(row) = s.get::<PayeeRow>(&id)? {
        return Ok(Some(row.id));
    }
    let row = PayeeRow { id, name: name.trim().into(), category_id: None };
    s.insert(&row)?;
    Ok(Some(id))
}

pub fn save_transaction(s: &impl Changes, r: SaveTransaction) -> Result<TransactionInfo> {
    let old = s.get::<TransactionRow>(&r.transaction.id)?;
    if let Some(old) = &old {
        let me = s.user()?;
        // Receiver acceptance has no payee/tag/field side effects: preserving existing children is
        // part of "accepted and nothing else".
        if old.kind == "transfer" {
            let account = s.get::<AccountRow>(&old.account_id)?.ok_or_else(not_found)?;
            let target = old.to_account_id.and_then(|id| s.get::<AccountRow>(&id).ok().flatten());
            let mut accepted_only = old.clone();
            accepted_only.accepted = r.transaction.accepted;
            if accepted_only == r.transaction && target.as_ref().is_some_and(|t| t.owner_id == me) && account.owner_id != me {
                let new = accepted_only;
                TransactionRow::check(s, Some(old), Some(&new))?;
                s.edit(&old.id, |t| *t = new.clone())?;
                return accounts::transaction_info(s, new);
            }
        }
    }
    let old = s.get::<TransactionRow>(&r.transaction.id)?;
    let mut transaction = r.transaction;
    transaction.payee_id = payee(s, r.payee, old.as_ref().and_then(|t| t.payee_id))?;
    if let Some(old) = &old {
        transaction.created_at = old.created_at;
    }
    if transaction.created_at <= 0 {
        transaction.created_at = now();
    }
    transaction.edited_at = now();
    if transaction.kind == "transfer"
        && let Some(to) = transaction.to_account_id
    {
        let source = s.get::<AccountRow>(&transaction.account_id)?.ok_or_else(not_found)?;
        let target = s.get::<AccountRow>(&to)?.ok_or_else(not_found)?;
        if source.owner_id == target.owner_id {
            transaction.accepted = true;
        }
        if old.is_none() && target.owner_id != s.user()? {
            transaction.accepted = false;
        }
    }
    save(s, transaction.clone())?;
    // Accepting an incoming transfer changes only `accepted`; tags and fields remain the sender's.
    let me = s.user()?;
    let receiving_only = old.as_ref().is_some_and(|old| {
        !old.accepted
            && transaction.accepted
            && old.to_account_id.is_some_and(|to| s.get::<AccountRow>(&to).ok().flatten().is_some_and(|a| a.owner_id == me))
    });
    if receiving_only && old.as_ref().is_some_and(|old| old.accepted != transaction.accepted) {
        return accounts::transaction_info(s, transaction);
    }
    // Tags and fields are complete replacements. Files have their own attach method.
    for tag in s.all(TransactionTagRow::query().filter(TransactionTagRow::TRANSACTION_ID.eq(transaction.id)))? {
        s.delete::<TransactionTagRow>(&(transaction.id, tag.tag))?;
    }
    let mut tags = BTreeSet::new();
    for tag in r.tags {
        if tags.insert(tag.clone()) {
            s.insert(&TransactionTagRow { transaction_id: transaction.id, tag })?;
        }
    }
    let wanted: BTreeSet<_> = r.fields.iter().map(|f| f.id).collect();
    if wanted.len() != r.fields.len() {
        return Err(invalid("A field id can appear only once."));
    }
    for field in s.all(TransactionFieldRow::query().filter(TransactionFieldRow::TRANSACTION_ID.eq(transaction.id)))? {
        if !wanted.contains(&field.id) {
            s.delete::<TransactionFieldRow>(&(transaction.id, field.id))?;
        }
    }
    if r.fields.len() > 50 {
        return Err(invalid("A transaction can have at most 50 fields."));
    }
    for mut field in r.fields {
        field.transaction_id = transaction.id;
        save(s, field)?;
    }
    accounts::transaction_info(s, transaction)
}

pub fn change_transactions(s: &impl Changes, r: ChangeTransactions) -> Result<()> {
    if r.ids.is_empty() || r.ids.len() > 500 {
        return Err(invalid("Choose between 1 and 500 transactions."));
    }
    if r.category.is_none() && r.envelope.is_none() && r.add_tag.is_none() && r.remove_tag.is_none() {
        return Ok(());
    }
    if let Some(category) = r.category {
        s.get::<CategoryRow>(&category)?.ok_or_else(not_found)?;
    }
    if let Some(envelope) = r.envelope {
        s.get::<EnvelopeRow>(&envelope)?.ok_or_else(not_found)?;
    }
    let at = now();
    for id in r.ids {
        let old = s.get::<TransactionRow>(&id)?.ok_or_else(not_found)?;
        let mut new = old.clone();
        if r.category.is_some() {
            new.category_id = r.category;
        }
        if r.envelope.is_some() {
            new.envelope_id = r.envelope;
        }
        new.edited_at = at;
        s.edit(&id, |t| *t = new)?;
        if let Some(tag) = &r.add_tag {
            save(s, TransactionTagRow { transaction_id: id, tag: tag.clone() })?;
        }
        if let Some(tag) = &r.remove_tag {
            crate::store::remove::<TransactionTagRow>(s, &(id, tag.clone()))?;
        }
    }
    Ok(())
}
pub fn delete_transactions(s: &impl Changes, r: DeleteTransactions) -> Result<()> {
    if r.ids.len() > 500 {
        return Err(invalid("At most 500 transactions can be deleted at once."));
    }
    for id in r.ids {
        if s.get::<TransactionRow>(&id)?.is_none() {
            continue;
        }
        s.delete::<TransactionRow>(&id)?;
        for row in s.all(TransactionTagRow::query().filter(TransactionTagRow::TRANSACTION_ID.eq(id)))? {
            s.delete::<TransactionTagRow>(&(id, row.tag))?;
        }
        for row in s.all(TransactionFieldRow::query().filter(TransactionFieldRow::TRANSACTION_ID.eq(id)))? {
            s.delete::<TransactionFieldRow>(&(id, row.id))?;
        }
        for row in s.all(TransactionFileRow::query().filter(TransactionFileRow::TRANSACTION_ID.eq(id)))? {
            s.delete::<TransactionFileRow>(&(id, row.id))?;
        }
    }
    Ok(())
}
pub fn attach(s: &impl Changes, r: Attach) -> Result<()> {
    let key = (r.file.transaction_id, r.file.id);
    if r.remove { crate::store::remove::<TransactionFileRow>(s, &key) } else { save(s, r.file) }
}
pub fn field_names(s: &impl Rows, r: FieldNames) -> Result<Vec<String>> {
    let mut counts = BTreeMap::<String, (String, usize)>::new();
    for field in s.all(TransactionFieldRow::query())? {
        let entry = counts.entry(field.name.to_lowercase()).or_insert((field.name.clone(), 0));
        entry.1 += 1;
    }
    let mut names: Vec<_> = counts.into_values().filter(|(name, _)| name.to_lowercase().contains(&r.text.to_lowercase())).collect();
    names.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    Ok(names.into_iter().take(20).map(|v| v.0).collect())
}

pub fn save_category(s: &impl Changes, r: SaveCategory) -> Result<()> {
    save(s, r.category)
}
pub fn delete_category(s: &impl Changes, r: DeleteCategory) -> Result<()> {
    if r.instead == Some(r.id) {
        return Err(invalid("Choose another replacement category."));
    }
    if let Some(instead) = r.instead {
        s.get::<CategoryRow>(&instead)?.ok_or_else(not_found)?;
    }
    for t in s.all(TransactionRow::query().filter(TransactionRow::CATEGORY_ID.eq(r.id)))? {
        s.edit(&t.id, |t: &mut TransactionRow| t.category_id = r.instead)?;
    }
    for p in s.all(PayeeRow::query().filter(PayeeRow::CATEGORY_ID.eq(r.id)))? {
        s.edit(&p.id, |p: &mut PayeeRow| p.category_id = r.instead)?;
    }
    for c in s.all(CategoryRow::query().filter(CategoryRow::INSIDE.eq(r.id)))? {
        s.edit(&c.id, |c: &mut CategoryRow| c.inside = None)?;
    }
    for b in s.all(BudgetRow::query().filter(BudgetRow::CATEGORY_ID.eq(r.id)))? {
        s.delete::<BudgetRow>(&b.id)?;
    }
    if s.get::<CategoryRow>(&r.id)?.is_some() {
        s.delete::<CategoryRow>(&r.id)?;
    }
    Ok(())
}
pub fn suggest_payees(s: &impl Rows, r: SuggestPayees) -> Result<Vec<PayeeRow>> {
    let mut rows: Vec<_> =
        s.all(PayeeRow::query())?.into_iter().filter(|p| p.name.to_lowercase().contains(&r.text.to_lowercase())).collect();
    rows.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()).then(a.id.cmp(&b.id)));
    rows.truncate(20);
    Ok(rows)
}
pub fn save_payee(s: &impl Changes, r: SavePayee) -> Result<PayeeRow> {
    let target = PayeeRow { id: payee_id(&r.name), name: r.name.trim().into(), category_id: r.category };
    PayeeRow::check(s, None, Some(&target))?;
    let existing = s.get::<PayeeRow>(&target.id)?;
    let result = existing.clone().unwrap_or(target.clone());
    save(s, result.clone())?;
    if r.id != result.id && s.get::<PayeeRow>(&r.id)?.is_some() {
        for t in s.all(TransactionRow::query().filter(TransactionRow::PAYEE_ID.eq(r.id)))? {
            s.edit(&t.id, |t: &mut TransactionRow| t.payee_id = Some(result.id))?;
        }
        for repeat in s.all(RepeatRow::query().filter(RepeatRow::PAYEE_ID.eq(r.id)))? {
            s.edit(&repeat.id, |p: &mut RepeatRow| p.payee_id = Some(result.id))?;
        }
        s.delete::<PayeeRow>(&r.id)?;
    }
    Ok(result)
}

pub fn save_repeat(s: &impl Changes, r: SaveRepeat) -> Result<()> {
    save(s, r.repeat)
}
pub fn delete_repeat(s: &impl Changes, r: DeleteRepeat) -> Result<()> {
    crate::store::remove::<RepeatRow>(s, &r.id)
}

pub fn set_budget(s: &impl Changes, r: SetBudget) -> Result<()> {
    if !matches!(r.who, Who::Household) {
        return Err(invalid("Budgets are household-only."));
    }
    save(s, BudgetRow { id: budget_id(r.category, &r.since), owner_id: None, category_id: r.category, since: r.since, amount: r.amount })
}
pub fn save_envelope(s: &impl Changes, r: SaveEnvelope) -> Result<()> {
    save(s, r.envelope)
}
pub fn delete_envelope(s: &impl Changes, r: DeleteEnvelope) -> Result<()> {
    if !s.all(TransactionRow::query().filter(TransactionRow::ENVELOPE_ID.eq(r.id)))?.is_empty() {
        return Err(invalid("Archive an envelope with transactions instead of deleting it."));
    }
    for entry in s.all(EnvelopeEntryRow::query().filter(EnvelopeEntryRow::ENVELOPE_ID.eq(r.id)))? {
        s.delete::<EnvelopeEntryRow>(&(r.id, entry.id))?;
    }
    crate::store::remove::<EnvelopeRow>(s, &r.id)
}
pub fn put_envelope(s: &impl Changes, r: PutIntoEnvelope) -> Result<()> {
    crate::dates::day(&r.day)?;
    let user = Some(s.user()?);
    if r.amount == 0 {
        return Err(invalid("An envelope entry cannot be zero."));
    }
    if let Some(to) = r.to {
        if to == r.id || r.amount <= 0 {
            return Err(invalid("Moving money needs a positive amount and another envelope."));
        }
        s.get::<EnvelopeRow>(&r.id)?.ok_or_else(not_found)?;
        s.get::<EnvelopeRow>(&to)?.ok_or_else(not_found)?;
        let base: Id<EnvelopeEntryRow> =
            Id::derived("fincal.envelope_move", &format!("{}/{}/{}/{}/{}", r.id, to, r.day, r.amount, crate::now()));
        s.insert(&EnvelopeEntryRow {
            envelope_id: r.id,
            id: Id::derived("fincal.envelope_entry", &format!("{base}/from")),
            day: r.day.clone(),
            amount: -r.amount,
            note: r.note.clone(),
            other_id: Some(to),
            by_user: user,
        })?;
        s.insert(&EnvelopeEntryRow {
            envelope_id: to,
            id: Id::derived("fincal.envelope_entry", &format!("{base}/to")),
            day: r.day,
            amount: r.amount,
            note: r.note,
            other_id: Some(r.id),
            by_user: user,
        })?;
    } else {
        s.insert(&EnvelopeEntryRow {
            envelope_id: r.id,
            id: Id::new(),
            day: r.day,
            amount: r.amount,
            note: r.note,
            other_id: None,
            by_user: user,
        })?;
    }
    Ok(())
}
pub fn save_goal(s: &impl Changes, r: SaveGoal) -> Result<()> {
    save(s, r.goal)
}
pub fn delete_goal(s: &impl Changes, r: DeleteGoal) -> Result<()> {
    for entry in s.all(GoalEntryRow::query().filter(GoalEntryRow::GOAL_ID.eq(r.id)))? {
        s.delete::<GoalEntryRow>(&(r.id, entry.id))?;
    }
    for h in s.all(HoldingRow::query().filter(HoldingRow::GOAL_ID.eq(r.id)))? {
        s.edit(&h.id, |h: &mut HoldingRow| h.goal_id = None)?;
    }
    crate::store::remove::<GoalRow>(s, &r.id)
}
pub fn put_goal(s: &impl Changes, mut r: PutIntoGoal) -> Result<()> {
    r.entry.by_user = Some(s.user()?);
    if r.remove { crate::store::remove::<GoalEntryRow>(s, &(r.entry.goal_id, r.entry.id)) } else { save(s, r.entry) }
}

pub fn save_holding(s: &impl Changes, r: SaveHolding) -> Result<()> {
    save(s, r.holding)
}
pub fn delete_holding(s: &impl Changes, r: DeleteHolding) -> Result<()> {
    if !s.all(TransactionRow::query().filter(TransactionRow::HOLDING_ID.eq(r.id)))?.is_empty() {
        return Err(invalid("Archive a holding with account transactions instead of deleting it."));
    }
    for t in s.all(TradeRow::query().filter(TradeRow::HOLDING_ID.eq(r.id)))? {
        s.delete::<TradeRow>(&(r.id, t.id))?;
    }
    for v in s.all(HoldingValueRow::query().filter(HoldingValueRow::HOLDING_ID.eq(r.id)))? {
        s.delete::<HoldingValueRow>(&(r.id, v.day))?;
    }
    crate::store::remove::<HoldingRow>(s, &r.id)
}
pub fn save_trade(s: &impl Changes, r: SaveTrade) -> Result<HoldingInfo> {
    let key = (r.trade.holding_id, r.trade.id);
    let old = s.get::<TradeRow>(&key)?;
    let transaction_id = Id::derived("fincal.trade_transaction", &r.trade.id.to_string());
    if let Some(old) = &old {
        if let Some(id) = find_trade_transaction(s, old.clone(), transaction_id)? {
            crate::store::remove::<TransactionRow>(s, &id)?;
        }
    }
    if r.remove {
        crate::store::remove::<TradeRow>(s, &key)?;
    } else {
        save(s, r.trade.clone())?;
        if let Some(account) = r.account {
            let transaction = holdings::transaction_for_trade(&r.trade, account, r.trade.holding_id, now())?;
            save(s, transaction)?;
        }
    }
    let holding = s.get::<HoldingRow>(&r.trade.holding_id)?.ok_or_else(not_found)?;
    holdings::holding_info(s, holding, reports::today())
}
fn find_trade_transaction(s: &impl Rows, old: TradeRow, derived: Id<TransactionRow>) -> Result<Option<Id<TransactionRow>>> {
    if s.get::<TransactionRow>(&derived)?.is_some() {
        return Ok(Some(derived));
    }
    Ok(s.all(TransactionRow::query().filter(TransactionRow::HOLDING_ID.eq(old.holding_id)))?
        .into_iter()
        .find(|t| t.day == old.day && t.amount == old.amount.saturating_add(old.fees))
        .map(|t| t.id))
}
pub fn set_values(s: &impl Changes, r: SetValues) -> Result<()> {
    for value in r.values {
        save(s, value)?;
    }
    Ok(())
}

pub fn save_loan(s: &impl Changes, r: SaveLoan) -> Result<()> {
    save(s, r.loan.clone())?;
    if let Some(account) = r.pay_from {
        let source = s.get::<AccountRow>(&account)?.ok_or_else(not_found)?;
        if source.owner_id != r.loan.owner_id {
            return Err(not_yours());
        }
        let id = Id::derived("fincal.loan_repeat", &r.loan.id.to_string());
        let repeat = RepeatRow {
            id,
            account_id: account,
            name: r.loan.name.clone(),
            kind: "expense".into(),
            amount: r.loan.emi,
            payee_id: None,
            category_id: None,
            to_account_id: None,
            envelope_id: None,
            loan_id: Some(r.loan.id),
            holding_id: None,
            method: "debit".into(),
            repeats: format!("FREQ=MONTHLY;BYMONTHDAY={}", r.loan.due_day),
            starts_on: r.loan.balance_on.clone(),
            ends_on: r.loan.ends_on.clone(),
            automatic: false,
            paused: r.loan.archived || r.loan.emi == 0,
        };
        save(s, repeat)?;
    }
    Ok(())
}
pub fn delete_loan(s: &impl Changes, r: DeleteLoan) -> Result<()> {
    if !s.all(TransactionRow::query().filter(TransactionRow::LOAN_ID.eq(r.id)))?.is_empty() {
        return Err(invalid("Archive a loan with payments instead of deleting it."));
    }
    let repeat = Id::derived("fincal.loan_repeat", &r.id.to_string());
    crate::store::remove::<RepeatRow>(s, &repeat)?;
    crate::store::remove::<LoanRow>(s, &r.id)
}

pub fn save_preference(s: &impl Changes, mut r: SavePreference) -> Result<()> {
    r.preference.owner_id = s.user()?;
    r.preference.id = preference_id(r.preference.owner_id);
    save(s, r.preference)
}
pub fn save_setting(s: &impl Changes, mut r: SaveSetting) -> Result<()> {
    r.setting.id = setting_id();
    save(s, r.setting)
}
pub fn save_plan(s: &impl Changes, mut r: SavePlan) -> Result<()> {
    r.plan.edited_at = now();
    save(s, r.plan)
}
pub fn delete_plan(s: &impl Changes, r: DeletePlan) -> Result<()> {
    crate::store::remove::<PlanRow>(s, &r.id)
}
pub fn calculate(s: &impl Rows, r: Calculate) -> Result<PlanResult> {
    let savings = if r.input_requires_savings() {
        let mut total = 0;
        for h in s.all(HoldingRow::query().filter(HoldingRow::RETIREMENT.eq(true)))? {
            total += holdings::holding_info(s, h, reports::today())?.value;
        }
        Some(total)
    } else {
        None
    };
    crate::plans::calculate(&r.input, savings)
}
trait PlanSavings {
    fn input_requires_savings(&self) -> bool;
}
impl PlanSavings for Calculate {
    fn input_requires_savings(&self) -> bool {
        match &self.input {
            PlanInput::Retirement { input } => input.savings.is_none(),
            PlanInput::Finance { input } => input.savings.is_none(),
        }
    }
}
pub fn calculate_finance(_: &impl Rows, r: CalculateFinance) -> Result<CalculatorResult> {
    crate::calculators::calculate(&r.name, &r.input)
}

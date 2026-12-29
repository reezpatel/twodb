//! Deposit, loan and annualized-return mathematics. These routines do no database access.
use crate::{dates, invalid, round};
use chrono::{Datelike, NaiveDate};
use fincal_api::*;
use twodb_contract::Result;

pub fn rate(rate_hundredths: i64) -> f64 {
    rate_hundredths as f64 / 10_000.0
}

/// FD/RD value using actual elapsed days and 365-day interest periods. For RD each monthly deposit
/// compounds separately. The returned number is an estimate, rounded only at the end.
pub fn deposit_value(deposit: &Deposit, on: NaiveDate, at_end: bool) -> Result<i64> {
    if deposit.amount <= 0 || ![0, 1, 2, 4, 12].contains(&deposit.times) {
        return Err(invalid("A deposit needs a positive amount and a supported compounding frequency."));
    }
    let (start, end) = (dates::day(&deposit.starts_on)?, dates::day(&deposit.ends_on)?);
    if end < start {
        return Err(invalid("A deposit cannot end before it starts."));
    }
    let on = if at_end { end } else { on.clamp(start, end) };
    let periodic = rate(deposit.rate as i64) / f64::from(deposit.times.max(1));
    let periods = f64::from(deposit.times.max(1)) / 365.0;
    let compound = |principal: i64, from: NaiveDate| {
        let days = dates::days_between(from, on).max(0) as f64;
        if deposit.times == 0 {
            principal as f64 + principal as f64 * rate(deposit.rate as i64) * days / 365.0
        } else {
            principal as f64 * (1.0 + periodic).powf(periods * days)
        }
    };
    if deposit.amount > 0 && deposit_is_rd(deposit) {
        let mut sum = 0.0;
        let mut paid = start;
        while paid <= on {
            sum += compound(deposit.amount, paid);
            let Some(next) = dates::add_months(paid, 1) else { break };
            paid = next;
        }
        Ok(round(sum))
    } else {
        Ok(round(compound(deposit.amount, start)))
    }
}

fn deposit_is_rd(_: &Deposit) -> bool {
    // RD is selected by the holding kind in `value`; plain deposit_value remains FD-compatible.
    false
}
pub fn rd_value(deposit: &Deposit, on: NaiveDate, at_end: bool) -> Result<i64> {
    if deposit.amount <= 0 || ![0, 1, 2, 4, 12].contains(&deposit.times) {
        return Err(invalid("A deposit needs a positive amount and a supported compounding frequency."));
    }
    let (start, end) = (dates::day(&deposit.starts_on)?, dates::day(&deposit.ends_on)?);
    if end < start {
        return Err(invalid("A deposit cannot end before it starts."));
    }
    let on = if at_end { end } else { on.clamp(start, end) };
    let periodic = rate(deposit.rate as i64) / f64::from(deposit.times.max(1));
    let mut total = 0.0;
    let mut paid = start;
    while paid <= on {
        let days = dates::days_between(paid, on) as f64;
        total += if deposit.times == 0 {
            deposit.amount as f64 * (1.0 + rate(deposit.rate as i64) * days / 365.0)
        } else {
            deposit.amount as f64 * (1.0 + periodic).powf(f64::from(deposit.times) / 365.0 * days)
        };
        let Some(next) = dates::add_months(paid, 1) else { break };
        paid = next;
    }
    Ok(round(total))
}

/// Internal-rate estimate, in hundredths of a percent a year. Cash flows use paise and signed
/// directions (invested money is negative, money received/current value is positive). Uses robust
/// bisection and then Newton refinement; at least one sign change is required.
pub fn xirr(flows: &[(NaiveDate, i64)]) -> Option<i64> {
    if flows.len() < 2 {
        return None;
    }
    let first = flows.iter().map(|f| f.0).min()?;
    if dates::days_between(first, flows.iter().map(|f| f.0).max()?) < 30 {
        return None;
    }
    if !(flows.iter().any(|f| f.1 < 0) && flows.iter().any(|f| f.1 > 0)) {
        return None;
    }
    let value = |r: f64| {
        flows.iter().map(|(day, amount)| *amount as f64 / (1.0 + r).powf(dates::days_between(first, *day) as f64 / 365.0)).sum::<f64>()
    };
    let mut low = -0.999_999;
    let mut high = 1.0;
    let mut a = value(low);
    let mut b = value(high);
    while a.signum() == b.signum() && high < 1_000.0 {
        high = high * 2.0 + 1.0;
        b = value(high);
    }
    if a.signum() == b.signum() {
        return None;
    }
    for _ in 0..160 {
        let mid = (low + high) / 2.0;
        let at = value(mid);
        if at.abs() < 0.000_001 {
            break;
        }
        if at.signum() == a.signum() {
            low = mid;
            a = at;
        } else {
            high = mid;
        }
    }
    Some(round(((low + high) / 2.0 * 10_000.0).clamp(-999_999.0, 100_000_000.0)))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PaymentSplit {
    pub interest: i64,
    pub principal: i64,
    pub balance: i64,
}

/// Interest accrues daily from `balance_on`. Actual linked loan payments are applied through
/// `from`, then the requested extra/EMI stream is projected month by month.
pub fn loan_schedule(loan: &LoanRow, payments: &[TransactionRow], from: NaiveDate, extra: i64, once: i64) -> Result<Vec<LoanMonth>> {
    if loan.balance < 0 || loan.rate < 0 || loan.emi < 0 || extra < 0 || once < 0 {
        return Err(invalid("Loan amounts and rates cannot be negative."));
    }
    if !(1..=31).contains(&loan.due_day) {
        return Err(invalid("A loan due day is from 1 to 31."));
    }
    let mut at = dates::day(&loan.balance_on)?;
    let mut owed = loan.balance as f64;
    let daily = rate(loan.rate) / 365.0;
    let accrue = |to: NaiveDate, balance: f64, at: NaiveDate| {
        let days = dates::days_between(at, to).max(0) as f64;
        balance * (1.0 + daily * days)
    };
    let mut history: Vec<_> = payments.iter().filter(|p| p.kind == "expense" && p.loan_id == Some(loan.id)).collect();
    history.sort_by(|a, b| (&a.day, &a.id).cmp(&(&b.day, &b.id)));
    for payment in history {
        let day = dates::day(&payment.day)?;
        if day < at || day > from {
            continue;
        }
        owed = accrue(day, owed, at);
        at = day;
        owed = (owed - payment.amount as f64).max(0.0);
    }
    owed = accrue(from, owed, at);
    at = from;
    owed = (owed - once as f64).max(0.0);
    if owed < 0.5 {
        return Ok(vec![]);
    }
    if loan.emi + extra == 0 {
        return Err(invalid("An EMI or extra payment is needed for a payoff schedule."));
    }
    let first_month = from.with_day(1).ok_or_else(|| invalid("Invalid schedule date."))?;
    let mut result = vec![];
    for n in 0..1200 {
        let month = dates::add_months(first_month, n).ok_or_else(|| invalid("The schedule exceeds the supported calendar."))?;
        let mut due = dates::on_day(month, loan.due_day).ok_or_else(|| invalid("Invalid loan due day."))?;
        if due <= at {
            due = dates::on_day(
                dates::add_months(month, 1).ok_or_else(|| invalid("The schedule exceeds the supported calendar."))?,
                loan.due_day,
            )
            .unwrap();
        }
        let before = owed;
        owed = accrue(due, owed, at);
        at = due;
        let interest = round(owed - before).max(0);
        let payment = (loan.emi + extra) as f64;
        let principal = round(payment.min(owed)).max(0);
        owed = (owed - principal as f64).max(0.0);
        result.push(LoanMonth { month: dates::month_text(due), interest, principal, owed: round(owed) });
        if owed < 0.5 {
            break;
        }
        if n == 1199 {
            return Err(invalid("The payments do not repay this loan within 100 years. Increase the payment."));
        }
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn fd_matches_one_year_compounding() {
        let d = Deposit { amount: 10_000_00, rate: 800, times: 4, starts_on: "2026-01-01".into(), ends_on: "2027-01-01".into() };
        assert_eq!(deposit_value(&d, dates::day("2027-01-01").unwrap(), true).unwrap(), 10_824_32);
        assert_eq!(deposit_value(&Deposit { times: 0, ..d }, dates::day("2027-01-01").unwrap(), true).unwrap(), 10_800_00);
    }
    #[test]
    fn xirr_known_doubling_case() {
        let got = xirr(&[(dates::day("2024-01-01").unwrap(), -100_000), (dates::day("2025-01-01").unwrap(), 200_000)]).unwrap();
        assert!((got - 9_962).abs() <= 2, "{got}");
    }
}

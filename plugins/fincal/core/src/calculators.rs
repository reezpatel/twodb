//! EMI, SIP, lump sum, deposits, goals, withdrawals, FIRE, CAGR, inflation, card debt and PPF.
use crate::{
    calculations::{deposit_value, rate, rd_value},
    dates, invalid, round,
};
use fincal_api::*;
use twodb_contract::Result;

pub fn emi(principal: i64, annual_rate: i64, months: u32) -> Result<i64> {
    if principal <= 0 || annual_rate < 0 || months == 0 {
        return Err(invalid("EMI needs a positive principal, duration and a non-negative rate."));
    }
    let monthly = rate(annual_rate) / 12.0;
    if monthly == 0.0 {
        Ok(round(principal as f64 / months as f64))
    } else {
        Ok(round(principal as f64 * monthly * (1.0 + monthly).powi(months as i32) / ((1.0 + monthly).powi(months as i32) - 1.0)))
    }
}

/// A deterministic yearly projection used by the calculators. Contributions happen monthly; the
/// step-up applies at each anniversary. Values and interest are rounded for presentation only.
fn project(monthly: i64, current: i64, annual_rate: i64, step_up: i64, months: u32) -> (Vec<CalculatorYear>, i64, i64) {
    let mut balance = current as f64;
    let mut invested = current as f64;
    let mut years = vec![];
    let monthly_rate = rate(annual_rate) / 12.0;
    for month in 0..months {
        let contribution = monthly as f64 * (1.0 + rate(step_up)).powi((month / 12) as i32);
        invested += contribution;
        balance = (balance + contribution) * (1.0 + monthly_rate);
        if month % 12 == 11 || month + 1 == months {
            let n = (month / 12 + 1) as usize;
            let value = round(balance);
            let paid = round(invested);
            years.push(CalculatorYear { year: n as u32, invested: paid, interest: value - paid, value });
        }
    }
    let invested = round(invested);
    (years, invested, round(balance) - invested)
}

pub fn calculate(name: &str, input: &CalculatorInput) -> Result<CalculatorResult> {
    if input.rate < 0 || input.inflation < 0 || input.step_up < 0 {
        return Err(invalid("Rates and step-up cannot be negative."));
    }
    let months = if input.months > 0 { input.months } else { input.years.saturating_mul(12) };
    let empty = || CalculatorResult { amount: 0, total: 0, interest: 0, months: None, years: vec![] };
    match name {
        "emi" | "card_debt" => {
            let amount = emi(input.principal, input.rate, months)?;
            let total = round(amount as f64 * months as f64);
            let mut result = empty();
            result.amount = amount;
            result.total = total;
            result.interest = total - input.principal;
            result.months = Some(months);
            if name == "card_debt" && input.extra > 0 {
                result.amount = result.amount.saturating_add(input.extra);
            }
            Ok(result)
        }
        "sip" | "rd" | "ppf" | "goal" => {
            if name == "goal" {
                if input.target <= input.current || months == 0 {
                    return Ok(CalculatorResult { amount: 0, total: input.target, interest: 0, months: Some(months), years: vec![] });
                }
                let (low, high) = (0i64, input.target.max(input.monthly.max(1)).saturating_mul(2).max(1));
                let mut a = low;
                let mut b = high;
                while b < i64::MAX / 4 {
                    let value =
                        project(b, input.current, input.rate, input.step_up, months).0.last().map(|y| y.value).unwrap_or(input.current);
                    if value >= input.target {
                        break;
                    }
                    a = b;
                    b = b.saturating_mul(2);
                }
                for _ in 0..80 {
                    let mid = a + (b - a) / 2;
                    let value =
                        project(mid, input.current, input.rate, input.step_up, months).0.last().map(|y| y.value).unwrap_or(input.current);
                    if value >= input.target {
                        b = mid;
                    } else {
                        a = mid;
                    }
                    if b - a <= 1 {
                        break;
                    }
                }
                let monthly = b;
                let (years, _invested, interest) = project(monthly, input.current, input.rate, input.step_up, months);
                return Ok(CalculatorResult {
                    amount: monthly,
                    total: years.last().map(|y| y.value).unwrap_or(input.current),
                    interest,
                    months: Some(months),
                    years,
                });
            }
            let monthly = if input.monthly > 0 { input.monthly } else { input.annual / 12 };
            if monthly <= 0 || months == 0 {
                return Err(invalid("A monthly amount and duration are needed."));
            }
            if name == "rd" || name == "ppf" {
                let start = dates::day("2000-01-01")?;
                let end = dates::add_months(start, months as i32).ok_or_else(|| invalid("The duration is too long."))?;
                let deposit = Deposit {
                    amount: monthly,
                    rate: input.rate.max(0) as u32,
                    times: if name == "ppf" { 1 } else { 4 },
                    starts_on: start.to_string(),
                    ends_on: end.to_string(),
                };
                let value = if name == "ppf" { deposit_value(&deposit, end, true)? } else { rd_value(&deposit, end, true)? };
                let invested = round(monthly as f64 * months as f64);
                return Ok(CalculatorResult {
                    amount: value,
                    total: invested,
                    interest: value - invested,
                    months: Some(months),
                    years: vec![],
                });
            }
            let (years, invested, interest) = project(monthly, input.current, input.rate, input.step_up, months);
            let total = years.last().map(|y| y.value).unwrap_or(input.current);
            Ok(CalculatorResult { amount: total, total: invested, interest, months: Some(months), years })
        }
        "single" | "fd" | "inflation" | "cagr" => {
            if name == "cagr" {
                if input.principal <= 0 || input.current <= 0 || input.years == 0 {
                    return Err(invalid("CAGR needs a start value, end value and years."));
                }
                let cagr = ((input.current as f64 / input.principal as f64).powf(1.0 / input.years as f64) - 1.0) * 10_000.0;
                return Ok(CalculatorResult { amount: round(cagr), ..empty() });
            }
            if input.principal <= 0 || months == 0 {
                return Err(invalid("A principal and duration are needed."));
            }
            let years = months as f64 / 12.0;
            let value = if name == "inflation" {
                round(input.principal as f64 * (1.0 + rate(input.inflation)).powf(years))
            } else {
                round(input.principal as f64 * (1.0 + rate(input.rate)).powf(years))
            };
            Ok(CalculatorResult {
                amount: value,
                total: input.principal,
                interest: value - input.principal,
                months: Some(months),
                years: vec![],
            })
        }
        "withdrawal" => {
            if input.current <= 0 || input.monthly <= 0 || months == 0 {
                return Err(invalid("Withdrawal needs savings, monthly spending and a duration."));
            }
            let mut balance = input.current as f64;
            let monthly_rate = rate(input.rate) / 12.0;
            let monthly_inflation = rate(input.inflation) / 12.0;
            let mut spending = input.monthly as f64;
            let mut years = vec![];
            let mut survived = 0;
            for month in 0..months {
                balance *= 1.0 + monthly_rate;
                balance -= spending;
                spending *= 1.0 + monthly_inflation;
                if balance < 0.0 {
                    break;
                }
                survived += 1;
                if month % 12 == 11 {
                    years.push(CalculatorYear { year: month / 12 + 1, invested: 0, interest: 0, value: round(balance) });
                }
            }
            Ok(CalculatorResult { amount: round(balance.max(0.0)), total: input.current, interest: 0, months: Some(survived), years })
        }
        "fire" => {
            if input.monthly < 0 || input.inflation < 0 {
                return Err(invalid("Spending cannot be negative."));
            }
            let withdrawal_rate = if input.rate > 0 { input.rate } else { 400 };
            let corpus = round(input.monthly as f64 * 12.0 / rate(withdrawal_rate));
            let (years, invested, interest) = project(input.annual / 12, input.current, input.rate.max(400), input.step_up, months.max(1));
            Ok(CalculatorResult { amount: corpus, total: invested, interest, months: Some(months), years })
        }
        _ => {
            Err(invalid("Unknown calculator. Choose emi, sip, single, fd, rd, goal, withdrawal, fire, cagr, inflation, card_debt or ppf."))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn input() -> CalculatorInput {
        CalculatorInput { principal: 5_000_000_00, monthly: 50_000_00, rate: 1_200, months: 240, ..Default::default() }
    }
    #[test]
    fn standard_emi() {
        // ₹50 lakh, 12%, 20 years: about ₹55,054.
        let got = emi(input().principal, input().rate, 240).unwrap();
        assert!((got - 5_505_432).abs() < 2, "{got}");
    }
    #[test]
    fn zero_rate_is_exact() {
        assert_eq!(emi(120_000, 0, 12).unwrap(), 10_000);
    }
    #[test]
    fn cagr_doubling() {
        let got = calculate("cagr", &CalculatorInput { principal: 100_000, current: 200_000, years: 1, ..Default::default() }).unwrap();
        assert_eq!(got.amount, 10_000);
    }
}

//! Retirement and finance plans. Rates are estimates; annual rows let a caller inspect every step.
use crate::{calculations::rate, invalid, round};
use fincal_api::*;
use twodb_contract::Result;

fn validate(age: u32, retire_at: u32, live_until: u32) -> Result<()> {
    if age >= retire_at || retire_at >= live_until || live_until > 120 {
        Err(invalid("Ages must satisfy current age < retirement age < life expectancy (at most 120)."))
    } else {
        Ok(())
    }
}

#[derive(Clone)]
struct Model {
    age: u32,
    retire_at: u32,
    live_until: u32,
    spending: i64,
    saving: i64,
    savings: i64,
    step_up: u32,
    step_years: u32,
    inflation: u32,
    before: u32,
    after: u32,
    legacy: i64,
    expenses: Vec<BigExpense>,
}

fn run(model: &Model) -> (PlanResult, i64) {
    let mut balance = model.savings as f64;
    let mut rows = vec![];
    let mut gone_at = None;
    let mut required = 0.0;
    for year in 0..model.live_until - model.age {
        let age = model.age + year;
        let working = age < model.retire_at;
        let annual_rate = rate(if working { model.before as i64 } else { model.after as i64 });
        let inflation = rate(model.inflation as i64);
        let spending = if working { 0.0 } else { model.spending as f64 * 12.0 * (1.0 + inflation).powi(year as i32) };
        let saving = if working {
            let steps = if model.step_years == 0 { year } else { year / model.step_years };
            model.saving as f64 * 12.0 * (1.0 + rate(model.step_up as i64)).powi(steps as i32)
        } else {
            0.0
        };
        let big: f64 =
            model.expenses.iter().filter(|e| e.in_years == year).map(|e| e.amount as f64 * (1.0 + inflation).powi(e.in_years as i32)).sum();
        if working {
            required += big;
        }
        balance = (balance + saving - spending - big) * (1.0 + annual_rate);
        if age == model.live_until {
            balance -= model.legacy as f64 * (1.0 + inflation).powi(year as i32);
        }
        if balance < 0.0 && gone_at.is_none() {
            gone_at = Some(age);
        }
        rows.push(PlanYear {
            age,
            year,
            saved: round(saving),
            spent: round(spending),
            big_expenses: round(big),
            balance: round(balance),
            real_balance: round(balance / (1.0 + inflation).powi(year as i32)),
        });
    }
    (
        PlanResult { needed: round(required), expected: round(balance.max(0.0)), monthly_saving: model.saving, gone_at, years: rows },
        round(balance),
    )
}

pub fn retirement(input: &RetirementInput, holdings_savings: Option<i64>) -> Result<PlanResult> {
    validate(input.age, input.retire_at, input.live_until)?;
    if input.monthly_spending < 0 || input.monthly_saving < 0 {
        return Err(invalid("Monthly amounts cannot be negative."));
    }
    let model = Model {
        age: input.age,
        retire_at: input.retire_at,
        live_until: input.live_until,
        spending: input.monthly_spending,
        saving: input.monthly_saving,
        savings: input.savings.or(holdings_savings).unwrap_or(0),
        step_up: input.step_up,
        step_years: 1,
        inflation: input.inflation,
        before: input.return_before,
        after: input.return_after,
        legacy: 0,
        expenses: vec![],
    };
    let (mut result, final_balance) = run(&model);
    result.expected = final_balance.max(0);
    // Solve the monthly saving needed for the money to last, without hiding the caller's estimate.
    let mut low = 0;
    let mut high = input.monthly_saving.max(input.monthly_spending).max(1);
    while run(&Model { saving: high, ..model.clone() }).1 < 0 && high < i64::MAX / 4 {
        high = high.saturating_mul(2);
    }
    for _ in 0..70 {
        let mid = low + (high - low) / 2;
        if run(&Model { saving: mid, ..model.clone() }).1 >= 0 {
            high = mid;
        } else {
            low = mid;
        }
        if high - low <= 1 {
            break;
        }
    }
    result.needed = high;
    Ok(result)
}

pub fn finance(input: &FinanceInput, holdings_savings: Option<i64>) -> Result<PlanResult> {
    validate(input.age, input.retire_at, input.live_until)?;
    if input.monthly_spending < 0 || input.legacy < 0 || input.big_expenses.iter().any(|e| e.amount < 0) {
        return Err(invalid("Plan amounts cannot be negative."));
    }
    let model = Model {
        age: input.age,
        retire_at: input.retire_at,
        live_until: input.live_until,
        spending: input.monthly_spending,
        saving: 0,
        savings: input.savings.or(holdings_savings).unwrap_or(0),
        step_up: input.step_up,
        step_years: input.step_years.max(1),
        inflation: input.inflation,
        before: input.return_before,
        after: input.return_after,
        legacy: input.legacy,
        expenses: input.big_expenses.clone(),
    };
    let mut low = 0;
    let mut high = input.monthly_spending.max(1);
    while run(&Model { saving: high, ..model.clone() }).1 < 0 && high < i64::MAX / 4 {
        high = high.saturating_mul(2);
    }
    for _ in 0..70 {
        let mid = low + (high - low) / 2;
        if run(&Model { saving: mid, ..model.clone() }).1 >= 0 {
            high = mid;
        } else {
            low = mid;
        }
        if high - low <= 1 {
            break;
        }
    }
    let (mut result, final_balance) = run(&Model { saving: high, ..model.clone() });
    result.monthly_saving = high;
    result.expected = final_balance.max(0);
    result.gone_at = None;
    Ok(result)
}

pub fn calculate(input: &PlanInput, holdings_savings: Option<i64>) -> Result<PlanResult> {
    match input {
        PlanInput::Retirement { input } => retirement(input, holdings_savings),
        PlanInput::Finance { input } => finance(input, holdings_savings),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn zero_return_and_inflation_are_exact() {
        let input = RetirementInput {
            age: 30,
            retire_at: 40,
            live_until: 50,
            monthly_spending: 1_200_00,
            monthly_saving: 0,
            step_up: 0,
            inflation: 0,
            return_before: 0,
            return_after: 0,
            savings: Some(0),
        };
        let result = retirement(&input, None).unwrap();
        // Ten years of saving must cover ten years of annual spending.
        assert_eq!(result.needed, 1_200_00);
        assert_eq!(result.expected, 0);
    }
    #[test]
    fn invalid_ages_are_refused() {
        assert!(
            retirement(
                &RetirementInput {
                    age: 60,
                    retire_at: 55,
                    live_until: 90,
                    monthly_spending: 0,
                    monthly_saving: 0,
                    step_up: 0,
                    inflation: 0,
                    return_before: 0,
                    return_after: 0,
                    savings: None
                },
                None
            )
            .is_err()
        );
    }
}

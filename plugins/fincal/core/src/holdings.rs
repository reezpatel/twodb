//! Average-cost holdings (not FIFO/tax lots), cash flows and valuation.
use crate::{
    calculations::{deposit_value, rd_value, xirr},
    dates, invalid,
    store::Rows,
};
use chrono::NaiveDate;
use fincal_api::*;
use twodb_contract::Row;
use twodb_contract::{Id, Result};

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Position {
    pub quantity: i64,
    /// Average cost of the pieces still held, in paise.
    pub invested: i64,
    pub received: i64,
}

pub fn position(trades: &[TradeRow]) -> Result<Position> {
    let mut ordered: Vec<_> = trades.iter().collect();
    ordered.sort_by(|a, b| (&a.day, &a.id).cmp(&(&b.day, &b.id)));
    let mut quantity = 0i128;
    let mut cost = 0i128;
    let mut received = 0i128;
    for trade in ordered {
        let amount = trade.amount as i128;
        match trade.kind.as_str() {
            "buy" | "payment" => {
                quantity += trade.quantity as i128;
                cost += amount + trade.fees as i128;
            }
            "sell" | "withdrawal" => {
                if trade.quantity < 0 || trade.quantity as i128 > quantity {
                    return Err(crate::error("fincal.too_many_sold", "More pieces were sold than were held on that day."));
                }
                let sold_cost = if quantity == 0 { 0 } else { cost * trade.quantity as i128 / quantity };
                cost -= sold_cost;
                quantity -= trade.quantity as i128;
                received += amount - trade.fees as i128 - sold_cost;
            }
            "bonus" => {
                if trade.quantity < 0 {
                    return Err(invalid("Bonus quantity cannot be negative."));
                }
                quantity += trade.quantity as i128;
            }
            "split" => {
                if trade.quantity <= 0 {
                    return Err(invalid("A split needs a positive ratio in quantity units."));
                }
                quantity = quantity * trade.quantity as i128 / 100_000_000;
            }
            "dividend" | "interest" => received += amount - trade.fees as i128,
            _ => return Err(invalid("A trade kind is buy, sell, bonus, split, dividend, payment, withdrawal or interest.")),
        }
    }
    Ok(Position {
        quantity: quantity.clamp(i64::MIN as i128, i64::MAX as i128) as i64,
        invested: cost.clamp(i64::MIN as i128, i64::MAX as i128) as i64,
        received: received.clamp(i64::MIN as i128, i64::MAX as i128) as i64,
    })
}

pub fn value_of_quantity(quantity: i64, price: i64) -> i64 {
    ((quantity as i128 * price as i128 + 5_000_000_000) / 10_000_000_000i128).clamp(i64::MIN as i128, i64::MAX as i128) as i64
}

pub fn average_price(position: Position) -> i64 {
    if position.quantity == 0 {
        return 0;
    }
    ((position.invested as i128 * 10_000_000_000i128 + position.quantity as i128 / 2) / position.quantity as i128)
        .clamp(i64::MIN as i128, i64::MAX as i128) as i64
}

pub fn holding_info(s: &impl Rows, holding: HoldingRow, today: NaiveDate) -> Result<HoldingInfo> {
    let trades = s.all(TradeRow::query().filter(TradeRow::HOLDING_ID.eq(holding.id)))?;
    let position = position(&trades)?;
    let instrument = match holding.instrument_id {
        Some(id) => s.get::<InstrumentRow>(&id)?,
        None => None,
    };
    let mut values = s.all(HoldingValueRow::query().filter(HoldingValueRow::HOLDING_ID.eq(holding.id)))?;
    values.sort_by(|a, b| a.day.cmp(&b.day));
    let manual = values.iter().rev().find(|v| dates::day(&v.day).is_ok_and(|d| d <= today));
    let (mut value, value_on) = if let Some(deposit) = holding.deposit.0.as_ref() {
        let value = if holding.kind == "rd" { rd_value(deposit, today, false)? } else { deposit_value(deposit, today, false)? };
        (value, Some(today.to_string()))
    } else if let Some(instrument) = &instrument {
        (instrument.price.map(|price| value_of_quantity(position.quantity, price)).unwrap_or(0), instrument.price_on.clone())
    } else if let Some(value) = manual {
        (value.value, Some(value.day.clone()))
    } else {
        (0, None)
    };
    let change = instrument
        .as_ref()
        .and_then(|i| Some((i.price?, i.before?)))
        .map(|(now, before)| value_of_quantity(position.quantity, now).saturating_sub(value_of_quantity(position.quantity, before)))
        .unwrap_or(0);
    if value == 0 && position.invested != 0 && instrument.is_none() && holding.deposit.0.is_none() && manual.is_none() {
        value = position.invested;
    }
    let mut flows: Vec<_> = trades
        .iter()
        .filter_map(|t| {
            let amount = match t.kind.as_str() {
                "buy" | "payment" => -t.amount.saturating_sub(t.fees),
                "sell" | "withdrawal" | "dividend" | "interest" => t.amount.saturating_sub(t.fees),
                _ => return None,
            };
            Some((dates::day(&t.day).ok()?, amount))
        })
        .collect();
    if value != 0 {
        flows.push((today, value));
    }
    let at_the_end = holding
        .deposit
        .0
        .as_ref()
        .map(|d| {
            if holding.kind == "rd" {
                rd_value(d, dates::day(&d.ends_on).unwrap_or(today), true)
            } else {
                deposit_value(d, dates::day(&d.ends_on).unwrap_or(today), true)
            }
        })
        .transpose()?;
    Ok(HoldingInfo {
        average: average_price(position),
        quantity: position.quantity,
        invested: position.invested,
        received: position.received,
        yearly: xirr(&flows),
        value,
        change,
        value_on,
        at_the_end,
        holding,
        instrument,
    })
}

pub fn validate_sell_sequence(trades: &[TradeRow]) -> Result<()> {
    position(trades).map(drop)
}

pub fn transaction_for_trade(trade: &TradeRow, account: Id<AccountRow>, holding: Id<HoldingRow>, now: i64) -> Result<TransactionRow> {
    let kind = match trade.kind.as_str() {
        "buy" | "payment" => "expense",
        "sell" | "withdrawal" | "dividend" | "interest" => "income",
        _ => return Err(invalid("Only cash trades need an account transaction.")),
    };
    Ok(TransactionRow {
        id: Id::derived("fincal.trade_transaction", &trade.id.to_string()),
        account_id: account,
        kind: kind.into(),
        amount: trade.amount.checked_add(trade.fees).ok_or_else(|| invalid("The trade amount is too large."))?,
        day: trade.day.clone(),
        payee_id: None,
        category_id: None,
        to_account_id: None,
        accepted: false,
        envelope_id: None,
        loan_id: None,
        holding_id: Some(holding),
        note: trade.note.clone(),
        method: "other".into(),
        reference: None,
        repeat_id: None,
        created_at: now,
        edited_at: now,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    fn trade(id: u8, day: &str, kind: &str, quantity: i64, amount: i64) -> TradeRow {
        TradeRow {
            holding_id: Id::derived("test.holding", "one"),
            id: Id::derived("test.trade", &id.to_string()),
            day: day.into(),
            kind: kind.into(),
            quantity,
            price: 0,
            amount,
            fees: 0,
            note: String::new(),
        }
    }
    #[test]
    fn bonus_split_sell_and_buy_again() {
        let mut trades = vec![
            trade(1, "2025-01-01", "buy", 100_000_000, 100_000),
            trade(2, "2025-02-01", "bonus", 100_000_000, 0),
            trade(3, "2025-03-01", "split", 200_000_000, 0),
            trade(4, "2025-04-01", "sell", 400_000_000, 200_000),
            trade(5, "2025-05-01", "buy", 100_000_000, 60_000),
        ];
        let got = position(&trades).unwrap();
        assert_eq!((got.quantity, got.invested, got.received), (100_000_000, 60_000, 100_000));
        trades.reverse();
        assert_eq!(position(&trades).unwrap(), got);
    }
    #[test]
    fn cannot_sell_before_buying() {
        assert_eq!(
            position(&[trade(1, "2025-01-01", "buy", 100_000_000, 100_000), trade(2, "2024-12-01", "sell", 100_000_000, 100_000)])
                .unwrap_err()
                .code,
            "fincal.too_many_sold"
        );
    }
    #[test]
    fn price_units_are_paise() {
        assert_eq!(value_of_quantity(123_450_000, 316_106), 3_902);
    }
}

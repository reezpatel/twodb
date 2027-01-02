//! Market-data retrieval and parser adapters. Parsing is strict: HTML, unknown columns, short
//! files and invalid units are rejected instead of replacing good prices.
use crate::{
    Cx, Fincal,
    tables::{ListingRow, PriceFailureRow, PriceRow},
};
use chrono::{Datelike, Timelike};
use fincal_api::*;
use fincal_core::dates;
use std::io::Read;
use twodb_sdk::prelude::*;

pub fn register(r: &mut Registrar<Fincal>) {
    r.job(fetch_prices);
    r.job(fetch_history);
    r.method(search);
    r.method(add);
    r.method(prices);
    r.every("prices", Duration::from_secs(3600), schedule);
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct Listing {
    source: String,
    day: Option<String>,
    code: String,
    isin: Option<String>,
    name: String,
    kind: String,
    price: i64,
}
fn decimal(text: &str, scale: i64) -> Option<i64> {
    let text = text.trim().replace(',', "");
    if text.is_empty() || text.starts_with('<') {
        return None;
    }
    let negative = text.starts_with('-');
    let text = text.trim_start_matches(['-', '+']);
    let (whole, fraction) = text.split_once('.').unwrap_or((&text, ""));
    if !whole.bytes().all(|b| b.is_ascii_digit()) || !fraction.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let mut scaled = whole.parse::<i128>().ok()?.checked_mul(scale as i128)?;
    let digits = fraction.as_bytes();
    let mut base = scale / 10;
    for digit in digits {
        if base == 0 {
            break;
        }
        scaled += i128::from(digit - b'0') * base as i128;
        base /= 10;
    }
    let value = if negative { -scaled } else { scaled };
    i64::try_from(value).ok()
}

/// AMFI NAVAll.txt: `Scheme Code;ISIN Div Payout/ISIN Growth;ISIN Div Reinvestment;Scheme Name;Net Asset Value;Date`.
fn amfi(text: &str, _day: &str) -> Result<Vec<Listing>> {
    let mut result = vec![];
    for line in text.lines() {
        let parts: Vec<_> = line.split(';').collect();
        if parts.len() < 6 || parts[0].trim().parse::<u64>().is_err() {
            continue;
        }
        let Some(price) = decimal(parts[4], 10_000) else { continue };
        let isin = [parts[1], parts[2]].into_iter().map(str::trim).find(|s| !s.is_empty() && *s != "-").map(str::to_string);
        result.push(Listing {
            source: "amfi".into(),
            day: provider_day(parts[5]),
            code: parts[0].trim().into(),
            isin,
            name: parts[3].trim().into(),
            kind: "fund".into(),
            price,
        });
    }
    if result.is_empty() {
        return Err(fincal_core::invalid("The AMFI response had no recognized fund rows."));
    }
    Ok(result)
}
fn bse(text: &str) -> Result<Vec<Listing>> {
    let mut reader = csv::Reader::from_reader(text.as_bytes());
    let headers = reader.headers().map_err(Error::internal)?.clone();
    let find = |names: &[&str]| headers.iter().position(|h| names.iter().any(|n| h.trim().eq_ignore_ascii_case(n)));
    let (code, name, close) = (
        find(&["SC_CODE", "SECURITY_CODE", "scrip code"]),
        find(&["SC_NAME", "SECURITY_NAME", "scrip name"]),
        find(&["CLOSE", "CLOSING_PRICE", "close price"]),
    );
    let (Some(code), Some(name), Some(close)) = (code, name, close) else {
        return Err(fincal_core::invalid("The BSE response had unknown columns."));
    };
    let isin = find(&["ISIN", "ISIN_CODE", "isin number"]);
    let mut result = vec![];
    for row in reader.records() {
        let row = row.map_err(Error::internal)?;
        let Some(price) = decimal(&row[close], 10_000) else { continue };
        result.push(Listing {
            source: "bse".into(),
            day: None,
            code: row[code].trim().into(),
            isin: isin.and_then(|i| row.get(i)).map(str::trim).filter(|s| !s.is_empty()).map(str::to_string),
            name: row[name].trim().into(),
            kind: "stock".into(),
            price,
        });
    }
    if result.is_empty() {
        return Err(fincal_core::invalid("The BSE response had no recognized prices."));
    }
    Ok(result)
}
fn nse_csv(text: &str) -> Result<Vec<Listing>> {
    let mut reader = csv::Reader::from_reader(text.as_bytes());
    let headers = reader.headers().map_err(Error::internal)?.clone();
    let find = |names: &[&str]| headers.iter().position(|h| names.iter().any(|n| h.trim().eq_ignore_ascii_case(n)));
    let (code, close) = (find(&["SYMBOL", "SYMBOL "]), find(&["CLOSE_PRICE", "CLOSE", "CLOSING PRICE"]));
    let (Some(code), Some(close)) = (code, close) else {
        return Err(fincal_core::invalid("The NSE response had unknown columns."));
    };
    let isin = find(&["ISIN", "ISIN NUMBER"]);
    let name = find(&["SECURITY_NAME", "SECURITY NAME", "NAME"]);
    let mut result = vec![];
    for row in reader.records() {
        let row = row.map_err(Error::internal)?;
        let Some(price) = decimal(&row[close], 10_000) else { continue };
        result.push(Listing {
            source: "nse".into(),
            day: find(&["DATE1", "DATE"]).and_then(|i| row.get(i)).and_then(provider_day),
            code: row[code].trim().into(),
            isin: isin.and_then(|i| row.get(i)).map(str::trim).filter(|s| !s.is_empty()).map(str::to_string),
            name: name.and_then(|i| row.get(i)).unwrap_or(row[code].trim()).trim().into(),
            kind: "stock".into(),
            price,
        });
    }
    if result.is_empty() {
        return Err(fincal_core::invalid("The NSE response had no recognized prices."));
    }
    Ok(result)
}
fn provider_day(text: &str) -> Option<String> {
    ["%d-%m-%Y", "%d-%b-%Y", "%d-%B-%Y", "%Y-%m-%d", "%e-%b-%Y"]
        .iter()
        .find_map(|format| chrono::NaiveDate::parse_from_str(text.trim(), format).ok())
        .map(|d| d.to_string())
}
fn text_of(value: &serde_json::Value) -> Option<String> {
    value
        .as_str()
        .map(str::to_string)
        .or_else(|| value.as_i64().map(|n| n.to_string()))
        .or_else(|| value.as_u64().map(|n| n.to_string()))
        .or_else(|| value.as_f64().map(|n| n.to_string()))
}
fn nps(text: &str) -> Result<Vec<Listing>> {
    let value: serde_json::Value = serde_json::from_str(text).map_err(|_| fincal_core::invalid("The NPS response is not valid JSON."))?;
    let rows: Vec<&serde_json::Value> = match &value {
        serde_json::Value::Array(rows) => rows.iter().collect(),
        serde_json::Value::Object(object) => ["data", "funds", "schemes", "result"]
            .iter()
            .find_map(|key| object.get(*key).and_then(serde_json::Value::as_array))
            .map(|rows| rows.iter().collect())
            .ok_or_else(|| fincal_core::invalid("The NPS response has no recognized fund list."))?,
        _ => return Err(fincal_core::invalid("The NPS response has no recognized fund list.")),
    };
    fn field<'a>(row: &'a serde_json::Value, names: &[&str]) -> Option<&'a serde_json::Value> {
        names.iter().find_map(|name| row.get(*name))
    }
    let mut result = vec![];
    for row in rows {
        let Some(code) = field(row, &["code", "scheme_code", "schemeCode", "Scheme Code", "pfm_code", "symbol"]).and_then(text_of) else {
            continue;
        };
        let Some(name) = field(row, &["name", "scheme_name", "schemeName", "Scheme Name", "scheme"]).and_then(text_of) else { continue };
        let nav = field(row, &["nav", "NAV", "price", "value"]).and_then(text_of).and_then(|v| decimal(&v, 10_000));
        let Some(price) = nav.filter(|p| *p > 0) else { continue };
        let isin = field(row, &["isin", "ISIN"]).and_then(text_of);
        result.push(Listing {
            source: "nps".into(),
            day: field(row, &["Last Updated", "last_updated", "date"]).and_then(text_of).and_then(|d| provider_day(&d)),
            code,
            isin,
            name,
            kind: "nps".into(),
            price,
        });
    }
    if result.is_empty() { Err(fincal_core::invalid("The NPS response had no recognized NAV rows.")) } else { Ok(result) }
}
/// Historical NPS rows are `(date, NAV)`; the all-funds latest feed has a different shape.
fn nps_history(text: &str) -> Result<Vec<(String, i64)>> {
    let value: serde_json::Value =
        serde_json::from_str(text).map_err(|_| fincal_core::invalid("The NPS history response is not valid JSON."))?;
    let rows = value["data"].as_array().ok_or_else(|| fincal_core::invalid("The NPS history has no data."))?;
    let mut result = vec![];
    for row in rows {
        let Some(day) = row["date"].as_str().and_then(provider_day).and_then(|d| dates::day(&d).ok()).map(|d| d.to_string()) else {
            continue;
        };
        let Some(price) = text_of(&row["nav"]).and_then(|v| decimal(&v, 10_000)).filter(|p| *p > 0) else { continue };
        result.push((day, price));
    }
    if result.is_empty() { Err(fincal_core::invalid("The NPS history had no valid dates and NAVs.")) } else { Ok(result) }
}
fn parse(source: &str, bytes: &[u8], day: &str) -> Result<Vec<Listing>> {
    let mut unpacked;
    let bytes = if source == "bse" && bytes.starts_with(b"PK") {
        let mut archive = zip::ZipArchive::new(std::io::Cursor::new(bytes)).map_err(|_| fincal_core::invalid("The BSE ZIP is damaged."))?;
        if archive.len() != 1 {
            return Err(fincal_core::invalid("The BSE ZIP must contain one CSV."));
        }
        let file = archive.by_index(0).map_err(|_| fincal_core::invalid("The BSE ZIP is empty."))?;
        if file.size() > 32 * 1024 * 1024 {
            return Err(fincal_core::invalid("The BSE CSV is unexpectedly large."));
        }
        unpacked = Vec::new();
        file.take(32 * 1024 * 1024 + 1).read_to_end(&mut unpacked).map_err(|_| fincal_core::invalid("The BSE CSV cannot be read."))?;
        unpacked.as_slice()
    } else {
        bytes
    };
    let text = std::str::from_utf8(bytes).map_err(|_| fincal_core::invalid("The price file is not UTF-8 text."))?;
    if text.trim_start().starts_with('<') {
        return Err(fincal_core::invalid("The provider returned a web page instead of a price file."));
    }
    match source {
        "amfi" => amfi(text, day),
        "bse" => bse(text),
        "nse" => nse_csv(text),
        "nps" => nps(text),
        _ => Err(fincal_core::invalid("Unknown price source.")),
    }
}

async fn search(cx: Cx, r: SearchInstruments) -> Result<Vec<InstrumentRow>> {
    cx.db()
        .tx(move |tx| {
            let text = r.text.to_lowercase();
            let mut listings: Vec<_> = tx
                .all(ListingRow::query())?
                .into_iter()
                .filter(|l| {
                    (l.name.to_lowercase().contains(&text)
                        || l.code.to_lowercase().contains(&text)
                        || l.isin.as_ref().is_some_and(|i| i.to_lowercase().contains(&text)))
                        && r.kind.as_ref().is_none_or(|kind| l.kind == *kind)
                })
                .collect();
            listings.sort_by(|a, b| (&a.name, &a.source, &a.code).cmp(&(&b.name, &b.source, &b.code)));
            listings.truncate(50);
            Ok(listings
                .into_iter()
                .map(|l| InstrumentRow {
                    id: instrument_id(&l.source, &l.code),
                    source: l.source,
                    code: l.code,
                    isin: l.isin,
                    name: l.name,
                    price: (l.price > 0).then_some(l.price),
                    price_on: Some(l.day),
                    before: None,
                })
                .collect())
        })
        .await
}
fn instrument_id(source: &str, code: &str) -> Id<InstrumentRow> {
    Id::derived("fincal.instrument", &format!("{source}/{code}"))
}
async fn add(cx: Cx, r: AddInstrument) -> Result<InstrumentRow> {
    let id = instrument_id(&r.source, &r.code);
    let listing = cx
        .db()
        .tx(move |tx| {
            tx.all(ListingRow::query())?.into_iter().find(|l| l.source == r.source && l.code == r.code).ok_or_else(fincal_core::not_found)
        })
        .await?;
    let instrument = InstrumentRow {
        id,
        source: listing.source,
        code: listing.code,
        isin: listing.isin,
        name: listing.name,
        price: Some(listing.price),
        price_on: Some(listing.day),
        before: None,
    };
    cx.db()
        .unfiltered("add a discovered instrument")
        .tx(move |tx| {
            if tx.get::<InstrumentRow>(&id)?.is_none() {
                tx.insert(&instrument)?;
            }
            tx.enqueue(FetchHistory { instrument: id, after: None }.once(format!("history/{id}")))?;
            Ok::<(), Error>(())
        })
        .await?;
    cx.db().tx(move |tx| tx.get::<InstrumentRow>(&id)?.ok_or_else(fincal_core::not_found)).await
}
async fn prices(cx: Cx, r: GetPrices) -> Result<Vec<DayPrice>> {
    dates::day(&r.first_day)?;
    dates::day(&r.last_day)?;
    if r.first_day > r.last_day {
        return Err(fincal_core::invalid("The price range is reversed."));
    }
    cx.db()
        .tx(move |tx| {
            if tx.get::<InstrumentRow>(&r.id)?.is_none() {
                return Err(fincal_core::not_found());
            }
            let mut rows: Vec<_> = tx
                .all(PriceRow::query().filter(PriceRow::INSTRUMENT_ID.eq(r.id)))?
                .into_iter()
                .filter(|p| p.day >= r.first_day && p.day <= r.last_day)
                .map(|p| DayPrice { day: p.day, price: p.price })
                .collect();
            rows.sort_by(|a, b| a.day.cmp(&b.day));
            Ok(rows)
        })
        .await
}

async fn schedule(cx: Cx) -> Result<()> {
    // The provider's trading-day close is fetched in the evening/night window. Historical retry and
    // explicit FetchPrices jobs remain available for missed days.
    let now = chrono::DateTime::from_timestamp_millis(cx.now()).unwrap_or_else(chrono::Utc::now).with_timezone(&chrono_tz::Asia::Kolkata);
    let hour = now.hour();
    if !(hour >= 18 || hour < 9) {
        return Ok(());
    }
    let day = now.date_naive().to_string();
    for source in ["nse", "bse", "amfi", "nps"] {
        cx.enqueue(FetchPrices { source: source.into(), day: day.clone() }.once(format!("{source}/{day}"))).await?;
    }
    Ok(())
}
async fn fetch_prices(cx: Cx, job: FetchPrices) -> Result<()> {
    dates::day(&job.day)?;
    let url = match job.source.as_str() {
        "amfi" => "https://www.amfiindia.com/spages/NAVAll.txt".into(),
        "bse" => format!("https://www.bseindia.com/download/BhavCopy/Equity/EQ{}_CSV.ZIP", &job.day[2..].replace('-', "")),
        "nse" => format!("https://nsearchives.nseindia.com/products/content/sec_bhavdata_full_{}.csv", job.day.replace('-', "")),
        "nps" => "https://npsnav.in/api/latest".into(),
        _ => return Err(fincal_core::invalid("Unknown price source.")),
    };
    let response = cx
        .http()
        .get(&url)?
        .header("user-agent", "Mozilla/5.0")
        .send()
        .await
        .map_err(|_| fincal_core::error("fincal.no_price", "The price provider could not be reached."))?;
    if !response.status().is_success() {
        return record_failure(cx, job, "http_status").await;
    }
    let bytes =
        response.bytes().await.map_err(|_| fincal_core::error("fincal.no_price", "The price provider response could not be read."))?;
    let listings = parse(&job.source, &bytes, &job.day)?;
    // AMFI and exchange daily feeds are replaced only when complete enough. An AMFI response has
    // thousands of funds; a half-file must never replace valid prices. NPS has fewer than 200 schemes.
    if listings.len() < if job.source == "nps" { 10 } else { 100 } {
        return record_failure(cx, job, "too_few_rows").await;
    }
    store_listings(cx, job.day, listings).await
}
async fn record_failure(cx: Cx, job: FetchPrices, code: &str) -> Result<()> {
    let code = code.to_string();
    cx.db()
        .unfiltered("record price source failure")
        .tx(move |tx| {
            let key = (job.source.clone(), job.day.clone());
            let row = PriceFailureRow {
                source: job.source,
                day: job.day,
                attempts: tx.get::<PriceFailureRow>(&key)?.map(|r| r.attempts.saturating_add(1)).unwrap_or(1),
                last_error: code.into(),
            };
            if tx.get::<PriceFailureRow>(&key)?.is_some() {
                tx.edit(&key, |old: &mut PriceFailureRow| *old = row.clone())?;
            } else {
                tx.insert(&row)?;
            }
            Ok::<(), Error>(())
        })
        .await
}
async fn store_listings(cx: Cx, day: String, listings: Vec<Listing>) -> Result<()> {
    cx.db()
        .unfiltered("validated provider prices")
        .tx(move |tx| {
            for listing in listings {
                let observed = listing.day.unwrap_or_else(|| day.clone());
                let id = Id::derived("fincal.listing", &format!("{}/{}", listing.source, listing.code));
                let previous = tx.get::<ListingRow>(&id)?;
                if previous.as_ref().is_some_and(|p| p.day > observed) {
                    continue;
                }
                let row = ListingRow {
                    id,
                    source: listing.source.clone(),
                    code: listing.code.clone(),
                    isin: listing.isin,
                    name: listing.name,
                    kind: listing.kind,
                    price: listing.price,
                    day: observed.clone(),
                };
                if previous.is_some() {
                    tx.edit(&id, |old: &mut ListingRow| *old = row)?;
                } else {
                    tx.insert(&row)?;
                }
                store_price(tx, instrument_id(&listing.source, &listing.code), observed, listing.price, true)?;
            }
            Ok(())
        })
        .await
}

fn latest(instrument: &InstrumentRow, day: &str) -> bool {
    instrument.price_on.as_deref().is_none_or(|old| old <= day)
}

/// Store a dated observation without letting an older backfill replace a newer close.
fn store_price(tx: &Tx<'_, Fincal>, id: Id<InstrumentRow>, day: String, price: i64, sip: bool) -> Result<()> {
    let Some(instrument) = tx.get::<InstrumentRow>(&id)? else { return Ok(()) };
    let key = (id, day.clone());
    if tx.get::<PriceRow>(&key)?.is_some() {
        tx.edit(&key, |p: &mut PriceRow| p.price = price)?;
    } else {
        tx.insert(&PriceRow { instrument_id: id, day: day.clone(), price })?;
    }
    if latest(&instrument, &day) {
        tx.edit(&id, |i: &mut InstrumentRow| {
            if i.price_on.as_deref() != Some(&day) {
                i.before = i.price;
            }
            i.price = Some(price);
            i.price_on = Some(day.clone());
        })?;
    }
    if !sip {
        return Ok(());
    }
    // A repeating SIP creates units once the NAV for its due day is available. The derived trade id
    // makes provider retries and multiple server runs idempotent.
    for repeat in tx.all(RepeatRow::query().filter(RepeatRow::HOLDING_ID.is_not_null()))? {
        let Some(holding_id) = repeat.holding_id else { continue };
        let Some(holding) = tx.get::<HoldingRow>(&holding_id)? else { continue };
        if holding.instrument_id != Some(id)
            || repeat.starts_on > day
            || repeat.ends_on.as_ref().is_some_and(|end| *end < day)
            || tx.get::<TransactionRow>(&fincal_core::repeat_transaction_id(repeat.id, &day))?.is_none()
        {
            continue;
        }
        let trade_id = Id::derived("fincal.sip_trade", &format!("{}/{day}", repeat.id));
        if price <= 0 || tx.get::<TradeRow>(&(holding_id, trade_id))?.is_some() {
            continue;
        }
        let quantity = ((repeat.amount as i128 * 10_000_000_000i128 + price as i128 / 2) / price as i128).min(i64::MAX as i128) as i64;
        tx.insert(&TradeRow {
            holding_id,
            id: trade_id,
            day: day.clone(),
            kind: "buy".into(),
            quantity,
            price,
            amount: repeat.amount,
            fees: 0,
            note: repeat.name.clone(),
        })?;
    }
    Ok(())
}

/// One archive request, with strict response and provider-date validation.
async fn archive(cx: &Cx, source: &str, code: &str, day: chrono::NaiveDate) -> Result<Vec<(String, i64)>> {
    let day_text = day.to_string();
    let url = match source {
        "nse" => format!("https://nsearchives.nseindia.com/products/content/sec_bhavdata_full_{}.csv", day.format("%d%m%Y")),
        "bse" => format!("https://www.bseindia.com/download/BhavCopy/Equity/EQ{}_CSV.ZIP", day.format("%d%m%y")),
        _ => return Err(fincal_core::invalid("This source has no single-day archive.")),
    };
    let response = cx
        .http()
        .get(&url)?
        .header("user-agent", "Mozilla/5.0")
        .send()
        .await
        .map_err(|_| fincal_core::error("fincal.no_price", "The historical price provider could not be reached."))?;
    if !response.status().is_success() {
        return Err(fincal_core::error("fincal.no_price", "No price file is published for this day."));
    }
    let bytes =
        response.bytes().await.map_err(|_| fincal_core::error("fincal.no_price", "The historical price file could not be read."))?;
    let listings = parse(source, &bytes, &day_text)?;
    Ok(listings.into_iter().filter(|l| l.code == code).map(|l| (l.day.unwrap_or_else(|| day_text.clone()), l.price)).collect())
}

/// Weekly before the last 90 days, daily within them. `after` is the next exclusive lower bound;
/// a continuation job retains it, so a long backfill never has to run in one request/job.
async fn fetch_history(cx: Cx, job: FetchHistory) -> Result<()> {
    let first = dates::day(job.after.as_deref().unwrap_or("2020-01-01"))?;
    let instrument = cx.db().tx(move |tx| tx.get::<InstrumentRow>(&job.instrument)?.ok_or_else(fincal_core::not_found)).await?;
    let today = fincal_core::reports::today();
    if instrument.source == "nps" {
        let response = cx
            .http()
            .get(&format!("https://npsnav.in/api/historical/{}", instrument.code))?
            .header("user-agent", "Mozilla/5.0")
            .send()
            .await
            .map_err(|_| fincal_core::error("fincal.no_price", "The NPS history provider could not be reached."))?;
        if !response.status().is_success() {
            return Err(fincal_core::error("fincal.no_price", "This NPS scheme has no published history."));
        }
        let bytes = response.bytes().await.map_err(|_| fincal_core::error("fincal.no_price", "The NPS history could not be read."))?;
        let prices = nps_history(std::str::from_utf8(&bytes).map_err(|_| fincal_core::invalid("The NPS history is not UTF-8."))?)?;
        let id = instrument.id;
        cx.db()
            .unfiltered("store dated NPS history")
            .tx(move |tx| {
                for (day, price) in prices {
                    store_price(tx, id, day, price, false)?;
                }
                Ok::<(), Error>(())
            })
            .await?;
        return Ok(());
    }
    let end = today.min(dates::add_days(first, 365 * 25).unwrap_or(today));
    let mut from = first;
    while dates::days_between(from, end) > 90 {
        from = dates::add_days(from, 7).ok_or_else(|| fincal_core::invalid("The history range is too long."))?;
    }
    let mut days = Vec::new();
    for source in ["amfi", "nse", "bse"] {
        if instrument.source != source {
            continue;
        }
        if source == "amfi" {
            let url = format!(
                "https://portal.amfiindia.com/DownloadNAVHistoryReport_Po.aspx?frmdt={}&todt={}",
                from.format("%d-%b-%Y"),
                end.format("%d-%b-%Y")
            );
            let response = cx
                .http()
                .get(&url)?
                .header("user-agent", "Mozilla/5.0")
                .send()
                .await
                .map_err(|_| fincal_core::error("fincal.no_price", "The AMFI history provider could not be reached."))?;
            if !response.status().is_success() {
                return Err(fincal_core::error("fincal.no_price", "The AMFI history is not available."));
            }
            let bytes = response.bytes().await.map_err(|_| fincal_core::error("fincal.no_price", "The AMFI history could not be read."))?;
            for listing in
                amfi(std::str::from_utf8(&bytes).map_err(|_| fincal_core::invalid("The AMFI history is not UTF-8."))?, &end.to_string())?
            {
                if listing.code == instrument.code {
                    days.push((listing.day.ok_or_else(|| fincal_core::invalid("An AMFI row has no date."))?, listing.price));
                }
            }
        } else {
            let mut day = from;
            while day <= end {
                let weekly = dates::days_between(day, today) > 90;
                if !weekly && day.weekday().number_from_monday() > 5 {
                    day = dates::add_days(day, 1).ok_or_else(|| fincal_core::invalid("The history range is too long."))?;
                    continue;
                }
                days.extend(archive(&cx, source, &instrument.code, day).await?);
                day = dates::add_days(day, if weekly { 7 } else { 1 })
                    .ok_or_else(|| fincal_core::invalid("The history range is too long."))?;
            }
        }
    }
    let id = instrument.id;
    let oldest = days.iter().map(|(day, _)| day.clone()).min().unwrap_or_else(|| end.to_string());
    cx.db()
        .unfiltered("store dated price history")
        .tx(move |tx| {
            for (day, price) in days {
                store_price(tx, id, day, price, false)?;
            }
            Ok::<(), Error>(())
        })
        .await?;
    if from > first {
        cx.enqueue(FetchHistory { instrument: id, after: Some(oldest.clone()) }.once(format!("history/{id}/{oldest}")).low_priority())
            .await?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn decimal_has_fixed_price_units() {
        assert_eq!(decimal("31.6106", 10_000), Some(316_106));
        assert_eq!(decimal("1,234.5", 10_000), Some(12_345_000));
    }
    #[test]
    fn html_and_unknown_csv_are_rejected() {
        assert!(parse("nse", b"<html>not prices</html>", "2026-01-01").is_err());
        assert!(bse("x,y\n1,2").is_err());
    }
    #[test]
    fn amfi_sample_is_parsed() {
        let text = "Scheme Code;ISIN Div Payout/ISIN Growth;ISIN Div Reinvestment;Scheme Name;Net Asset Value;Date\n120503;INF000000001;-;Example Fund;31.6106;01-Jan-2026\n";
        let rows = amfi(text, "2026-01-01").unwrap();
        assert_eq!((rows[0].code.as_str(), rows[0].price), ("120503", 316_106));
    }
    #[test]
    fn nps_json_is_parsed_and_bad_rows_are_not_prices() {
        let rows = nps(r#"{"data":[{"schemeCode":"SM001003","schemeName":"Example NPS","nav":"75.1234"},{"schemeCode":"bad"}]}"#).unwrap();
        assert_eq!((rows[0].code.as_str(), rows[0].price), ("SM001003", 751_234));
        assert!(nps("{}").is_err());
    }
    #[test]
    fn live_nps_shapes_and_history_are_parsed() {
        let rows =
            nps(r#"{"data":[{"schemeCode":"SM001003","schemeName":"Example NPS","nav":75.1234,"Last Updated":"29-Dec-2026"}]}"#).unwrap();
        assert_eq!((rows[0].price, rows[0].day.as_deref()), (751_234, Some("2026-12-29")));
        let history = nps_history(r#"{"data":[{"date":"2020-01-01","nav":"25.0000"},{"date":"2026-12-29","nav":75.1234}]}"#).unwrap();
        assert_eq!(history, [("2020-01-01".into(), 250_000), ("2026-12-29".into(), 751_234)]);
    }
    #[test]
    fn older_history_never_replaces_the_latest_price() {
        let instrument = InstrumentRow {
            id: instrument_id("nps", "SM001003"),
            source: "nps".into(),
            code: "SM001003".into(),
            isin: None,
            name: "Example NPS".into(),
            price: Some(250_000),
            price_on: Some("2026-12-29".into()),
            before: Some(200_000),
        };
        assert!(!latest(&instrument, "2020-01-01"));
        assert!(latest(&instrument, "2026-12-29"), "a provider retry may refresh the same day");
        assert!(latest(&instrument, "2026-12-30"));
    }
}

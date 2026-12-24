//! Calendars that are published under a link (ICS).
use super::{ProviderError, Result, from_reqwest, from_twodb, retry_after};
use bytes::{Bytes, BytesMut};
use std::time::Duration;
use twodb_http::{Http, reqwest::{Response, Url, header::{ACCEPT, CONTENT_TYPE, ETAG, HeaderName, IF_MODIFIED_SINCE, IF_NONE_MATCH, LAST_MODIFIED, LOCATION, RETRY_AFTER}}};

const LARGEST: usize = 20 << 20;
const REDIRECTS: usize = 5;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Fetched {
    NotModified,
    /// Give `etag` the next time.
    Calendar { bytes: Bytes, etag: Option<String> },
}

/// `webcal://` is read as `https://`. Errors never have the link in them, as it often contains a secret.
pub async fn fetch(http: &Http, url: &str, etag: Option<&str>) -> Result<Fetched> {
    let refuse = |why: &str| Err(ProviderError::Refused { why: why.into() });
    let url = url.trim();
    let url = match url.split_once("://") {
        Some((s, rest)) if ["webcal", "webcals"].iter().any(|w| s.eq_ignore_ascii_case(w)) => format!("https://{rest}"),
        _ => url.into(),
    };
    let mut url = http.check(&url).map_err(from_twodb)?;
    let work = async {
        for _ in 0..=REDIRECTS {
            // The check is done again for each address.
            let mut r = http.get(url.as_str()).map_err(from_twodb)?.header(ACCEPT, "text/calendar, */*;q=0.5");
            if let Some(e) = etag {
                // Without an etag, some servers tell the time of the last change.
                r = r.header(if is_etag(e) { IF_NONE_MATCH } else { IF_MODIFIED_SINCE }, e);
            }
            let r = r.send().await.map_err(from_reqwest)?;
            let status = r.status().as_u16();
            match status {
                200 => return read(r).await,
                304 if etag.is_some() => return Ok(Fetched::NotModified),
                301 | 302 | 303 | 307 | 308 => {
                    let Some(next) = header(&r, LOCATION).and_then(|l| join(&url, &l)) else {
                        return refuse("The link leads to another address, but does not say which.");
                    };
                    url = next;
                }
                401 | 403 => return refuse("The link needs a sign-in. Use the secret or public address of the calendar."),
                404 | 410 => return refuse("There is no calendar at this link any more."),
                429 | 503 => return Err(ProviderError::Later { seconds: header(&r, RETRY_AFTER).and_then(|s| retry_after(&s)).unwrap_or(3600) }),
                500.. => return Err(ProviderError::Connection { why: format!("the server of the calendar has a problem ({status})") }),
                _ => return refuse(&format!("The link does not give a calendar ({status}).")),
            }
        }
        refuse("The link leads from one address to the next without an end.")
    };
    tokio::time::timeout(Duration::from_secs(90), work).await.unwrap_or_else(|_| Err(ProviderError::Connection { why: "it took too long".into() }))
}

fn join(url: &Url, next: &str) -> Option<Url> {
    let next = url.join(next).ok()?;
    if next.scheme() == "webcal" { Url::parse(&next.as_str().replacen("webcal", "https", 1)).ok() } else { Some(next) }
}
/// Not a date, such as "Wed, 03 Jan".
fn is_etag(text: &str) -> bool {
    text.starts_with('"') || text.starts_with("W/")
}
fn header(r: &Response, name: HeaderName) -> Option<String> {
    Some(r.headers().get(name)?.to_str().ok()?.trim().to_string()).filter(|v| !v.is_empty())
}

async fn read(mut r: Response) -> Result<Fetched> {
    let large = || ProviderError::Refused { why: "This calendar is larger than 20 MB.".into() };
    if r.content_length().is_some_and(|l| l > LARGEST as u64) {
        return Err(large());
    }
    let etag = header(&r, ETAG).filter(|e| is_etag(e)).or_else(|| header(&r, LAST_MODIFIED));
    let page = header(&r, CONTENT_TYPE).is_some_and(|t| t.to_lowercase().starts_with("text/html"));
    let mut all = BytesMut::new();
    while let Some(part) = r.chunk().await.map_err(from_reqwest)? {
        if all.len() + part.len() > LARGEST {
            return Err(large());
        }
        all.extend_from_slice(&part);
    }
    // Some send a calendar as if it was a page, and others a page as if it was a calendar.
    if all.trim_ascii_start().starts_with(b"<") || (page && !all.windows(15).any(|w| w.eq_ignore_ascii_case(b"BEGIN:VCALENDAR"))) {
        return Err(ProviderError::Refused { why: "This is the link of a web page, not of a calendar.".into() });
    }
    Ok(Fetched::Calendar { bytes: all.freeze(), etag })
}

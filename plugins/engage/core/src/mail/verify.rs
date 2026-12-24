//! What headers say about the sender, and how to get off a mailing list.
use super::{html::link, line};
use ammonia::Url;
use serde::{Deserialize, Serialize};
use std::{fmt, str::FromStr};

/// Whether SPF, DKIM and DMARC say that the sender is real.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub enum Verified {
    Pass,
    Fail,
    #[default]
    Unknown,
}
impl Verified {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Pass => "pass",
            Self::Fail => "fail",
            Self::Unknown => "unknown",
        }
    }
}

/// `results` is the value of the topmost `Authentication-Results`. All below may be from the sender.
pub(super) fn verdict(results: &str, server: &str, sender: &str) -> Verified {
    let parts = split(super::short(results, 20_000));
    let mut parts = parts.iter();
    let name = parts.next().and_then(|p| p.first()).map(|n| n.trim_end_matches('.').to_ascii_lowercase()).unwrap_or_default();
    let server = server.trim().trim_matches('.').to_ascii_lowercase();
    if server.is_empty() || !(name == server || name.ends_with(&format!(".{server}"))) {
        return Verified::Unknown;
    }
    let domain = domain_of(sender);
    // The domain itself, or one above it. The other way round, `evil.example.org` could be `example.org`.
    let fits = |checked: &str| !domain.is_empty() && !checked.is_empty() && (domain == checked || (checked.contains('.') && domain.ends_with(&format!(".{checked}"))));
    let (mut dmarc, mut proven, mut signed, mut refused) = (None, false, false, false);
    for words in parts {
        let mut words = words.iter().filter_map(|w| w.split_once('='));
        let Some((method, result)) = words.next() else { continue };
        let method = method.split('/').next().unwrap_or_default().to_ascii_lowercase();
        let result = result.to_ascii_lowercase();
        let about: Vec<_> = words.map(|(k, v)| (k.to_ascii_lowercase(), domain_of(v))).collect();
        let get = |k: &str| about.iter().find(|(n, _)| n == k).map(|(_, v)| v.as_str());
        match method.as_str() {
            "dmarc" => {
                let ok = result == "pass" && get("header.from").is_none_or(|d| d == domain);
                let bad = result == "fail" || (result == "pass" && !ok);
                if ok || bad {
                    dmarc = Some(ok && dmarc != Some(false));
                }
            }
            "dkim" if result == "pass" => {
                signed = true;
                proven |= get("header.d").or(get("header.i")).is_some_and(fits);
            }
            "spf" if result == "pass" => proven |= get("smtp.mailfrom").is_some_and(fits),
            "spf" => refused |= matches!(result.as_str(), "fail" | "hardfail"),
            _ => {}
        }
    }
    match dmarc {
        Some(true) => Verified::Pass,
        Some(false) => Verified::Fail,
        None if proven => Verified::Pass,
        None if refused && !signed => Verified::Fail,
        None => Verified::Unknown,
    }
}
fn domain_of(address: &str) -> String {
    address.rsplit('@').next().unwrap_or_default().trim_matches(['"', '<', '>', '.', ' ']).to_ascii_lowercase()
}
/// Parts between `;`, each as its words. Comments are left out, and what is in quotes separates nothing.
fn split(s: &str) -> Vec<Vec<String>> {
    let mut parts = vec![vec![]];
    let mut word = String::new();
    let (mut quoted, mut comment, mut escaped) = (false, 0u32, false);
    let end = |word: &mut String, parts: &mut Vec<Vec<String>>| {
        if !word.is_empty() && let Some(last) = parts.last_mut() {
            last.push(std::mem::take(word));
        }
    };
    for c in s.chars() {
        if std::mem::take(&mut escaped) {
            if comment == 0 {
                word.push(c);
            }
            continue;
        }
        match c {
            '\\' if quoted || comment > 0 => escaped = true,
            '"' if comment == 0 => quoted = !quoted,
            _ if quoted => word.push(c),
            '(' => comment += 1,
            ')' if comment > 0 => comment -= 1,
            _ if comment > 0 => {}
            ';' => {
                end(&mut word, &mut parts);
                parts.push(vec![]);
            }
            c if c.is_whitespace() => end(&mut word, &mut parts),
            c => word.push(c),
        }
    }
    // Broken off inside quotes: the rest means nothing.
    if !quoted {
        end(&mut word, &mut parts);
    }
    parts
}

/// How to leave a mailing list, the best way the mail offers. As text it fits into one column.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Unsubscribe {
    /// A `POST` with the body `List-Unsubscribe=One-Click`. Nobody has to look at a page.
    Request { url: String },
    /// See [`unsubscribe_mail`](super::unsubscribe_mail).
    Mail(Mailto),
    /// Only a page, which the user has to open.
    Page { url: String },
}
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Mailto {
    pub address: String,
    pub subject: String,
    pub body: String,
}
impl Mailto {
    /// Only one address, and nothing but subject and text, whatever the link says.
    pub fn parse(url: &str) -> Option<Mailto> {
        let url = Url::parse(url.trim()).ok().filter(|u| u.scheme() == "mailto")?;
        // Reads `%20` and the like, but not `+` as a space.
        let decoded = |s: &str| Url::parse(&format!("x:?a={}", s.replace('+', "%2B").replace('&', "%26"))).ok()?.query_pairs().next().map(|(_, v)| v.into_owned());
        let address = decoded(url.path().split(',').next()?)?;
        let mut out = Mailto { address: super::write::address(&address).ok()?, ..Mailto::default() };
        for (k, v) in url.query().unwrap_or_default().split('&').take(20).filter_map(|p| p.split_once('=')) {
            let v = decoded(v).unwrap_or_default();
            match k.to_ascii_lowercase().as_str() {
                "subject" => out.subject = line(&v, 500),
                "body" => out.body = super::short(&v, 2000).to_string(),
                _ => {}
            }
        }
        Some(out)
    }
}
impl fmt::Display for Unsubscribe {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        match self {
            Self::Request { url } => write!(f, "post:{url}"),
            Self::Page { url } => f.write_str(url),
            Self::Mail(m) => {
                let Ok(mut url) = Url::parse("mailto:") else { return Err(fmt::Error) };
                url.set_path(&m.address.replace('%', "%25").replace('?', "%3F"));
                // Not `query_pairs_mut`: that writes a space as `+`.
                let plain = |s: &str| s.bytes().map(|b| if b.is_ascii_alphanumeric() { char::from(b).to_string() } else { format!("%{b:02X}") }).collect::<String>();
                let query: Vec<_> = [("subject", &m.subject), ("body", &m.body)].iter().filter(|(_, v)| !v.is_empty()).map(|(k, v)| format!("{k}={}", plain(v))).collect();
                if !query.is_empty() {
                    url.set_query(Some(&query.join("&")));
                }
                f.write_str(url.as_str())
            }
        }
    }
}
impl FromStr for Unsubscribe {
    type Err = ();
    fn from_str(s: &str) -> Result<Self, ()> {
        let web = |url: &str| link(url).filter(|u| u.starts_with("http")).ok_or(());
        match s.strip_prefix("post:") {
            Some(url) => Ok(Self::Request { url: web(url)? }),
            None if s.starts_with("mailto:") => Mailto::parse(s).map(Self::Mail).ok_or(()),
            None => Ok(Self::Page { url: web(s)? }),
        }
    }
}

pub(super) fn unsubscribe(list: &str, post: &str) -> Option<Unsubscribe> {
    let list = super::short(list, 20_000);
    let mut urls = vec![];
    for part in list.split('<').skip(1).take(10) {
        if let Some((url, _)) = part.split_once('>') {
            // Long ones are broken into several lines.
            urls.push(url.split_whitespace().collect::<String>());
        }
    }
    let web = urls.iter().filter_map(|u| link(u)).find(|u| u.starts_with("http"));
    let one_click = post.split_whitespace().collect::<String>().eq_ignore_ascii_case("List-Unsubscribe=One-Click");
    if one_click && let Some(url) = web.clone().filter(|u| u.starts_with("https:")) {
        return Some(Unsubscribe::Request { url });
    }
    urls.iter().find_map(|u| Mailto::parse(u)).map(Unsubscribe::Mail).or(web.map(|url| Unsubscribe::Page { url }))
}

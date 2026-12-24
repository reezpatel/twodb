//! `fetch`.
use crate::{Inner, text};
use agent_core::{Error, Output, Result, ToolCx};
use encoding_rs::Encoding;
use htmd::{HtmlToMarkdown, element_handler::Handlers, options::{NestingDepthLimit, Options}};
use reqwest::{Client, Response, Url, header, redirect::Policy};
use serde::Deserialize;
use serde_json::Value;
use std::{collections::HashMap, io::Write, sync::Arc, time::Duration};
use twodb_http::{Http, Problem};

const PATIENCE: Duration = Duration::from_secs(30);
const MOST: usize = 5_000_000;
const REDIRECTS: usize = 5;

/// Redirects are followed here, so each address is checked.
pub enum Web {
    /// Refuses the private network.
    Public(Http),
    All(Client),
}
impl Web {
    pub fn new(private: bool) -> Result<Self> {
        let failed = |e: String| Error::new("tools.web", e);
        if !private {
            return Ok(Web::Public(Http::new(&[]).map_err(|e| failed(e.to_string()))?));
        }
        let client = Client::builder().redirect(Policy::none()).connect_timeout(Duration::from_secs(10)).build();
        Ok(Web::All(client.map_err(|e| failed(e.to_string()))?))
    }
    async fn get(&self, url: &Url) -> Result<Response, String> {
        let request = match self {
            Web::Public(http) => http.get(url.as_str()).map_err(|e| if e.code == "address.private" { refused(url) } else { e.message.to_string() })?,
            Web::All(client) => client.get(url.clone()),
        };
        let request = request.header(header::USER_AGENT, "Mozilla/5.0 (compatible; agent-tools)").header(header::ACCEPT, "text/html, text/*;q=0.9, */*;q=0.8");
        request.send().await.map_err(|e| failed(url, &e))
    }
}
fn refused(url: &Url) -> String {
    format!("{url} is in the private network. This is not allowed here.")
}
/// With the reason, which is in the innermost error.
fn failed(url: &Url, e: &reqwest::Error) -> String {
    let mut inner: &dyn std::error::Error = e;
    while let Some(next) = inner.source() {
        inner = next;
        if inner.downcast_ref::<Problem>().is_some_and(|p| p.code == "address.private") {
            return refused(url);
        }
    }
    format!("{url} could not be read: {inner}.")
}

#[derive(Deserialize)]
struct Input {
    url: String,
}

pub async fn fetch(t: Arc<Inner>, cx: ToolCx, input: Value) -> Result<Output, String> {
    let i: Input = text::input(input)?;
    let page = async {
        let page = load(&t.web, &i.url).await?;
        tokio::task::spawn_blocking(move || page.show()).await.map_err(|_| "This page could not be turned into text.".to_owned())?
    };
    let (mut out, whole) = tokio::select! {
        _ = cx.cancel.cancelled() => return Err("Cancelled.".into()),
        r = tokio::time::timeout(PATIENCE, page) => r.map_err(|_| format!("{} did not answer within {} seconds.", i.url, PATIENCE.as_secs()))??,
    };
    if let Some(whole) = whole {
        let saved = tokio::task::spawn_blocking(move || {
            let (mut f, path) = t.new_output(&cx.session, &cx.call)?;
            f.write_all(whole.as_bytes()).map(|_| path)
        });
        let note = match saved.await {
            Ok(Ok(p)) => format!("All of it is in {}. Use `read` or `grep` for the rest.", p.display()),
            _ => "The rest could not be saved.".into(),
        };
        out.text.push_str(&format!("\n\n[This is only the start. {note}]"));
    }
    Ok(out)
}

struct Page {
    url: Url,
    status: reqwest::StatusCode,
    kind: String,
    charset: Option<String>,
    data: Vec<u8>,
    cut: bool,
}

async fn load(web: &Web, url: &str) -> Result<Page, String> {
    let wrong = || format!("{url} is not a web address. It must start with https:// or http://.");
    let mut at = Url::parse(url.trim()).map_err(|_| wrong())?;
    for _ in 0..=REDIRECTS {
        if !["http", "https"].contains(&at.scheme()) {
            return Err(if at.as_str() == url { wrong() } else { format!("{url} leads to {at}, which is not a web address.") });
        }
        let mut r = web.get(&at).await?;
        let to = r.headers().get(header::LOCATION).filter(|_| [301, 302, 303, 307, 308].contains(&r.status().as_u16()));
        if let Some(to) = to {
            let to = String::from_utf8_lossy(to.as_bytes()).into_owned();
            at = at.join(&to).map_err(|_| format!("{at} leads to {to}, which is not a web address."))?;
            continue;
        }
        let kind = r.headers().get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or_default().to_ascii_lowercase();
        let charset = kind.split(';').find_map(|p| Some(p.trim().strip_prefix("charset=")?.trim_matches('"').to_owned()));
        let mut page = Page { url: at, status: r.status(), kind: kind.split(';').next().unwrap_or_default().trim().into(), charset, data: vec![], cut: false };
        while let Some(b) = r.chunk().await.map_err(|e| failed(&page.url, &e))? {
            let n = b.len().min(MOST - page.data.len());
            page.data.extend_from_slice(&b[..n]);
            if n < b.len() {
                page.cut = true;
                break;
            }
        }
        return Ok(page);
    }
    Err(format!("{url} was redirected more than {REDIRECTS} times."))
}

impl Page {
    /// The second is the whole text, if it is too long.
    fn show(self) -> Result<(Output, Option<String>), String> {
        let (url, size) = (&self.url, self.data.len());
        if !self.status.is_success() {
            let text = if text::not_text(&self.data).is_none() { self.text() } else { String::new() };
            return Err(format!("{url} answered with {}.\n\n{}", self.status, text::start(text.trim(), 2000)).trim_end().into());
        }
        if let Some(kind) = text::image_kind(&self.data) {
            if self.cut {
                return Err(format!("{url} is a picture ({kind}) with more than {} MB.", MOST / 1_000_000));
            }
            return Ok((Output { images: vec![text::image(kind, &self.data)], ..Output::text(format!("{url}: {kind}, {size} bytes")) }, None));
        }
        // With a character set of two bytes, text has zeros too.
        if let Some(kind) = text::not_text(&self.data).filter(|_| self.encoding().is_none_or(|e| e.output_encoding() == e)) {
            return Err(format!("{url} is not text, but {kind} ({}), {size} bytes. It was not saved.", if self.kind.is_empty() { "no type given" } else { &self.kind }));
        }
        let text = self.text();
        let mut all = format!("{url}\n");
        if self.cut {
            all.push_str(&format!("[Only the first {} MB were read.]\n", MOST / 1_000_000));
        }
        all.push('\n');
        all.push_str(text.trim());
        if text.trim().is_empty() {
            all.push_str("[The page has no text. Perhaps it is made by a script in the browser.]");
        }
        let short = text::start(&all, text::LIMIT - 600);
        if short.len() == all.len() { Ok((Output::text(all), None)) } else { Ok((Output::text(short), Some(all))) }
    }
    fn is_html(&self) -> bool {
        let start = String::from_utf8_lossy(&self.data[..self.data.len().min(512)]).trim_start().to_ascii_lowercase();
        self.kind.contains("html") || (self.kind.is_empty() && (start.starts_with("<!doctype html") || start.starts_with("<html")))
    }
    fn encoding(&self) -> Option<&'static Encoding> {
        if let Some((e, _)) = Encoding::for_bom(&self.data) {
            return Some(e);
        }
        if let Some(c) = &self.charset {
            return Encoding::for_label(c.as_bytes());
        }
        let start = String::from_utf8_lossy(&self.data[..self.data.len().min(2048)]).to_ascii_lowercase();
        let name = start.split_once("charset=").filter(|_| self.is_html())?.1.trim_start_matches(['"', '\'']);
        Encoding::for_label(name.split(|c: char| !c.is_ascii_alphanumeric() && !"-_:".contains(c)).next()?.as_bytes())
    }
    fn text(&self) -> String {
        let text = self.encoding().unwrap_or(encoding_rs::UTF_8).decode(&self.data).0.into_owned();
        if self.is_html() { markdown(&text) } else { text }
    }
}

fn markdown(html: &str) -> String {
    let html = without(&without(html, "script"), "svg");
    if !is_cheap(&html) {
        return bare(&html);
    }
    let made = HtmlToMarkdown::builder()
        // Without a limit, elements deep in each other would end the whole program. Padded cells can need endless room.
        .options(Options { nesting_depth_limit: NestingDepthLimit::Omit(150), pad_table_cells: false, ..Options::default() })
        .skip_tags(vec!["script", "style", "noscript", "template", "svg", "iframe"])
        // Pictures inside of the page are only noise as text.
        .add_handler(vec!["img"], |h: &dyn Handlers, e: &htmd::Element| {
            let inside = e.node.attr("src").is_some_and(|s| s.trim_start().starts_with("data:"));
            if inside { None } else { h.fallback(e) }
        })
        .build()
        .convert(&html);
    made.unwrap_or_else(|_| bare(&html))
}

/// Leaves out all elements of this kind that have an end.
fn without(html: &str, name: &str) -> String {
    let small = html.to_ascii_lowercase();
    let (start, end) = (format!("<{name}"), format!("</{name}"));
    let (mut out, mut at) = (String::with_capacity(html.len()), 0);
    while let Some(i) = small[at..].find(&start).map(|i| at + i) {
        let after = i + start.len();
        if small.as_bytes().get(after).is_some_and(|b| b.is_ascii_alphanumeric() || *b == b'-') {
            out.push_str(&html[at..after]);
            at = after;
            continue;
        }
        let Some(stop) = small[after..].find(&end).and_then(|e| Some(after + e + small[after + e..].find('>')? + 1)) else { break };
        out.push_str(&html[at..i]);
        at = stop;
    }
    out + &html[at..]
}

struct Tag<'a> {
    name: &'a str,
    closes: bool,
    /// What is not in quotes.
    size: usize,
    start: usize,
    end: usize,
}
/// The next one from there on.
fn next_tag(html: &str, from: usize) -> Option<Tag<'_>> {
    let b = html.as_bytes();
    let mut start = from;
    loop {
        start += b[start..].iter().position(|c| *c == b'<')?;
        let closes = b.get(start + 1) == Some(&b'/');
        let first = start + 1 + closes as usize;
        if !b.get(first).is_some_and(u8::is_ascii_alphabetic) {
            start += 1;
            continue;
        }
        let name = first + b[first..].iter().position(|c| c.is_ascii_whitespace() || [b'>', b'/'].contains(c)).unwrap_or(b.len() - first);
        let (mut at, mut quote, mut size) = (name, None, 0);
        while let Some(c) = b.get(at) {
            match quote {
                Some(q) if q == *c => quote = None,
                Some(_) => {}
                None if *c == b'>' => break,
                None => {
                    size += 1;
                    // Elsewhere it is an ordinary letter.
                    if [b'"', b'\''].contains(c) && b[..at].trim_ascii_end().ends_with(b"=") {
                        quote = Some(*c);
                    }
                }
            }
            at += 1;
        }
        return Some(Tag { name: &html[first..name], closes, size, start, end: (at + 1).min(b.len()) });
    }
}

/// Whether a page can be read as HTML in a short time. The work grows with the square of what is open at the same time, and of the
/// attributes of one element, so a small page could keep us busy for hours.
fn is_cheap(html: &str) -> bool {
    /// They have no end, or end by themselves.
    const SHORT: &[&str] = &["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr", "p", "li", "dt", "dd",
        "tr", "td", "th", "tbody", "thead", "tfoot", "option", "html", "head", "body"];
    /// They are made again in each paragraph until they end.
    const STYLES: &[&str] = &["a", "b", "big", "code", "em", "font", "i", "nobr", "s", "small", "strike", "strong", "tt", "u"];
    let (mut open, mut all, mut styles, mut work, mut copies, mut attributes, mut at) = (HashMap::<String, usize>::new(), 0, 0, 0, 0, 0, 0);
    while let Some(t) = next_tag(html, at) {
        at = t.end;
        let name = t.name.to_ascii_lowercase();
        let style = STYLES.contains(&&name[..]) as usize;
        if t.closes {
            if let Some(n) = open.get_mut(&name).filter(|n| **n > 0) {
                (*n, all, styles) = (*n - 1, all - 1, styles - style);
            }
        } else if !SHORT.contains(&&name[..]) {
            *open.entry(name).or_default() += 1;
            (all, styles) = (all + 1, styles + style);
        }
        (work, copies) = (work + all, copies + styles);
        if t.size > 1000 {
            attributes += t.size * t.size;
        }
        if all > 3000 || work > 20_000_000 || copies > 2_000_000 || attributes > 1_000_000_000 {
            return false;
        }
    }
    true
}
/// Only the text.
fn bare(html: &str) -> String {
    let (mut out, mut at) = (String::from("[This page is too complicated for Markdown. Only its text is shown.]\n"), 0);
    while let Some(t) = next_tag(html, at) {
        out.push_str(&html[at..t.start]);
        out.push(' ');
        at = t.end;
    }
    out + &html[at..]
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{io::{Read, Write}, net::TcpListener, time::Instant};

    /// Pages made to keep us busy, or to use up the memory.
    #[test]
    fn expensive_pages() {
        let table = format!("<table><tr><td>{}</td></tr>{}</table>", "a".repeat(1_000_000), "<tr><td>b</td></tr>".repeat(100_000));
        let pages = [
            "<div>".repeat(1_000_000),
            "<x-y></b>".repeat(500_000),
            (0..200_000).map(|n| format!("<b id={n}><p>")).collect(),
            format!("<a {}>", (0..500_000).map(|n| format!("a{n} ")).collect::<String>()),
            "<".repeat(5_000_000),
            "<a b=\"".repeat(700_000),
            "<svg".repeat(1_000_000),
            "<script>".repeat(500_000),
            table,
        ];
        for p in pages {
            let start = Instant::now();
            assert!(markdown(&p).len() < 20_000_000);
            assert!(start.elapsed() < Duration::from_secs(20), "{:?} for {}", start.elapsed(), &p[..30]);
        }
    }
    #[test]
    fn ordinary_pages() {
        let page = format!("<body>{}</body>", "<ul><li><p>One <b>two</b><br><img src=a><li>three</ul><svg><path/><path/></svg>".repeat(5000));
        assert!(is_cheap(&without(&page, "svg")));
        let text = markdown("<p title=\"a > b\">don't <i>stop</i></p><SVG x>no</SVG><scripts>yes</scripts><script>no</script>");
        assert_eq!(text.replace('_', "*"), "don't *stop*\n\nyes");
        assert_eq!(bare("a<b x='>'>b</b> 1 < 2").lines().last(), Some("a b  1 < 2"));
    }

    /// The first address is allowed, but not the one it leads to.
    #[tokio::test]
    async fn redirect_to_a_private_address() {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for s in l.incoming() {
                let mut s = s.unwrap();
                let _ = s.read(&mut [0; 4096]);
                let _ = write!(s, "HTTP/1.1 307 X\r\nlocation: http://localhost:{port}/secret\r\ncontent-length: 0\r\nconnection: close\r\n\r\n");
            }
        });
        let web = Web::Public(Http::new(&["127.0.0.1".into()]).unwrap());
        let e = load(&web, &format!("http://127.0.0.1:{port}/")).await.err().unwrap();
        assert_eq!(e, format!("http://localhost:{port}/secret is in the private network. This is not allowed here."));
    }
}

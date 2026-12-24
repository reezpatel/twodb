//! HTML of mails: read with limits, changed, written again, and at the end cleaned by `ammonia`.
//!
//! `html5ever` needs time and memory that grow with the square of the input for some input, e.g.
//! thousands of open elements. So the first reading counts its work and stops when it is too much.
//! What `ammonia` gets is then small, and has no more elements inside each other than [`DEPTH`].
use super::{css, quote};
use ammonia::{Builder, Url, UrlRelative};
use html5ever::{
    Attribute, ExpandedName, QualName,
    TokenizerResult,
    buffer_queue::BufferQueue,
    interface::{ElementFlags, NodeOrText, QuirksMode, Tracer, TreeSink},
    tendril::StrTendril,
    tokenizer::{Token, TokenSink, TokenSinkResult, Tokenizer, TokenizerOpts},
    tree_builder::{TreeBuilder, TreeBuilderOpts},
};
use std::{borrow::Cow, cell::{Cell, RefCell}, collections::{HashMap, HashSet}, rc::Rc, sync::LazyLock};

/// Of text and HTML. The rest is in the original.
pub(super) const MAX: usize = 1_000_000;
/// Before cleaning. There may be large pictures in it, which are left out.
pub(super) const MAX_SOURCE: usize = 5_000_000;
const DEPTH: usize = 256;
const ELEMENTS: usize = 100_000;
/// Comparing two attributes is 1. This many take about a third of a second.
const WORK: u64 = 3_000_000_000;
const MAX_PICTURES: usize = 1000;
/// Written into the text, in base64.
const MAX_DATA: usize = 100_000;

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Cleaned {
    /// Safe to show in a closed frame. Pictures have `data-src` instead of `src`: `https:`, `http:`, `cid:`
    /// or a small `data:`. Quoted text is in elements with `data-quoted`.
    pub html: String,
    /// What one can read, as plain text.
    pub text: String,
    /// Where the quoted part begins in `text`.
    pub quoted_at: Option<usize>,
    /// Pictures on the internet, each once.
    pub pictures: Vec<String>,
    /// Content ids of pictures that came with the mail.
    pub inline: Vec<String>,
    /// Something is missing, because it was too long or too complicated.
    pub cut: bool,
}

/// Nothing in the result runs, loads or sends anything by itself.
pub fn clean(html: &str) -> Cleaned {
    clean_with(html, true).0
}
/// Also gives the beginning, with text that is only there for the list of mails.
pub(super) fn clean_with(html: &str, fold: bool) -> (Cleaned, String) {
    let mut dom = Dom::read(html);
    if fold {
        quote::mark(&mut dom);
    }
    let mut out = Cleaned { cut: dom.cut, ..Cleaned::default() };
    let raw = dom.write(&mut out, false);
    out.html = GATE.clean(&raw).to_string();
    let (text, quoted_at) = dom.text(ROOT, Text::default());
    out.cut |= text.len() >= MAX;
    out.text = text;
    out.quoted_at = quoted_at;
    let start = dom.text(ROOT, Text { hidden: true, unquoted: true, max: 2000, ..Text::default() }).0;
    (out, start)
}
/// HTML the user wrote, with quoted mails in it, and its plain text. Pictures get their `src` back.
pub(super) fn for_sending(html: &str) -> (String, String) {
    let dom = Dom::read(html);
    let raw = dom.write(&mut Cleaned::default(), true);
    (SENDING_GATE.clean(&raw).to_string(), dom.text(ROOT, Text { links: true, ..Text::default() }).0)
}
/// Plain text as HTML, with links and `data-quoted`, so that both kinds of mail can be shown the same way.
pub fn from_text(text: &str) -> String {
    static LINK: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r#"https?://[^\s<>"']+[^\s<>"'.,;:!?)\]]"#).expect("it is tested"));
    let part = |s: &str| {
        let mut out = String::with_capacity(s.len());
        let mut at = 0;
        for m in LINK.find_iter(s) {
            out += &escape(&s[at..m.start()]);
            out += &match link(m.as_str()) {
                Some(url) => format!("<a href=\"{}\" target=\"_blank\" rel=\"noopener noreferrer\">{}</a>", escape(&url), escape(m.as_str())),
                None => escape(m.as_str()),
            };
            at = m.end();
        }
        out + &escape(&s[at..])
    };
    let (new, old) = text.split_at(quote::quoted_at(text).unwrap_or(text.len()));
    let quoted = if old.is_empty() { String::new() } else { format!("<div data-quoted=\"\">{}</div>", part(old)) };
    format!("<div style=\"white-space:pre-wrap\">{}{quoted}</div>", part(new))
}
pub(super) fn escape(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

const TAGS: &[&str] = &[
    "a", "abbr", "address", "article", "aside", "b", "bdi", "bdo", "big", "blockquote", "br", "caption", "center", "cite", "code", "col", "colgroup",
    "dd", "del", "details", "dfn", "div", "dl", "dt", "em", "figcaption", "figure", "font", "footer", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr", "i",
    "img", "ins", "kbd", "li", "main", "mark", "nav", "ol", "p", "pre", "q", "s", "samp", "section", "small", "span", "strike", "strong", "sub", "summary",
    "sup", "table", "tbody", "td", "tfoot", "th", "thead", "time", "tr", "tt", "u", "ul", "var", "wbr",
];
/// These go with all that is in them. Other unknown ones only lose the tag.
const GONE: &[&str] = &[
    "applet", "audio", "canvas", "datalist", "embed", "frame", "frameset", "iframe", "math", "noembed", "noframes", "object", "plaintext", "script", "select",
    "style", "svg", "template", "textarea", "title", "video", "xmp",
];
const FORMATTING: &[&str] = &["a", "b", "big", "code", "em", "font", "i", "nobr", "s", "small", "strike", "strong", "tt", "u"];
const EVERYWHERE: &[&str] = &["align", "bgcolor", "dir", "height", "lang", "style", "title", "valign", "width"];
const BLOCKS: &[&str] = &[
    "address", "article", "aside", "blockquote", "body", "caption", "center", "dd", "details", "div", "dl", "dt", "figure", "footer", "form", "h1", "h2",
    "h3", "h4", "h5", "h6", "header", "hr", "li", "main", "nav", "ol", "p", "pre", "section", "table", "tr", "ul",
];
fn attributes(tag: &str) -> &'static [&'static str] {
    match tag {
        "a" => &["href"],
        "blockquote" => &["type"],
        "col" | "colgroup" => &["span"],
        "font" => &["color", "face", "size"],
        "hr" => &["color", "noshade", "size"],
        "img" => &["alt", "border", "hspace", "vspace"],
        "li" | "ul" => &["type"],
        "ol" => &["reversed", "start", "type"],
        "table" => &["border", "cellpadding", "cellspacing"],
        "td" | "th" => &["colspan", "nowrap", "rowspan"],
        _ => &[],
    }
}

static GATE: LazyLock<Builder<'static>> = LazyLock::new(|| gate("data-src"));
static SENDING_GATE: LazyLock<Builder<'static>> = LazyLock::new(|| gate("src"));
fn gate(picture: &'static str) -> Builder<'static> {
    let mut tags: HashMap<&str, HashSet<&str>> = TAGS.iter().map(|t| (*t, attributes(t).iter().copied().collect())).collect();
    tags.entry("img").or_default().insert(picture);
    let mut generic: HashSet<&str> = EVERYWHERE.iter().copied().collect();
    generic.insert("data-quoted");
    let mut b = Builder::empty();
    b.tags(TAGS.iter().copied().collect())
        .clean_content_tags(GONE.iter().copied().collect())
        .tag_attributes(tags)
        .generic_attributes(generic)
        .url_schemes(["http", "https", "mailto", "tel", "cid", "data"].into())
        .url_relative(UrlRelative::Deny)
        .link_rel(Some("noopener noreferrer"))
        .set_tag_attribute_value("a", "target", "_blank")
        .strip_comments(true)
        // Was done before. If that has a mistake, it is still not in the result.
        .attribute_filter(|tag, name, value| match name {
            "href" => (tag == "a" && link(value).is_some()).then_some(Cow::Borrowed(value)),
            "src" | "data-src" => matches!(picture_of(value), Some(p) if p == value).then_some(Cow::Borrowed(value)),
            "style" => Some(css::clean(value)).filter(|s| !s.is_empty()).map(Cow::Owned),
            _ => Some(Cow::Borrowed(value)),
        });
    b
}

/// The address as a browser understands it, if it is one of the four kinds.
pub(super) fn link(url: &str) -> Option<String> {
    let url = url.trim_matches(|c: char| c.is_whitespace() || c.is_control());
    let url = if url.get(..4).is_some_and(|w| w.eq_ignore_ascii_case("www.")) { Url::parse(&format!("http://{url}")) } else { Url::parse(url) };
    url.ok().filter(|u| matches!(u.scheme(), "http" | "https" | "mailto" | "tel")).map(String::from)
}
fn picture_of(src: &str) -> Option<String> {
    let src = src.trim_matches(|c: char| c.is_whitespace() || c.is_control());
    if let Some(id) = src.get(..4).filter(|s| s.eq_ignore_ascii_case("cid:")).map(|_| &src[4..]) {
        return (!id.is_empty() && id.len() < 1000 && !id.contains(char::is_control)).then(|| format!("cid:{id}"));
    }
    if src.get(..5).is_some_and(|s| s.eq_ignore_ascii_case("data:")) {
        let (kind, data) = src[5..].split_once(',')?;
        let kind = kind.to_ascii_lowercase().replace(' ', "");
        // No SVG: it can have scripts.
        let known = matches!(kind.as_str(), "image/png;base64" | "image/jpeg;base64" | "image/jpg;base64" | "image/gif;base64" | "image/webp;base64");
        let plain = |b: u8| b.is_ascii_alphanumeric() || b"+/=".contains(&b);
        let data: String = data.chars().take(MAX_DATA + 1).filter(|c| !c.is_ascii_whitespace()).collect();
        return (known && data.len() <= MAX_DATA && data.bytes().all(plain)).then(|| format!("data:{kind},{data}"));
    }
    let url = if src.starts_with("//") { Url::parse(&format!("https:{src}")) } else { Url::parse(src) };
    url.ok().filter(|u| matches!(u.scheme(), "http" | "https") && u.as_str().len() < 8000).map(String::from)
}

pub(super) type NodeId = usize;
pub(super) const ROOT: NodeId = 0;
const NONE: NodeId = usize::MAX;

pub(super) enum Kind {
    Element { name: Rc<QualName>, attrs: Vec<Attribute>, quoted: bool },
    Text(String),
    /// The document, comments and the like.
    Other,
}
struct Node {
    kind: Kind,
    parent: NodeId,
    first: NodeId,
    last: NodeId,
    prev: NodeId,
    next: NodeId,
}
pub(super) struct Dom {
    nodes: Vec<Node>,
    cut: bool,
}

#[derive(Clone, Copy)]
pub(super) struct Text {
    /// Also what is not shown.
    pub hidden: bool,
    pub unquoted: bool,
    /// Where links go.
    pub links: bool,
    pub max: usize,
}
impl Default for Text {
    fn default() -> Text {
        Text { hidden: false, unquoted: false, links: false, max: MAX }
    }
}

impl Dom {
    pub fn read(html: &str) -> Dom {
        let source = super::short(html, MAX_SOURCE);
        let guard = Guard {
            builder: TreeBuilder::new(Sink::new(), TreeBuilderOpts { scripting_enabled: false, ..TreeBuilderOpts::default() }),
            tokens: Cell::new(0),
            open: Cell::new(0),
        };
        let tokenizer = Tokenizer::new(guard, TokenizerOpts::default());
        let queue = BufferQueue::default();
        let (mut rest, mut separators, mut seen) = (source, 0u64, 0u64);
        while !rest.is_empty() && !tokenizer.sink.full() {
            let (now, later) = rest.split_at(rest.floor_char_boundary(4096));
            rest = later;
            // A tag with many attributes is one token, so its work is only seen from here.
            if tokenizer.sink.tokens.get() != seen {
                seen = tokenizer.sink.tokens.get();
                separators = 0;
            }
            let more = now.bytes().filter(|b| b.is_ascii_whitespace() || matches!(b, b'/' | b'"' | b'\'')).count() as u64;
            tokenizer.sink.builder.sink.work(more * separators);
            separators += more;
            queue.push_back(StrTendril::from(now));
            while !matches!(tokenizer.feed(&queue), TokenizerResult::Done) {}
        }
        let cut = source.len() < html.len() || !rest.is_empty() || tokenizer.sink.full();
        tokenizer.end();
        Dom { nodes: tokenizer.sink.builder.sink.nodes.into_inner(), cut }
    }

    pub fn kind(&self, id: NodeId) -> &Kind {
        &self.nodes[id].kind
    }
    pub fn tag(&self, id: NodeId) -> &str {
        match &self.nodes[id].kind {
            Kind::Element { name, .. } => &name.local,
            _ => "",
        }
    }
    pub fn attr(&self, id: NodeId, name: &str) -> &str {
        match &self.nodes[id].kind {
            Kind::Element { attrs, .. } => attrs.iter().find(|a| &*a.name.local == name).map_or("", |a| &a.value),
            _ => "",
        }
    }
    pub fn parent(&self, id: NodeId) -> Option<NodeId> {
        some(self.nodes[id].parent)
    }
    pub fn prev(&self, id: NodeId) -> Option<NodeId> {
        some(self.nodes[id].prev)
    }
    pub fn first(&self, id: NodeId) -> Option<NodeId> {
        some(self.nodes[id].first)
    }
    /// The next one in the order of the text that is not inside this one.
    pub fn after(&self, mut id: NodeId) -> Option<NodeId> {
        loop {
            if let Some(next) = some(self.nodes[id].next) {
                return Some(next);
            }
            id = self.parent(id)?;
        }
    }
    pub fn set_quoted(&mut self, id: NodeId, on: bool) {
        if let Kind::Element { quoted, .. } = &mut self.nodes[id].kind {
            *quoted = on;
        }
    }
    pub fn unquote(&mut self) {
        (0..self.nodes.len()).for_each(|id| self.set_quoted(id, false));
    }
    /// Puts this one and all after it with the same parent into a new quoted element.
    pub fn quote_from(&mut self, id: NodeId) -> NodeId {
        let name = QualName::new(None, html5ever::ns!(html), "div".into());
        let (parent, prev) = (self.nodes[id].parent, self.nodes[id].prev);
        let new = self.nodes.len();
        let last = self.nodes[parent].last;
        let kind = Kind::Element { name: Rc::new(name), attrs: vec![], quoted: true };
        self.nodes.push(Node { kind, parent, first: id, last, prev, next: NONE });
        self.nodes[id].prev = NONE;
        match some(prev) {
            Some(p) => self.nodes[p].next = new,
            None => self.nodes[parent].first = new,
        }
        self.nodes[parent].last = new;
        let mut at = id;
        while at != NONE {
            self.nodes[at].parent = new;
            at = self.nodes[at].next;
        }
        new
    }

    /// Only known elements and attributes. `sending`: for others, with `src`.
    fn write(&self, found: &mut Cleaned, sending: bool) -> String {
        enum Do {
            Open(NodeId),
            Close(&'static str),
        }
        let mut out = String::new();
        // `ammonia` adds `target` and `rel` to each.
        let (mut open, mut links) = (0, 0);
        let mut todo = vec![Do::Open(ROOT)];
        let mut seen = HashSet::new();
        while let Some(next) = todo.pop() {
            let id = match next {
                Do::Close(tag) => {
                    out.extend(["</", tag, ">"]);
                    open -= 1;
                    continue;
                }
                Do::Open(id) => id,
            };
            if out.len() + links * 45 >= MAX {
                found.cut = true;
                continue;
            }
            let node = &self.nodes[id];
            match &node.kind {
                Kind::Text(t) => {
                    for c in t.chars() {
                        if out.len() >= MAX {
                            found.cut = true;
                            break;
                        }
                        match c {
                            '&' => out += "&amp;",
                            '<' => out += "&lt;",
                            '>' => out += "&gt;",
                            '\0' => {}
                            c => out.push(c),
                        }
                    }
                }
                Kind::Other => {}
                Kind::Element { name, attrs, quoted } => {
                    let tag = &*name.local;
                    if GONE.contains(&tag) || name.ns != html5ever::ns!(html) {
                        continue;
                    }
                    // The colours of the page.
                    let tag = if tag == "body" && !attrs.is_empty() { "div" } else { tag };
                    if let Some(tag) = TAGS.iter().copied().find(|t| *t == tag).filter(|_| open < DEPTH) {
                        out.extend(["<", tag]);
                        links += usize::from(tag == "a");
                        self.write_attributes(tag, attrs, sending, found, &mut seen, &mut out);
                        if *quoted && !sending {
                            out += " data-quoted=\"\"";
                        }
                        out.push('>');
                        if !matches!(tag, "br" | "col" | "hr" | "img" | "wbr") {
                            todo.push(Do::Close(tag));
                            open += 1;
                        }
                    }
                }
            }
            let mut child = node.last;
            while child != NONE {
                todo.push(Do::Open(child));
                child = self.nodes[child].prev;
            }
        }
        out
    }
    fn write_attributes(&self, tag: &str, attrs: &[Attribute], sending: bool, found: &mut Cleaned, seen: &mut HashSet<String>, out: &mut String) {
        let mut put = |name: &str, value: &str| out.extend([" ", name, "=\"", &escape(value).replace('\0', ""), "\""]);
        let source = if sending && attrs.iter().any(|a| &*a.name.local == "data-src") { "data-src" } else { "src" };
        // Outlook says this in a style sheet, which is not kept.
        let outlook = tag == "p" && attrs.iter().any(|a| &*a.name.local == "class" && a.value.contains("MsoNormal"));
        let mut styled = false;
        for a in attrs {
            let (name, value) = (&*a.name.local, &*a.value);
            match name {
                "href" if tag == "a" => {
                    if let Some(url) = link(value) {
                        put(name, &url);
                    }
                }
                _ if name == source && tag == "img" => {
                    let Some(p) = picture_of(value) else { continue };
                    put(if sending { "src" } else { "data-src" }, &p);
                    if let Some(id) = p.strip_prefix("cid:") {
                        let id = percent_decoded(id);
                        if seen.len() < MAX_PICTURES && seen.insert(p) {
                            found.inline.push(id);
                        }
                    } else if !p.starts_with("data:") && seen.len() < MAX_PICTURES && seen.insert(p.clone()) {
                        found.pictures.push(p);
                    }
                }
                "style" => {
                    let mut style = css::clean(value);
                    if outlook {
                        style = format!("margin:0;{style}");
                    }
                    styled = true;
                    if !style.is_empty() {
                        put(name, style.trim_end_matches(';'));
                    }
                }
                _ if name != "style" && (EVERYWHERE.contains(&name) || attributes(tag).contains(&name)) && value.len() < 2000 => put(name, value),
                _ => {}
            }
        }
        if outlook && !styled {
            put("style", "margin:0");
        }
    }

    /// And where the quoted part begins, if nothing new follows it.
    pub fn text(&self, root: NodeId, o: Text) -> (String, Option<usize>) {
        enum Do {
            Open(NodeId),
            Close(NodeId),
        }
        let mut out = String::new();
        let (mut lines, mut space, mut pre, mut depth) = (0u8, false, 0u32, 0u32);
        let (mut quoted_at, mut after) = (None, false);
        let mut todo = vec![Do::Open(root)];
        // Whoever wants only a little does not search a long mail for it.
        let mut steps = if o.max == MAX { usize::MAX } else { o.max * 20 + 2000 };
        while let Some(next) = todo.pop() {
            steps -= 1;
            if out.len() >= o.max || steps == 0 {
                break;
            }
            match next {
                Do::Close(id) => {
                    let tag = self.tag(id);
                    if o.links && tag == "a" {
                        let href = self.attr(id, "href").trim();
                        let shown = href.trim_start_matches("mailto:").trim_end_matches('/');
                        if link(href).is_some() && !out.ends_with(shown) {
                            out.extend([" (", href, ")"]);
                        }
                    }
                    if matches!(tag, "p" | "h1" | "h2" | "h3" | "blockquote" | "table") { lines = lines.max(2) } else if BLOCKS.contains(&tag) { lines = lines.max(1) }
                    pre -= u32::from(tag == "pre");
                    if matches!(self.kind(id), Kind::Element { quoted: true, .. }) {
                        depth -= 1;
                    }
                }
                Do::Open(id) => {
                    match self.kind(id) {
                        Kind::Text(t) => {
                            for c in t.chars() {
                                if c == '\0' || out.len() >= o.max {
                                    continue;
                                }
                                if c.is_whitespace() && (pre == 0 || (c != '\n' && out.is_empty())) {
                                    space = true;
                                    continue;
                                }
                                if pre > 0 && c == '\n' {
                                    lines = lines.saturating_add(1).min(3);
                                    continue;
                                }
                                if lines > 0 {
                                    if !out.is_empty() {
                                        (0..lines).for_each(|_| out.push('\n'));
                                    }
                                    (lines, space) = (0, false);
                                }
                                if std::mem::take(&mut space) && !out.is_empty() {
                                    out.push(' ');
                                }
                                if depth > 0 {
                                    quoted_at.get_or_insert(out.len());
                                } else if quoted_at.is_some() {
                                    after = true;
                                }
                                out.push(c);
                            }
                            continue;
                        }
                        Kind::Other => {}
                        Kind::Element { attrs, quoted, .. } => {
                            let tag = self.tag(id);
                            if GONE.contains(&tag) || (o.unquoted && *quoted) || (!o.hidden && hidden(attrs)) {
                                continue;
                            }
                            match tag {
                                "br" => lines = lines.saturating_add(1).min(3),
                                "td" | "th" => space = true,
                                _ if BLOCKS.contains(&tag) => lines = lines.max(1),
                                _ => {}
                            }
                            pre += u32::from(tag == "pre");
                            depth += u32::from(*quoted);
                            todo.push(Do::Close(id));
                        }
                    }
                    let mut child = self.nodes[id].last;
                    while child != NONE {
                        todo.push(Do::Open(child));
                        child = self.nodes[child].prev;
                    }
                }
            }
        }
        (out, quoted_at.filter(|_| !after))
    }
}
fn some(id: NodeId) -> Option<NodeId> {
    (id != NONE).then_some(id)
}
fn hidden(attrs: &[Attribute]) -> bool {
    attrs.iter().any(|a| {
        let packed = || a.value.chars().filter(|c| !c.is_whitespace()).take(4000).collect::<String>().to_ascii_lowercase();
        match &*a.name.local {
            "hidden" => true,
            "style" => a.value.len() > 10 && { let s = packed(); s.contains("display:none") || s.contains("visibility:hidden") },
            _ => false,
        }
    })
}
fn percent_decoded(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        let hex = (b[i] == b'%').then(|| s.get(i + 1..i + 3)).flatten().and_then(|h| u8::from_str_radix(h, 16).ok());
        out.push(hex.unwrap_or(b[i]));
        i += if hex.is_some() { 3 } else { 1 };
    }
    String::from_utf8(out).unwrap_or_else(|_| s.into())
}

/// Between tokenizer and tree. After too much work it lets nothing through.
struct Guard {
    builder: TreeBuilder<Handle, Sink>,
    tokens: Cell<u64>,
    /// Open elements, and those the tree remembers because of their formatting.
    open: Cell<u64>,
}
struct Count(Cell<u64>);
impl Tracer for Count {
    type Handle = Handle;
    fn trace_handle(&self, _: &Handle) {
        self.0.set(self.0.get() + 1);
    }
}
impl Guard {
    fn full(&self) -> bool {
        self.builder.sink.done.get() > WORK || self.builder.sink.elements.get() > ELEMENTS
    }
}
impl TokenSink for Guard {
    type Handle = Handle;
    fn process_token(&self, token: Token, line: u64) -> TokenSinkResult<Handle> {
        // They come in the middle of a tag, and nobody needs them.
        if matches!(token, Token::ParseError(_)) {
            return TokenSinkResult::Continue;
        }
        let n = self.tokens.get();
        self.tokens.set(n + 1);
        let sink = &self.builder.sink;
        if n.is_multiple_of(32) {
            let count = Count(Cell::new(0));
            self.builder.trace_handles(&count);
            self.open.set(count.0.get());
        }
        // Many rules look through all open elements. For formatting, their attributes are copied and compared.
        let formatting = matches!(&token, Token::TagToken(t) if FORMATTING.contains(&&*t.name));
        sink.work((self.open.get() + 32) * if formatting { 300 } else { 16 });
        if self.full() && token != Token::EOFToken {
            return TokenSinkResult::Continue;
        }
        self.builder.process_token(token, line)
    }
    fn end(&self) {
        self.builder.end();
    }
    fn adjusted_current_node_present_but_not_in_html_namespace(&self) -> bool {
        self.builder.adjusted_current_node_present_but_not_in_html_namespace()
    }
}

#[derive(Clone)]
struct Handle {
    id: NodeId,
    name: Rc<QualName>,
}
struct Sink {
    nodes: RefCell<Vec<Node>>,
    nameless: Rc<QualName>,
    done: Cell<u64>,
    elements: Cell<usize>,
}
impl Sink {
    fn new() -> Sink {
        let root = Node { kind: Kind::Other, parent: NONE, first: NONE, last: NONE, prev: NONE, next: NONE };
        let nameless = Rc::new(QualName::new(None, html5ever::ns!(), "".into()));
        Sink { nodes: RefCell::new(vec![root]), nameless, done: Cell::new(0), elements: Cell::new(0) }
    }
    fn work(&self, n: u64) {
        self.done.set(self.done.get().saturating_add(n));
    }
    fn add(&self, kind: Kind) -> NodeId {
        let mut nodes = self.nodes.borrow_mut();
        nodes.push(Node { kind, parent: NONE, first: NONE, last: NONE, prev: NONE, next: NONE });
        nodes.len() - 1
    }
    fn detach(nodes: &mut [Node], id: NodeId) {
        let (parent, prev, next) = (nodes[id].parent, nodes[id].prev, nodes[id].next);
        if parent == NONE {
            return;
        }
        if prev == NONE { nodes[parent].first = next } else { nodes[prev].next = next }
        if next == NONE { nodes[parent].last = prev } else { nodes[next].prev = prev }
        (nodes[id].parent, nodes[id].prev, nodes[id].next) = (NONE, NONE, NONE);
    }
    /// Before `next`, or as the last one.
    fn put(&self, parent: NodeId, next: NodeId, child: NodeOrText<Handle>) {
        let mut nodes = self.nodes.borrow_mut();
        let prev = if next == NONE { nodes[parent].last } else { nodes[next].prev };
        let id = match child {
            NodeOrText::AppendText(t) => {
                if prev != NONE && let Kind::Text(before) = &mut nodes[prev].kind {
                    before.push_str(&t);
                    return;
                }
                nodes.push(Node { kind: Kind::Text(t.to_string()), parent: NONE, first: NONE, last: NONE, prev: NONE, next: NONE });
                nodes.len() - 1
            }
            NodeOrText::AppendNode(h) => {
                Self::detach(&mut nodes, h.id);
                h.id
            }
        };
        // It may have moved when the child was taken away.
        let prev = if next == NONE { nodes[parent].last } else { nodes[next].prev };
        let n = &mut nodes[id];
        (n.parent, n.prev, n.next) = (parent, prev, next);
        if prev == NONE { nodes[parent].first = id } else { nodes[prev].next = id }
        if next == NONE { nodes[parent].last = id } else { nodes[next].prev = id }
    }
}
impl TreeSink for Sink {
    type Handle = Handle;
    type Output = ();
    type ElemName<'a> = ExpandedName<'a>;

    fn finish(self) {}
    fn parse_error(&self, _: Cow<'static, str>) {}
    fn get_document(&self) -> Handle {
        Handle { id: ROOT, name: self.nameless.clone() }
    }
    fn elem_name<'a>(&'a self, target: &'a Handle) -> ExpandedName<'a> {
        target.name.expanded()
    }
    fn create_element(&self, name: QualName, attrs: Vec<Attribute>, _: ElementFlags) -> Handle {
        self.elements.set(self.elements.get() + 1);
        self.work(64);
        let name = Rc::new(name);
        Handle { id: self.add(Kind::Element { name: name.clone(), attrs, quoted: false }), name }
    }
    fn create_comment(&self, _: StrTendril) -> Handle {
        Handle { id: self.add(Kind::Other), name: self.nameless.clone() }
    }
    fn create_pi(&self, _: StrTendril, _: StrTendril) -> Handle {
        self.create_comment(StrTendril::new())
    }
    fn append(&self, parent: &Handle, child: NodeOrText<Handle>) {
        self.put(parent.id, NONE, child);
    }
    fn append_based_on_parent_node(&self, element: &Handle, prev: &Handle, child: NodeOrText<Handle>) {
        let parent = self.nodes.borrow()[element.id].parent;
        if parent == NONE { self.put(prev.id, NONE, child) } else { self.put(parent, element.id, child) }
    }
    fn append_doctype_to_document(&self, _: StrTendril, _: StrTendril, _: StrTendril) {}
    fn get_template_contents(&self, target: &Handle) -> Handle {
        target.clone()
    }
    fn same_node(&self, x: &Handle, y: &Handle) -> bool {
        x.id == y.id
    }
    fn set_quirks_mode(&self, _: QuirksMode) {}
    fn append_before_sibling(&self, sibling: &Handle, new: NodeOrText<Handle>) {
        let parent = self.nodes.borrow()[sibling.id].parent;
        if parent != NONE {
            self.put(parent, sibling.id, new);
        }
    }
    fn add_attrs_if_missing(&self, target: &Handle, more: Vec<Attribute>) {
        if let Kind::Element { attrs, .. } = &mut self.nodes.borrow_mut()[target.id].kind {
            for a in more {
                self.done.set(self.done.get() + attrs.len() as u64);
                if attrs.len() < 1000 && !attrs.iter().any(|b| b.name == a.name) {
                    attrs.push(a);
                }
            }
        }
    }
    fn remove_from_parent(&self, target: &Handle) {
        Self::detach(&mut self.nodes.borrow_mut(), target.id);
    }
    fn reparent_children(&self, node: &Handle, new_parent: &Handle) {
        loop {
            let first = self.nodes.borrow()[node.id].first;
            if first == NONE {
                return;
            }
            self.work(16);
            self.put(new_parent.id, NONE, NodeOrText::AppendNode(Handle { id: first, name: self.nameless.clone() }));
        }
    }
}

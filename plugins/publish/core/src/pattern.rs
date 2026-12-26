use crate::{Error, Result, normalize_path, normalize_request_path};
use std::collections::{BTreeMap, BTreeSet, HashSet};

pub const MAX_PATTERN_BYTES: usize = 300;
pub const MAX_DESTINATION_BYTES: usize = 2_048;
const MAX_ALTERNATIVES: usize = 64;

/// An anchored, deliberately small glob language. `*` matches within one
/// segment, `**` across segments, `?` one non-slash scalar, `{a,b}` literal
/// alternatives, and `:name` captures one complete non-empty segment.
#[derive(Clone, Debug)]
pub(crate) struct Pattern {
    alternatives: Vec<Vec<Token>>,
    names: Vec<String>,
}

#[derive(Clone, Debug, Eq, PartialEq)]
enum Token {
    Literal(String),
    Star,
    DoubleStar,
    Any,
    Capture(String),
}

impl Pattern {
    pub fn parse(source: &str) -> Result<Self> {
        if source.is_empty() || source.len() > MAX_PATTERN_BYTES {
            return Err(Error::invalid(format!("pattern: length must be 1–{MAX_PATTERN_BYTES} bytes")));
        }
        if source.chars().any(|c| c.is_control() || c == '\\') || source.contains("//") {
            return Err(Error::invalid("pattern: controls, backslashes and repeated separators are not allowed"));
        }
        let names = capture_names(source)?;
        let expanded = expand_braces(source)?;
        let alternatives = expanded.into_iter().map(|part| tokens(&part)).collect::<Result<Vec<_>>>()?;
        Ok(Self { alternatives, names })
    }

    pub fn names(&self) -> &[String] {
        &self.names
    }

    pub fn matches(&self, path: &str) -> Option<BTreeMap<String, String>> {
        self.alternatives.iter().find_map(|tokens| {
            let mut output = Vec::new();
            if match_tokens(tokens, path, 0, 0, &mut output) {
                let mut captures = BTreeMap::new();
                for (name, start, end) in output {
                    // Encoded separators are decoded before matching. Never
                    // replay one inside a capture as `//host` or a new path.
                    if path[start..end].contains('/') {
                        return None;
                    }
                    if let Some(previous) = captures.insert(name.clone(), path[start..end].to_string())
                        && previous != path[start..end]
                    {
                        return None;
                    }
                }
                Some(captures)
            } else {
                None
            }
        })
    }

    pub fn is_match(&self, path: &str) -> bool {
        self.matches(path).is_some()
    }
}

/// Bounded work: each alternative has its own memo table. At most
/// `(tokens + 1) * (path bytes + 1)` token/input states are explored, including
/// wildcard splits, so user patterns cannot trigger exponential backtracking.
/// Capture bytes are copied only once, after a successful complete match.
fn match_tokens(tokens: &[Token], path: &str, ti: usize, pi: usize, captures: &mut Vec<(String, usize, usize)>) -> bool {
    let mut failed = HashSet::new();
    match_tokens_bounded(tokens, path, ti, pi, captures, &mut failed)
}

fn match_tokens_bounded(
    tokens: &[Token],
    path: &str,
    ti: usize,
    pi: usize,
    captures: &mut Vec<(String, usize, usize)>,
    failed: &mut HashSet<(usize, usize)>,
) -> bool {
    if !failed.insert((ti, pi)) {
        return false;
    }
    match tokens.get(ti) {
        None => pi == path.len(),
        Some(Token::Literal(literal)) => match path[pi..].strip_prefix(literal) {
            Some(rest) => match_tokens_bounded(tokens, path, ti + 1, path.len() - rest.len(), captures, failed),
            None => false,
        },
        Some(Token::Any) => {
            let Some(c) = path[pi..].chars().next() else { return false };
            c != '/' && match_tokens_bounded(tokens, path, ti + 1, pi + c.len_utf8(), captures, failed)
        }
        Some(Token::Capture(name)) => {
            let end = path[pi..].find('/').map_or(path.len(), |n| pi + n);
            if end == pi || path[pi..end].contains('/') {
                return false;
            }
            let checkpoint = captures.len();
            captures.push((name.clone(), pi, end));
            if match_tokens_bounded(tokens, path, ti + 1, end, captures, failed) {
                return true;
            }
            captures.truncate(checkpoint);
            false
        }
        Some(Token::Star) => {
            let end = path[pi..].find('/').map_or(path.len(), |n| pi + n);
            let mut split = end;
            loop {
                if match_tokens_bounded(tokens, path, ti + 1, split, captures, failed) {
                    return true;
                }
                if split == pi {
                    return false;
                }
                split = path[..split].char_indices().next_back().map_or(pi, |(i, _)| i);
            }
        }
        Some(Token::DoubleStar) => {
            // `**/` may represent zero complete directories, including its
            // separator: `/**/*.png` therefore matches `/c.png` as well as
            // `/a/c.png`. Other splits below consume ordinary characters.
            if matches!(tokens.get(ti + 1), Some(Token::Literal(s)) if s.starts_with('/'))
                && match_tokens_bounded(tokens, path, ti + 2, pi, captures, failed)
            {
                return true;
            }
            let mut split = path.len();
            loop {
                if match_tokens_bounded(tokens, path, ti + 1, split, captures, failed) {
                    return true;
                }
                if split == pi {
                    return false;
                }
                split = path[..split].char_indices().next_back().map_or(pi, |(i, _)| i);
            }
        }
    }
}

fn tokens(source: &str) -> Result<Vec<Token>> {
    let mut result = Vec::new();
    let mut literal = String::new();
    let mut chars = source.char_indices().peekable();
    while let Some((i, c)) = chars.next() {
        match c {
            '*' => {
                if !literal.is_empty() {
                    result.push(Token::Literal(std::mem::take(&mut literal)));
                }
                if chars.peek().is_some_and(|(_, c)| *c == '*') {
                    chars.next();
                    result.push(Token::DoubleStar);
                } else {
                    result.push(Token::Star);
                }
            }
            '?' => {
                if !literal.is_empty() {
                    result.push(Token::Literal(std::mem::take(&mut literal)));
                }
                result.push(Token::Any);
            }
            ':' if i == 0 || source[..i].ends_with('/') => {
                let name = read_name(&source[i + 1..]);
                if name.is_empty() {
                    literal.push(c);
                    continue;
                }
                if !literal.is_empty() {
                    result.push(Token::Literal(std::mem::take(&mut literal)));
                }
                for _ in name.chars() {
                    chars.next();
                }
                result.push(Token::Capture(name.to_string()));
            }
            _ => literal.push(c),
        }
    }
    if !literal.is_empty() {
        result.push(Token::Literal(literal));
    }
    Ok(result)
}

fn capture_names(source: &str) -> Result<Vec<String>> {
    let mut names = Vec::new();
    let bytes = source.as_bytes();
    let mut i = 0;
    let mut braces = 0usize;
    while i < bytes.len() {
        match bytes[i] {
            b'{' => braces += 1,
            b'}' => braces = braces.saturating_sub(1),
            b':' if braces == 0 && (i == 0 || bytes[i - 1] == b'/') => {
                let name = read_name(&source[i + 1..]);
                if !name.is_empty() {
                    if names.contains(&name.to_string()) {
                        return Err(Error::invalid(format!("pattern: duplicate capture `:{name}`")));
                    }
                    names.push(name.to_string());
                    i += name.len();
                }
            }
            _ => {}
        }
        i += 1;
    }
    Ok(names)
}

pub(crate) fn read_name(rest: &str) -> &str {
    let mut chars = rest.chars();
    if !chars.next().is_some_and(|c| c.is_ascii_alphabetic() || c == '_') {
        return "";
    }
    let len = rest.char_indices().take_while(|(_, c)| c.is_ascii_alphanumeric() || *c == '_').last().map_or(0, |(i, c)| i + c.len_utf8());
    &rest[..len]
}

fn expand_braces(source: &str) -> Result<Vec<String>> {
    fn expand_one(input: &str, output: &mut Vec<String>) -> Result<()> {
        let mut depth = 0usize;
        let mut open = None;
        let mut close = None;
        for (i, c) in input.char_indices() {
            match c {
                '{' => {
                    depth += 1;
                    if depth > 8 {
                        return Err(Error::invalid("pattern: brace nesting exceeds 8"));
                    }
                    if depth == 1 {
                        open = Some(i);
                    }
                }
                '}' => {
                    if depth == 0 {
                        return Err(Error::invalid("pattern: unmatched `}`"));
                    }
                    if depth == 1 {
                        close = Some(i);
                        break;
                    }
                    depth -= 1;
                }
                _ => {}
            }
        }
        let Some(start) = open else {
            if input.contains('}') {
                return Err(Error::invalid("pattern: unmatched `}`"));
            }
            output.push(input.to_string());
            return Ok(());
        };
        let end = close.ok_or_else(|| Error::invalid("pattern: unclosed `{`"))?;
        let inner = &input[start + 1..end];
        if inner.is_empty() {
            return Err(Error::invalid("pattern: empty brace alternatives are not allowed"));
        }
        let mut parts = Vec::new();
        let mut nested = 0usize;
        let mut start_part = 0;
        for (i, c) in inner.char_indices() {
            match c {
                '{' => nested += 1,
                '}' => nested = nested.checked_sub(1).ok_or_else(|| Error::invalid("pattern: unmatched `}`"))?,
                ',' if nested == 0 => {
                    parts.push(&inner[start_part..i]);
                    start_part = i + 1;
                }
                _ => {}
            }
        }
        parts.push(&inner[start_part..]);
        if parts.len() < 2 || parts.iter().any(|part| part.is_empty()) {
            return Err(Error::invalid("pattern: braces need at least two non-empty alternatives"));
        }
        for part in parts {
            if output.len() >= MAX_ALTERNATIVES {
                return Err(Error::limit(format!("pattern: expands to more than {MAX_ALTERNATIVES} alternatives")));
            }
            expand_one(&format!("{}{}{}", &input[..start], part, &input[end + 1..]), output)?;
        }
        Ok(())
    }

    let mut output = Vec::new();
    expand_one(source, &mut output)?;
    Ok(output)
}

pub(crate) fn substitute(destination: &str, captures: &BTreeMap<String, String>) -> String {
    let mut out = String::with_capacity(destination.len());
    let (mut rest, prefix) = destination_path_and_prefix(destination);
    out.push_str(prefix);
    while let Some(i) = rest.find(':') {
        out.push_str(&rest[..i]);
        let name = read_name(&rest[i + 1..]);
        if name.is_empty() {
            out.push(':');
            rest = &rest[i + 1..];
        } else if let Some(value) = captures.get(name) {
            out.push_str(value);
            rest = &rest[i + 1 + name.len()..];
        } else {
            out.push(':');
            out.push_str(name);
            rest = &rest[i + 1 + name.len()..];
        }
    }
    out.push_str(rest);
    out
}

/// Split scheme and authority away from substitutions. IPv6 colons and ports
/// are URL syntax, not named captures. Local paths retain their leading `/`.
fn destination_path_and_prefix(destination: &str) -> (&str, &str) {
    if destination.starts_with('/') {
        return (destination, "");
    }
    if let Some(scheme_end) = destination.find("://") {
        let path_start = destination[scheme_end + 3..].find(['/', '?']).map_or(destination.len(), |i| scheme_end + 3 + i);
        return (&destination[path_start..], &destination[..path_start]);
    }
    (destination, "")
}

pub(crate) fn validate_references(destination: &str, names: &[String]) -> Result<()> {
    let (mut rest, _) = destination_path_and_prefix(destination);
    while let Some(i) = rest.find(':') {
        let name = read_name(&rest[i + 1..]);
        if name.is_empty() {
            rest = &rest[i + 1..];
            continue;
        }
        if !names.iter().any(|candidate| candidate == name) {
            return Err(Error::invalid(format!("destination: unknown capture `:{name}`")));
        }
        rest = &rest[i + 1 + name.len()..];
    }
    Ok(())
}

/// Evaluate ordered header rules against an already-normalized request path.
/// Later values replace earlier values case-insensitively.
pub fn headers_for(path: &str, config: &crate::SiteConfig) -> Result<BTreeMap<String, String>> {
    let path = normalize_request_path(path)?;
    config.validate()?;
    let mut result = BTreeMap::new();
    for rule in &config.headers {
        let pattern = Pattern::parse(&rule.source).map_err(|e| Error::new(e.code, format!("headers.source: {}", e.message)))?;
        if !pattern.is_match(&path) {
            continue;
        }
        for header in &rule.headers {
            result.insert(header.key.to_ascii_lowercase(), header.value.clone());
        }
    }
    Ok(result)
}

/// Useful for testing/config tooling. It accepts the same grammar as rules.
pub fn match_path(pattern: &str, path: &str) -> Result<Option<BTreeMap<String, String>>> {
    let path = normalize_request_path(path)?;
    Ok(Pattern::parse(pattern)?.matches(&path))
}

pub(crate) fn unique_sources<'a>(sources: impl Iterator<Item = &'a str>) -> Result<()> {
    let mut set = BTreeSet::new();
    for source in sources {
        if !set.insert(source) {
            return Err(Error::invalid(format!("rule source `{source}` is duplicated")));
        }
    }
    Ok(())
}

pub(crate) fn normalize_internal_destination(destination: &str) -> Result<String> {
    let path = normalize_path(destination).map_err(|e| Error::new(e.code, format!("rewrite destination: {}", e.message)))?;
    Ok(path)
}

//! What the user sent, as the model gets it, and the commands in it.
use crate::{Command, tell};
use agent_client_protocol::v1::schema::{ContentBlock, EmbeddedResourceResource};
use agent_core::{Image, Part};

/// In base64.
const LARGEST_PICTURE: usize = 20_000_000;

/// An error is a text for the user.
pub fn parts(blocks: Vec<ContentBlock>) -> Result<Vec<Part>, String> {
    let all: Result<Vec<Part>, String> = blocks.into_iter().map(part).collect();
    // Providers refuse empty ones.
    Ok(all?.into_iter().filter(|p| !matches!(p, Part::Text { text } if text.is_empty())).collect())
}
fn part(b: ContentBlock) -> Result<Part, String> {
    let text = match b {
        ContentBlock::Text(t) => t.text,
        ContentBlock::Image(i) => return image(i.mime_type, i.data),
        ContentBlock::ResourceLink(l) => format!("[{}]({})", l.name.replace(['[', ']'], " "), path(&l.uri)),
        ContentBlock::Resource(r) => match r.resource {
            EmbeddedResourceResource::TextResourceContents(t) => tell::resource(&t.uri, &t.text),
            EmbeddedResourceResource::BlobResourceContents(b) => match b.mime_type {
                Some(kind) if kind.starts_with("image/") => return image(kind, b.blob),
                kind => {
                    let kind = kind.unwrap_or("unknown".into());
                    tell::resource(&b.uri, &format!("[This is no text, but {kind}, about {} bytes. It is not shown here.]", b.blob.len() / 4 * 3))
                }
            },
            _ => return Err("This kind of resource is not known.".into()),
        },
        ContentBlock::Audio(_) => return Err("Sound cannot be sent to this agent.".into()),
        _ => return Err("This kind of content is not known.".into()),
    };
    Ok(Part::Text { text })
}
/// A broken picture would make the provider refuse every further request of this conversation.
fn image(kind: String, data: String) -> Result<Part, String> {
    if !["image/png", "image/jpeg", "image/gif", "image/webp"].contains(&kind.as_str()) {
        return Err(format!("Pictures of the kind `{kind}` cannot be sent. Use PNG, JPEG, GIF or WebP."));
    }
    let letters = data.trim_end_matches('=');
    let ok = letters.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'+' || b == b'/');
    if letters.is_empty() || !ok || data.len() % 4 != 0 || data.len() - letters.len() > 2 {
        return Err("The picture is broken: it is no valid base64.".into());
    }
    if data.len() > LARGEST_PICTURE {
        return Err(format!("The picture is larger than {} MB.", LARGEST_PICTURE / 4 * 3 / 1_000_000));
    }
    Ok(Part::Image(Image { kind, data }))
}
/// Of a file on this computer, the path, as tools take it.
fn path(uri: &str) -> String {
    let Some(p) = uri.strip_prefix("file://").filter(|p| p.starts_with('/')) else { return uri.into() };
    let (mut out, mut rest) = (vec![], p.as_bytes());
    while let [b, more @ ..] = rest {
        let hex = |i: usize| more.get(i).and_then(|b| (*b as char).to_digit(16));
        match (b, hex(0), hex(1)) {
            (b'%', Some(x), Some(y)) => {
                out.push((x * 16 + y) as u8);
                rest = &more[2..];
            }
            _ => {
                out.push(*b);
                rest = more;
            }
        }
    }
    String::from_utf8(out).unwrap_or_else(|_| uri.into())
}

/// `/name words` at the very start of a message.
pub fn command(parts: &[Part]) -> Option<(&str, &str)> {
    let Some(Part::Text { text }) = parts.first() else { return None };
    let rest = text.strip_prefix('/')?;
    let (name, words) = rest.split_once(char::is_whitespace).unwrap_or((rest, ""));
    if name.is_empty() { None } else { Some((name, words.trim())) }
}
pub fn fill(c: &Command, args: &str) -> String {
    let words = words(args);
    let (mut out, mut rest, mut used) = (String::new(), c.prompt.as_str(), false);
    while let Some(at) = rest.find('$') {
        out.push_str(&rest[..at]);
        let after = &rest[at + 1..];
        let digits = after.bytes().take_while(u8::is_ascii_digit).count();
        if let Some(more) = after.strip_prefix("ARGUMENTS") {
            (used, rest) = (true, more);
            out.push_str(args);
        } else if let Some(n) = after[..digits].parse::<usize>().ok().filter(|n| *n > 0) {
            (used, rest) = (true, &after[digits..]);
            out.push_str(words.get(n - 1).map_or("", String::as_str));
        } else {
            out.push('$');
            rest = after;
        }
    }
    out.push_str(rest);
    if !used && !args.is_empty() {
        out = format!("{}\n\n{args}", out.trim_end());
    }
    out
}
/// Split at spaces, except between `"`.
pub fn words(text: &str) -> Vec<String> {
    let (mut all, mut now, mut quoted, mut any) = (vec![], String::new(), false, false);
    for c in text.chars() {
        match c {
            '"' => (quoted, any) = (!quoted, true),
            c if c.is_whitespace() && !quoted => {
                if any || !now.is_empty() {
                    all.push(std::mem::take(&mut now));
                }
                any = false;
            }
            c => now.push(c),
        }
    }
    if any || !now.is_empty() {
        all.push(now);
    }
    all
}

#[cfg(test)]
mod tests {
    use super::*;

    fn filled(prompt: &str, args: &str) -> String {
        fill(&Command { name: "x".into(), description: String::new(), hint: None, prompt: prompt.into() }, args)
    }
    #[test]
    fn commands_are_filled_in() {
        assert_eq!(filled("Look at $ARGUMENTS now", "a b"), "Look at a b now");
        assert_eq!(filled("$2 before $1, not $3.", "\"a b\" c"), "c before a b, not .");
        // What the user writes is not filled in again.
        assert_eq!(filled("$1 $ARGUMENTS", "$ARGUMENTS"), "$ARGUMENTS $ARGUMENTS");
        assert_eq!(filled("Costs $ and $0 and $HOME.\n", "x"), "Costs $ and $0 and $HOME.\n\nx");
        assert_eq!(filled("Nothing.", ""), "Nothing.");
        assert_eq!(filled("$99999999999999999999999", ""), "$99999999999999999999999");
        assert_eq!(words(" a  \"\" \"b c\"d "), ["a", "", "b cd"]);
    }
    #[test]
    fn paths_of_links() {
        assert_eq!(path("file:///a%20b/%C3%A4.txt"), "/a b/ä.txt");
        assert_eq!(path("file:///100%/%zz%4"), "/100%/%zz%4");
        assert_eq!(path("file:///%ff"), "file:///%ff");
        assert_eq!(path("https://x/%20"), "https://x/%20");
    }
}

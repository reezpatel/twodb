//! A message of the user, as the agent gets it.
use super::{Around, SavedPrompt};
use agent_client_protocol::v1::schema::*;
use base64::{Engine, prelude::BASE64_STANDARD};
use std::path::{Path, PathBuf};
use worker_api::{PromptPart, WorkerError as E};

/// Several messages as one.
pub fn join(all: impl IntoIterator<Item = Vec<PromptPart>>) -> Vec<PromptPart> {
    let mut out: Vec<PromptPart> = vec![];
    for parts in all {
        let mut parts = parts.into_iter();
        match (out.last_mut(), parts.next()) {
            (Some(PromptPart::Text { text }), Some(PromptPart::Text { text: more })) => text.push_str(&format!("\n\n{more}")),
            (Some(_), Some(first)) => out.extend([PromptPart::Text { text: "\n\n".into() }, first]),
            (None, Some(first)) => out.push(first),
            (_, None) => {}
        }
        out.extend(parts);
    }
    out
}
pub fn title(parts: &[PromptPart]) -> Option<String> {
    let text = parts.iter().find_map(|p| if let PromptPart::Text { text } = p { Some(super::say::line(text)) } else { None });
    text.filter(|t| !t.is_empty())
}

pub struct For<'a> {
    pub folder: &'a str,
    pub can: &'a PromptCapabilities,
    /// Those that this agent does not know by itself.
    pub prompts: &'a [SavedPrompt],
    /// Names of the commands of the agent. They come first.
    pub commands: &'a [String],
    pub around: &'a dyn Around,
}
impl For<'_> {
    /// What cannot be read is told to the agent. The message is still sent.
    pub async fn blocks(&self, parts: &[PromptPart]) -> Vec<ContentBlock> {
        let mut out = vec![];
        for (i, p) in parts.iter().enumerate() {
            out.push(match p {
                PromptPart::Text { text } if text.is_empty() => continue,
                PromptPart::Text { text } => ContentBlock::from(if i == 0 { self.fill(text) } else { text.clone() }),
                PromptPart::File { path, lines: None } => self.file(path).await,
                PromptPart::File { path, lines: Some((a, b)) } => match self.around.lines(self.folder, path, (*a, *b)).await {
                    Ok(t) => self.text(&format!("{}#L{a}-L{b}", uri(&self.full(path))), &format!("Lines {a} to {b} of `{path}`"), t),
                    Err(e) => missing(&format!("Lines {a} to {b} of `{path}`"), e),
                },
                PromptPart::Diff => match self.around.diff(self.folder).await {
                    Ok(t) if t.trim().is_empty() => "[There are no changes in git.]".into(),
                    Ok(t) => self.text("git:diff", "The changes in git", t),
                    Err(e) => missing("The changes in git", e),
                },
                PromptPart::Upload { id, name, kind } => match self.around.upload(id).await {
                    Ok(path) => self.upload(&path, name, kind).await,
                    Err(e) => missing(&format!("The file `{name}`"), e),
                },
            });
        }
        out
    }
    fn full(&self, path: &str) -> PathBuf {
        match (path.strip_prefix("~/"), std::env::home_dir()) {
            (Some(rest), Some(home)) => home.join(rest),
            _ => Path::new(self.folder).join(path),
        }
    }
    async fn file(&self, path: &str) -> ContentBlock {
        let full = self.full(path);
        if tokio::fs::symlink_metadata(&full).await.is_err() {
            return format!("[`{path}` was mentioned here, but it is not there any more.]").into();
        }
        ContentBlock::ResourceLink(ResourceLink::new(path, uri(&full)))
    }
    fn text(&self, uri: &str, what: &str, text: String) -> ContentBlock {
        if self.can.embedded_context {
            let r = TextResourceContents::new(text, uri);
            return ContentBlock::Resource(EmbeddedResource::new(EmbeddedResourceResource::TextResourceContents(r)));
        }
        let longest = text.split(|c| c != '`').map(str::len).max().unwrap_or(0);
        let fence = "`".repeat(longest.max(2) + 1);
        format!("\n{what}:\n{fence}\n{text}\n{fence}\n").into()
    }
    async fn upload(&self, path: &Path, name: &str, kind: &str) -> ContentBlock {
        if self.can.image && kind.starts_with("image/") {
            return match tokio::fs::read(path).await {
                Ok(data) => ContentBlock::Image(ImageContent::new(BASE64_STANDARD.encode(data), kind)),
                Err(e) => missing(&format!("The picture `{name}`"), E::Wrong { why: e.to_string() }),
            };
        }
        ContentBlock::ResourceLink(ResourceLink::new(name, uri(path)).mime_type(kind.to_owned()))
    }
    /// A saved prompt takes the place of `/name words`.
    fn fill(&self, text: &str) -> String {
        let Some(rest) = text.strip_prefix('/') else { return text.into() };
        let (name, words) = rest.split_once(char::is_whitespace).unwrap_or((rest, ""));
        let name = match name.strip_prefix("prompt:") {
            Some(n) if self.commands.iter().any(|c| c == n) => n,
            _ if self.commands.iter().any(|c| c == name) => return text.into(),
            n => n.unwrap_or(name),
        };
        let Some(p) = self.prompts.iter().find(|p| p.name == name) else { return text.into() };
        let c = agent_acp::Command { name: name.into(), description: String::new(), hint: None, prompt: p.text.clone() };
        agent_acp::fill(&c, words.trim())
    }
}
fn missing(what: &str, e: E) -> ContentBlock {
    let why = match e {
        E::Wrong { why } | E::PathWrong { why, .. } | E::GitFailed { why } => why,
        E::NoRepository => "there is no repository.".into(),
        _ => "it cannot be read.".into(),
    };
    format!("[{what} should be here, but: {why}]").into()
}
/// Everything that could be misunderstood is written as `%..`.
fn uri(path: &Path) -> String {
    use std::os::unix::ffi::OsStrExt;
    let mut out = String::from("file://");
    for b in path.as_os_str().as_bytes() {
        match b {
            b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'/' | b'.' | b'-' | b'_' | b'~' => out.push(*b as char),
            b => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    struct Nothing;
    impl Around for Nothing {}

    fn text(t: &str) -> PromptPart {
        PromptPart::Text { text: t.into() }
    }
    #[test]
    fn several_become_one() {
        let file = || PromptPart::File { path: "a".into(), lines: None };
        assert_eq!(join([vec![text("a")], vec![text("b"), file()], vec![], vec![file()]]), [text("a\n\nb"), file(), text("\n\n"), file()]);
    }
    #[tokio::test]
    async fn what_the_agent_gets() {
        let d = tempfile::tempdir().unwrap();
        std::fs::write(d.path().join("a b#ä.txt"), "x").unwrap();
        let prompts = [("review", "Look at $1 well."), ("both", "Mine")].map(|(n, t)| SavedPrompt { name: n.into(), description: String::new(), text: t.into() });
        let folder = d.path().to_str().unwrap();
        let can = PromptCapabilities::new();
        let f = For { folder, can: &can, prompts: &prompts, commands: &["both".into()], around: &Nothing };
        let parts = [text("/review it"), PromptPart::File { path: "a b#ä.txt".into(), lines: None }, PromptPart::File { path: "gone".into(), lines: None }, PromptPart::Diff];
        let all = serde_json::to_value(f.blocks(&parts).await).unwrap();
        assert_eq!(all[0]["text"], "Look at it well.");
        assert_eq!((all[1]["type"].as_str(), all[1]["name"].as_str()), (Some("resource_link"), Some("a b#ä.txt")));
        assert!(all[1]["uri"].as_str().unwrap().ends_with("/a%20b%23%C3%A4.txt"));
        assert!(all[2]["text"].as_str().unwrap().contains("not there any more") && all[3]["text"].as_str().unwrap().contains("should be here"));
        for (typed, sent) in [("/both", "/both"), ("/prompt:both", "Mine"), ("/prompt:review x", "Look at x well."), ("/etc/hosts", "/etc/hosts")] {
            assert_eq!(f.fill(typed), sent);
        }
    }
}

//! What a server gives, for the model.
use agent_core::{Image, Output};
use base64::{Engine, prelude::BASE64_STANDARD};
use rmcp::model::{CallToolResult, ContentBlock, ResourceContents};

/// The same as for files.
const MAX_IMAGE: usize = 5_000_000;
const KINDS: [&str; 4] = ["image/png", "image/jpeg", "image/gif", "image/webp"];

pub fn output(r: CallToolResult) -> Output {
    let (mut texts, mut images) = (vec![], vec![]);
    let size = |data: &str| data.len() / 4 * 3;
    for c in r.content {
        match c {
            ContentBlock::Text(t) => texts.push(t.text),
            ContentBlock::Image(i) => {
                let ok = KINDS.contains(&i.mime_type.as_str()) && size(&i.data) <= MAX_IMAGE && BASE64_STANDARD.decode(&i.data).is_ok();
                if ok {
                    images.push(Image { kind: i.mime_type, data: i.data });
                } else {
                    texts.push(format!("[A picture ({}, about {} bytes) cannot be shown.]", i.mime_type, size(&i.data)));
                }
            }
            ContentBlock::Audio(a) => texts.push(format!("[A recording ({}) cannot be played.]", a.mime_type)),
            ContentBlock::Resource(r) => texts.push(match r.resource {
                ResourceContents::TextResourceContents { uri, text, .. } => format!("{uri}:\n{text}"),
                ResourceContents::BlobResourceContents { uri, mime_type, blob, .. } => {
                    format!("[{uri} ({}, about {} bytes) is not a text.]", mime_type.unwrap_or_else(|| "unknown".into()), size(&blob))
                }
                _ => "[A file of an unknown kind cannot be shown.]".into(),
            }),
            ContentBlock::ResourceLink(l) => texts.push(format!("{}: {}", l.name, l.uri)),
            _ => texts.push("[A part of an unknown kind cannot be shown.]".into()),
        }
    }
    // Usually it is there as text too.
    if texts.is_empty() && images.is_empty() {
        texts.extend(r.structured_content.map(|v| v.to_string()));
    }
    Output { images, failed: r.is_error == Some(true), ..Output::text(texts.join("\n\n")) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{Value, json};

    fn of(v: Value) -> Output {
        output(serde_json::from_value(v).unwrap())
    }
    #[test]
    fn every_kind() {
        let o = of(json!({ "isError": true, "content": [
            { "type": "text", "text": "a" },
            { "type": "image", "mimeType": "image/png", "data": "AAAA" },
            { "type": "image", "mimeType": "image/tiff", "data": "AAAA" },
            { "type": "image", "mimeType": "image/png", "data": "no base64" },
            { "type": "audio", "mimeType": "audio/wav", "data": "AAAA" },
            { "type": "resource", "resource": { "uri": "x://1", "text": "b" } },
            { "type": "resource", "resource": { "uri": "x://2", "blob": "AAAA" } },
            { "type": "resource_link", "uri": "x://3", "name": "c" },
        ] }));
        assert_eq!((o.images.len(), o.failed), (1, true));
        let parts: Vec<_> = o.text.split("\n\n").collect();
        assert_eq!((parts.len(), parts[0], parts[4], parts[6]), (7, "a", "x://1:\nb", "c: x://3"));
        assert!(parts[5].contains("not a text"));
        assert_eq!(of(json!({ "content": [], "structuredContent": { "a": 1 } })).text, r#"{"a":1}"#);
        assert_eq!(of(json!({ "content": [{ "type": "text", "text": "x" }], "structuredContent": 1 })).text, "x");
    }
}

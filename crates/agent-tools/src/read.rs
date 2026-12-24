use crate::{Inner, go_on, place::{For, says}, save::MAX_FILE, text};
use agent_core::{Output, ToolCx};
use serde::Deserialize;
use serde_json::Value;
use std::{
    fmt::Write as _,
    io::{self, BufRead, BufReader, Read, Seek},
};

const MAX_LINES: usize = 2000;
/// Leaves room for the notes at the end.
const ROOM: usize = text::LIMIT - 800;

#[derive(Deserialize)]
struct Input {
    path: String,
    offset: Option<usize>,
    limit: Option<usize>,
}

pub fn read(t: &Inner, cx: &ToolCx, input: Value) -> Result<Output, String> {
    let i: Input = text::input(input)?;
    let spot = t.places.find(&i.path, &cx.session, For::Reading)?;
    let mut f = spot.open(&i.path)?;
    let wrong = |e| says(&i.path, e);
    let size = f.metadata().map_err(wrong)?.len();
    let mut data = vec![];
    // The size can be wrong, e.g. in /proc.
    let whole = size <= MAX_FILE && (&f).take(MAX_FILE + 1).read_to_end(&mut data).map_err(wrong)? as u64 <= MAX_FILE;
    if whole {
        t.remember(&cx.session, &spot.path, &data);
    } else {
        data.clear();
        f.rewind().map_err(wrong)?;
        (&f).take(8192).read_to_end(&mut data).map_err(wrong)?;
        f.rewind().map_err(wrong)?;
    }
    let size = if whole { data.len() as u64 } else { size };
    if let Some(kind) = text::image_kind(&data) {
        if data.len() > text::MAX_IMAGE || !whole {
            return Err(format!("{} is a picture ({kind}) with {size} bytes. Only up to {} MB can be looked at.", i.path, text::MAX_IMAGE / 1_000_000));
        }
        return Ok(Output { images: vec![text::image(kind, &data)], ..Output::text(format!("{}: {kind}, {size} bytes", i.path)) });
    }
    if let Some(kind) = text::not_text(&data) {
        return Err(format!("{} is not a text file that can be shown, but {kind}, {size} bytes.", i.path));
    }
    if whole { lines(&mut &data[..], &i, cx, true) } else { lines(&mut BufReader::new(f), &i, cx, false) }
}

fn lines(r: &mut dyn BufRead, i: &Input, cx: &ToolCx, whole: bool) -> Result<Output, String> {
    let first = i.offset.unwrap_or(1).max(1);
    let limit = i.limit.unwrap_or(MAX_LINES).clamp(1, MAX_LINES);
    let (mut n, mut shown, mut out, mut chars) = (0, 0, String::new(), 0);
    let (mut odd, mut crlf, mut full, mut more) = (false, false, false, false);
    while let Some((mut line, length)) = next_line(r, n + 1 >= first && !full).map_err(|e| says(&i.path, e))? {
        go_on(&cx.cancel)?;
        n += 1;
        if n < first || full {
            more |= full;
            if more && !whole {
                break;
            }
            continue;
        }
        if n == 1 && line.starts_with(b"\xef\xbb\xbf") {
            line.drain(..3);
        }
        if line.last() == Some(&b'\r') {
            line.pop();
            crlf = true;
        }
        let nice = format!("{n:>6}\t{}\n", String::from_utf8_lossy(&line));
        let count = nice.chars().count();
        if chars + count > ROOM {
            full = true;
            if shown > 0 {
                more = true;
                if whole { continue } else { break }
            }
            let _ = writeln!(out, "{}\n[Line {n} is too long to show: it has {length} bytes. The rest of it was left out.]", text::start(&nice, ROOM - 200));
            shown = 1;
            continue;
        }
        odd |= std::str::from_utf8(&line).is_err();
        out.push_str(&nice);
        chars += count;
        shown += 1;
        full = shown == limit;
    }
    if n == 0 {
        return Ok(Output::text("[The file is empty.]"));
    }
    if shown == 0 {
        return Err(format!("{} has only {n} lines.", i.path));
    }
    if more {
        let of = if whole { format!(" of {n}") } else { String::new() };
        let _ = writeln!(out, "[Lines {first} to {}{of}. Go on with offset {}.]", first + shown - 1, first + shown);
    }
    if odd {
        out.push_str("[Some bytes are not UTF-8 and are shown as \u{fffd}.]\n");
    }
    if crlf {
        out.push_str("[The lines end with CRLF. `edit` keeps that.]\n");
    }
    Ok(Output::text(out))
}

/// Without the line break, and with its real length. Of a very long line only the start is kept.
fn next_line(r: &mut dyn BufRead, keep: bool) -> io::Result<Option<(Vec<u8>, usize)>> {
    const MOST: usize = text::LIMIT * 4;
    let (mut line, mut length, mut something) = (vec![], 0, false);
    loop {
        let piece = match r.fill_buf() {
            Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
            piece => piece?,
        };
        if piece.is_empty() {
            return Ok(something.then_some((line, length)));
        }
        something = true;
        let end = piece.iter().position(|b| *b == b'\n');
        let part = &piece[..end.unwrap_or(piece.len())];
        length += part.len();
        if keep {
            line.extend_from_slice(&part[..part.len().min(MOST - line.len())]);
        }
        let used = part.len() + end.is_some() as usize;
        r.consume(used);
        if end.is_some() {
            return Ok(Some((line, length)));
        }
    }
}

//! `edit` and `write`.
use crate::{Inner, go_on, place::For, save, text};
use agent_core::{Output, ToolCx};
use rustix::fs::FileType;
use serde::Deserialize;
use serde_json::{Value, json};
use similar::TextDiff;
use std::{ops::Range, time::Duration};

#[derive(Deserialize)]
struct WriteInput {
    path: String,
    content: String,
}
pub fn write(t: &Inner, cx: &ToolCx, input: Value) -> Result<Output, String> {
    let i: WriteInput = text::input(input)?;
    let spot = t.places.find(&i.path, &cx.session, For::Writing)?;
    let old = match spot.kind() {
        None => None,
        Some(FileType::Directory) => return Err(format!("{} is a folder. Nothing was written.", i.path)),
        Some(_) => Some(save::load(&spot, &i.path)?),
    };
    if let Some((_, data)) = &old {
        t.must_know(&cx.session, &spot.path, &i.path, data)?;
    }
    go_on(&cx.cancel)?;
    save::save(&spot, &i.path, old.as_ref().map(|(f, d)| (f, &d[..])), i.content.as_bytes())?;
    t.remember(&cx.session, &spot.path, i.content.as_bytes());
    let what = if old.is_some() { "Replaced" } else { "Made" };
    let show = show(&t.places.show(&spot.path), &old.map(|o| o.1).unwrap_or_default(), i.content.as_bytes());
    Ok(Output { show: Some(show), ..Output::text(format!("{what} {}, {} lines.", i.path, i.content.lines().count())) })
}

#[derive(Deserialize)]
struct EditInput {
    path: String,
    edits: Vec<Edit>,
}
#[derive(Deserialize)]
struct Edit {
    old: String,
    new: String,
    #[serde(default)]
    all: bool,
}
pub fn edit(t: &Inner, cx: &ToolCx, input: Value) -> Result<Output, String> {
    let i: EditInput = text::input(input)?;
    let spot = t.places.find(&i.path, &cx.session, For::Reading)?;
    let (file, old) = save::load(&spot, &i.path)?;
    t.must_know(&cx.session, &spot.path, &i.path, &old)?;
    if i.edits.is_empty() {
        return Err("There are no edits. Nothing was changed.".into());
    }
    let (mut new, mut count) = (old.clone(), 0);
    for (n, e) in i.edits.iter().enumerate() {
        let which = if i.edits.len() == 1 { String::new() } else { format!("Edit {} of {}: ", n + 1, i.edits.len()) };
        let (data, times) = replace(&new, e).map_err(|why| format!("{which}{why}\nNothing was changed in {}.", i.path))?;
        if data.len() as u64 > save::MAX_FILE {
            return Err(format!("{which}The file would become too large. Nothing was changed."));
        }
        (new, count) = (data, count + times);
    }
    if new == old {
        return Err("After these edits the file would be the same as before. Nothing was changed.".into());
    }
    go_on(&cx.cancel)?;
    save::save(&spot, &i.path, Some((&file, &old)), &new)?;
    t.remember(&cx.session, &spot.path, &new);
    let places = if count == 1 { "1 place".into() } else { format!("{count} places") };
    Ok(Output { show: Some(show(&t.places.show(&spot.path), &old, &new)), ..Output::text(format!("Changed {places} in {}.", i.path)) })
}

/// Works with bytes, so everything else stays as it is, whatever it is.
fn replace(data: &[u8], e: &Edit) -> Result<(Vec<u8>, usize), String> {
    // The mark at the start of a file is not shown, and stays.
    let plain = |s: &'_ str| s.strip_prefix('\u{feff}').unwrap_or(s).to_owned();
    let (old, text) = (&plain(&e.old)[..], plain(&e.new));
    if old.is_empty() {
        return Err("`old` is empty. Take a piece of the file, or use `write` for a whole file.".into());
    }
    // `read` does not show CRLF, so the model writes LF. If it does write CR, it means it.
    let exact = old.contains('\r');
    let mut found = find(data, old.as_bytes(), exact);
    match found.len() {
        0 => return Err(not_there(&String::from_utf8_lossy(data), old)),
        1 => {}
        n if !e.all => {
            let lines: Vec<_> = found.iter().take(10).map(|r| (1 + data[..r.start].iter().filter(|b| **b == b'\n').count()).to_string()).collect();
            return Err(format!("`old` is there {n} times, e.g. in the lines {}. Take more lines around it, or set `all`.", lines.join(", ")));
        }
        _ => {
            let mut last = 0;
            found.retain(|r| {
                let free = r.start >= last;
                if free {
                    last = r.end;
                }
                free
            });
        }
    }
    if found.len().saturating_mul(text.len()) as u64 > crate::save::MAX_FILE {
        return Err("The file would become too large.".into());
    }
    let crlf = |part: &[u8]| part.iter().position(|b| *b == b'\n').map(|i| i > 0 && part[i - 1] == b'\r');
    let file_crlf = crlf(data).unwrap_or(false);
    let (mut out, mut at) = (Vec::with_capacity(data.len()), 0);
    for r in &found {
        out.extend_from_slice(&data[at..r.start]);
        if !exact && !text.contains('\r') && crlf(&data[r.clone()]).unwrap_or(file_crlf) {
            out.extend_from_slice(text.replace('\n', "\r\n").as_bytes());
        } else {
            out.extend_from_slice(text.as_bytes());
        }
        at = r.end;
    }
    out.extend_from_slice(&data[at..]);
    Ok((out, found.len()))
}
/// All places, also those that overlap. Unless `exact`, a line break in `old` also stands for CRLF.
fn find(data: &[u8], old: &[u8], exact: bool) -> Vec<Range<usize>> {
    let ends = |start: usize| {
        let mut at = start;
        for b in old {
            if !exact && *b == b'\n' && data[at..].starts_with(b"\r\n") {
                at += 1;
            }
            if data.get(at) != Some(b) {
                return None;
            }
            at += 1;
        }
        Some(at)
    };
    // A CRLF is one thing: no match starts in the middle of it.
    let inside = |i: usize| !exact && i > 0 && data[i] == b'\n' && data[i - 1] == b'\r';
    (0..data.len()).filter(|i| !inside(*i)).filter_map(|i| Some(i..ends(i)?)).collect()
}

/// Tells the model what is there instead.
fn not_there(data: &str, old: &str) -> String {
    const MOST_LINES: usize = 40;
    let (lines, wanted): (Vec<_>, Vec<_>) = (data.lines().collect(), old.lines().take(MOST_LINES).collect());
    let score = |a: &Shape, b: &Shape| if a.1 + b.1 == 0 { 1.0 } else { 2.0 * a.0.iter().zip(b.0).map(|(x, y)| (x & y).count_ones()).sum::<u32>() as f64 / (a.1 + b.1) as f64 };
    let shapes: Vec<_> = lines.iter().take(200_000).map(|l| shape(l)).collect();
    let looked: Vec<_> = wanted.iter().map(|l| shape(l)).collect();
    let rate = |start: usize| looked.iter().zip(&shapes[start..]).map(|(a, b)| score(a, b)).sum::<f64>() / looked.len().max(1) as f64;
    let best = (0..shapes.len()).map(|s| (s, rate(s))).fold((0, 0.0), |best, now| if now.1 > best.1 { now } else { best });
    if best.1 < 0.5 {
        return "`old` is not in the file, nor anything like it.".into();
    }
    let place = &lines[best.0..(best.0 + wanted.len()).min(lines.len())];
    let spaces = place.len() == wanted.len() && place.iter().zip(&wanted).all(|(a, b)| a.split_whitespace().eq(b.split_whitespace()));
    let hint = if spaces { " Only the spaces are different." } else { "" };
    let (from, to) = (best.0.saturating_sub(2), (best.0 + wanted.len() + 2).min(lines.len()));
    let shown: Vec<_> = (from..to).map(|n| format!("{:>6}\t{}", n + 1, text::start(lines[n], 400))).collect();
    format!("`old` is not in the file.{hint} The most similar place is:\n{}\n", shown.join("\n"))
}
/// Which pairs of letters are in a line. Quick to compare.
type Shape = ([u64; 4], u32);
fn shape(line: &str) -> Shape {
    let mut bits = [0u64; 4];
    let letters: Vec<_> = line.bytes().filter(|b| !b.is_ascii_whitespace()).take(300).collect();
    for i in 0..letters.len() {
        let pair = letters[i] as usize * 31 + letters.get(i + 1).copied().unwrap_or(0) as usize * 7;
        bits[pair / 64 % 4] |= 1 << (pair % 64);
    }
    (bits, bits.iter().map(|b| b.count_ones()).sum())
}

/// For screens.
fn show(path: &str, old: &[u8], new: &[u8]) -> Value {
    const MOST: usize = 100_000;
    let (old, new) = (String::from_utf8_lossy(old), String::from_utf8_lossy(new));
    let diff = TextDiff::configure().timeout(Duration::from_millis(500)).diff_lines(&*old, &*new);
    let all = diff.unified_diff().context_radius(3).header(path, path).to_string();
    let part = text::start(&all, MOST);
    json!({ "type": "diff", "path": path, "diff": part, "cut": part.len() < all.len() })
}

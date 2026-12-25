//! Saved prompts.

/// Puts what the user wrote after `/name` into a saved prompt: `$ARGUMENTS` is all of it, `$1`, `$2`, .. single words. If there is neither, it is
/// put below.
pub fn fill(prompt: &str, args: &str) -> String {
    let words = words(args);
    let (mut out, mut rest, mut used) = (String::new(), prompt, false);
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
fn words(text: &str) -> Vec<String> {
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
        fill(prompt, args)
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
}

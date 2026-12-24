//! Places in a list: texts that sort between their neighbours, so moving something changes one row.
//!
//! `a0` is an integer, its first letter says how many digits it has: `a` one, `b` two, and `Z` one below zero,
//! `Y` two. So adding at an end does not make places longer. After it comes a fraction for what is in between.

const DIGITS: &[u8; 62] = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
/// Longer ones only come from thousands of moves to the same spot. Then number the list again with [`spread`].
pub const LONG: usize = 200;

fn digit(c: u8) -> Option<usize> {
    DIGITS.iter().position(|d| *d == c)
}
/// How long the integer is, with its first letter.
fn integer_length(head: u8) -> Option<usize> {
    match head {
        b'a'..=b'z' => Some((head - b'a') as usize + 2),
        b'A'..=b'Z' => Some((b'Z' - head) as usize + 2),
        _ => None,
    }
}
/// Integer and fraction, or `None` if this is no place.
fn parts(place: &str) -> Option<(&str, &str)> {
    if !place.bytes().all(|c| digit(c).is_some()) {
        return None;
    }
    let n = integer_length(*place.as_bytes().first()?)?;
    let (int, fraction) = (place.get(..n)?, place.get(n..)?);
    // Nothing would fit before the lowest one, nor before a fraction that ends with 0.
    let lowest = int.starts_with('A') && int[1..].bytes().all(|c| c == b'0');
    (!lowest && !fraction.ends_with('0')).then_some((int, fraction))
}
pub fn is_place(text: &str) -> bool {
    parts(text).is_some()
}

fn above(int: &str) -> Option<String> {
    let mut b = int.as_bytes().to_vec();
    for c in b[1..].iter_mut().rev() {
        let d = digit(*c)? + 1;
        if d < 62 {
            *c = DIGITS[d];
            return String::from_utf8(b).ok();
        }
        *c = b'0';
    }
    match b[0] {
        b'z' => None,
        b'Z' => Some("a0".into()),
        h => {
            let head = h + 1;
            let n = integer_length(head)?;
            Some(std::iter::once(head as char).chain(std::iter::repeat_n('0', n - 1)).collect())
        }
    }
}
fn below(int: &str) -> Option<String> {
    let mut b = int.as_bytes().to_vec();
    for c in b[1..].iter_mut().rev() {
        let d = digit(*c)?;
        if d > 0 {
            *c = DIGITS[d - 1];
            return String::from_utf8(b).ok();
        }
        *c = b'z';
    }
    match b[0] {
        b'A' => None,
        b'a' => Some("Zz".into()),
        h => {
            let head = h - 1;
            let n = integer_length(head)?;
            Some(std::iter::once(head as char).chain(std::iter::repeat_n('z', n - 1)).collect())
        }
    }
}
/// A fraction between two others. `a` is lower than `b`; without `b` it is only higher than `a`.
fn middle(a: &str, b: Option<&str>) -> String {
    let (mut out, mut a, mut b) = (String::new(), a.as_bytes(), b.map(str::as_bytes));
    loop {
        let low = a.first().and_then(|c| digit(*c)).unwrap_or(0);
        let high = b.map_or(62, |b| b.first().and_then(|c| digit(*c)).unwrap_or(0));
        if high > low + 1 {
            out.push(DIGITS[(low + high) / 2] as char);
            return out;
        }
        if high == low + 1 {
            // `b` with more digits: its first digit alone is lower than it, and higher than `a`.
            if b.is_some_and(|b| b.len() > 1) {
                out.push(DIGITS[high] as char);
                return out;
            }
            b = None;
        }
        out.push(DIGITS[low] as char);
        a = a.get(1..).unwrap_or_default();
        b = b.map(|b| &b[1..]);
    }
}

/// A place after `a` and before `b`. Without one of them, at that end; without both, the first of a list. `None` if
/// `a` is not before `b`, or one of them is no place.
pub fn between(a: Option<&str>, b: Option<&str>) -> Option<String> {
    let place = match (a, b) {
        (None, None) => "a0".into(),
        (None, Some(b)) => {
            let (int, fraction) = parts(b)?;
            match below(int).filter(|l| is_place(l)) {
                _ if !fraction.is_empty() => int.to_string(),
                Some(l) => l,
                None => return None,
            }
        }
        (Some(a), None) => {
            let (int, fraction) = parts(a)?;
            above(int).unwrap_or_else(|| int.to_string() + &middle(fraction, None))
        }
        (Some(a), Some(b)) => {
            let ((ai, af), (bi, bf)) = (parts(a)?, parts(b)?);
            if a >= b {
                return None;
            }
            match above(ai) {
                _ if ai == bi => ai.to_string() + &middle(af, Some(bf)),
                Some(next) if *next < *b => next,
                _ => ai.to_string() + &middle(af, None),
            }
        }
    };
    Some(place)
}

/// Short places for so many rows.
pub fn spread(n: usize) -> Vec<String> {
    let mut all: Vec<String> = Vec::with_capacity(n);
    for _ in 0..n {
        let next = between(all.last().map(String::as_str), None).unwrap_or_default();
        all.push(next);
    }
    all
}

#[cfg(test)]
mod tests {
    use super::*;

    fn put(a: Option<&str>, b: Option<&str>) -> String {
        let p = between(a, b).unwrap_or_else(|| panic!("{a:?} {b:?}"));
        assert!(a.is_none_or(|a| a < &*p) && b.is_none_or(|b| &*p < b) && is_place(&p), "{a:?} < {p} < {b:?}");
        p
    }

    #[test]
    fn at_the_ends_they_stay_short() {
        let (mut first, mut last) = ("a0".to_string(), "a0".to_string());
        for _ in 0..20_000 {
            first = put(None, Some(&first));
            last = put(Some(&last), None);
        }
        assert!(first.len() <= 4 && last.len() <= 4, "{first} {last}");
        let all = spread(5000);
        assert!(all.is_sorted_by(|a, b| a < b) && all.iter().all(|p| is_place(p) && p.len() <= 4));
    }
    /// Ten thousand moves to the same spot work, but someone has to number the list again.
    #[test]
    fn always_the_same_spot() {
        for up in [true, false] {
            let (mut a, mut b) = (put(None, None), put(Some("a0"), None));
            for _ in 0..10_000 {
                let p = put(Some(&a), Some(&b));
                if up { a = p } else { b = p }
            }
            assert!(a.len().max(b.len()) > LONG);
        }
    }
    #[test]
    fn anywhere() {
        let (mut all, mut n) = (vec![put(None, None)], 7usize);
        for _ in 0..5000 {
            n = n.wrapping_mul(1_103_515_245).wrapping_add(12_345) & 0x7fff_ffff;
            let i = (n >> 8) % (all.len() + 1);
            let p = put(i.checked_sub(1).map(|i| &*all[i]), all.get(i).map(|p| &**p));
            all.insert(i, p);
        }
        assert!(all.is_sorted_by(|a, b| a < b) && all.iter().all(|p| p.len() < 20));
    }
    #[test]
    fn what_is_no_place() {
        for wrong in ["", "a", "b0", "a00", "a0V0", "0a", "é0", "a-", "A00000000000000000000000000"] {
            assert!(!is_place(wrong) && between(Some(wrong), None).is_none() && between(None, Some(wrong)).is_none(), "{wrong}");
        }
        assert!(between(Some("a1"), Some("a0")).is_none() && between(Some("a1"), Some("a1")).is_none());
        let lowest = format!("A{}1", "0".repeat(25));
        assert!(is_place(&lowest) && between(None, Some(&lowest)).is_none(), "the end of all places");
        assert_eq!(between(None, Some(&(lowest.clone() + "V"))), Some(lowest), "one more fits");
        let highest = "z".repeat(27);
        assert!(put(Some(&highest), None).len() > 27);
    }
}

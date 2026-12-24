//! Whatever arrives: no panic, no endless work, and nothing dangerous in the result.
//! `ROUNDS=100000 cargo test -p engage-core --test mail_random` looks longer.
use engage_core::{calendar, mail::*};
use std::time::{Duration, Instant};

/// Simple numbers that look random, the same each time.
struct Random(u64);
impl Random {
    fn below(&mut self, n: usize) -> usize {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 % n.max(1) as u64) as usize
    }
    fn of<'a, T: ?Sized>(&mut self, all: &[&'a T]) -> &'a T {
        all[self.below(all.len())]
    }
    /// Takes some of it away, doubles or changes some, and puts in other pieces.
    fn spoil(&mut self, bytes: &mut Vec<u8>, pieces: &[&[u8]]) {
        for _ in 0..self.below(8) + 1 {
            let a = self.below(bytes.len() + 1);
            let b = (a + self.below(60)).min(bytes.len());
            match self.below(6) {
                0 => drop(bytes.drain(a..b)),
                1 => bytes.truncate(a),
                2 => {
                    let part = bytes[a..b].to_vec();
                    let to = self.below(bytes.len() + 1);
                    bytes.splice(to..to, part);
                }
                3 => bytes[a..b].iter_mut().for_each(|x| *x ^= 1 << (a % 8)),
                4 => bytes.insert(a, self.below(256) as u8),
                _ => {
                    let piece = self.of(pieces);
                    bytes.splice(a..a, piece.iter().copied());
                }
            }
        }
    }
}
fn rounds(normal: usize) -> usize {
    std::env::var("ROUNDS").ok().and_then(|r| r.parse().ok()).unwrap_or(normal)
}
fn samples() -> Vec<Vec<u8>> {
    let mut all: Vec<_> = std::fs::read_dir(format!("{}/tests/mail", env!("CARGO_MANIFEST_DIR"))).unwrap().map(|f| f.unwrap().path()).collect();
    all.sort();
    all.iter().map(|f| std::fs::read(f).unwrap()).collect()
}
const PIECES: &[&[u8]] = &[
    b"\r\n\r\n", b"\r\n", b"\n", b"\0", b"=?utf-8?b?", b"=?utf-8?q?=FF=?=", b"?=", b"=", b"=\r\n", b"--", b"\"", b"(", b")", b"<", b">", b";", b":", b",", b"\\", b"\xff\xfe", b"\xf0\x9f\x98", "\u{202e}".as_bytes(), "ß".as_bytes(),
    b"Content-Type: message/rfc822\r\n\r\n", b"Content-Type: multipart/mixed; boundary=\"\"\r\n", b"Content-Type: text/html; charset=utf-7\r\n\r\n", b"Content-Type: text/plain; charset=iso-2022-jp; format=flowed; delsp=yes\r\n\r\n", b"\x1b$B",
    b"Content-Transfer-Encoding: base64\r\n", b"Content-Transfer-Encoding: quoted-printable\r\n", b"Content-Transfer-Encoding: x-uuencode\r\n", b"Content-Disposition: attachment; filename*0*=utf-8''%ff; filename*9999999999=x\r\n", b"Date: Mon, 99 Xyz 99999999 99:99:99 +9999\r\n",
    b"From: ,;:<@>\r\n", b"Authentication-Results: mx.example.com; dmarc=pass header.from=\r\n", b"List-Unsubscribe: <mailto:%ff%00?subject=%>, <https://%zz>\r\n", b"BEGIN:VEVENT\r\n", b"DTSTART:99999999T999999Z\r\n", b"> ", b"From: x\nSent: y\nTo: z\n",
];

#[test]
fn any_bytes_as_mail() {
    let samples = samples();
    let mut r = Random(0x9e37_79b9_7f4a_7c15);
    for i in 0..rounds(20_000) {
        let mut bytes = if i % 8 == 0 { (0..r.below(300)).map(|_| r.below(256) as u8).collect() } else { samples[r.below(samples.len())].clone() };
        r.spoil(&mut bytes, PIECES);
        let start = Instant::now();
        let p = parse(&bytes, "mx.example.com");
        assert!(start.elapsed() < Duration::from_secs(5), "{:?}", String::from_utf8_lossy(&bytes));
        assert_eq!(p, parse(&bytes, "mx.example.com"), "the same each time");
        assert!(!p.header_id.is_empty() && !p.header_id.contains(char::is_whitespace));
        assert!(p.quoted_at.is_none_or(|q| p.text.is_char_boundary(q)));
        assert!(!p.subject.contains(char::is_control) && !p.sender.address.contains(char::is_control) && !p.snippet.contains(['\0', '\n']));
        for a in &p.attachments {
            assert!(!a.name.is_empty() && !a.name.contains(['/', '\\', '\0', '\n']) && !a.name.starts_with('.'), "{:?}", a.name);
            assert_eq!(attachment(&bytes, a.position).unwrap().bytes.len() as u64, a.size);
        }
        attachment(&bytes, r.below(20) as u32);
        if let Some(u) = &p.unsubscribe {
            assert_eq!(u.to_string().parse(), Ok(u.clone()));
        }
        // It can be answered, or there is a reason.
        let text = p.text.get(..500).unwrap_or(&p.text);
        let answer = NewMail {
            header_id: new_header_id(&p.sender.address), sender: Person::new("Ben", "ben@example.com"), recipients: vec![p.sender.clone()], subject: p.subject.clone(), text: Some(text.into()), html: p.html.clone(),
            in_reply_to: Some(p.header_id.clone()), references: p.references.clone(), ..NewMail::default()
        };
        if let Ok(sent) = write(&answer) {
            let back = parse(&sent, "");
            assert_eq!((back.recipients.len(), back.bcc.len(), back.subject, back.attachments.len()), (1, 0, p.subject, 0), "{}", String::from_utf8_lossy(&sent));
        }
    }
}

#[test]
fn any_text() {
    let words = [
        "from:", "before:", "after:", "2026-02-30", "0000-00-00", "+262143-12-31", "\"", "“", "-", "*", " ", "\n", ">", "> ", "On 5 Jan a@b.org wrote:", "From: x", "Sent: y", "To: z", "-----", "Original Message", "Re", "Re:", "[", "2", "]", "：",
        "code", "OTP", "123456", "123-456", "G-", "₹", "ß", "İ", "ẞ", "\u{202e}", "\u{200d}", "@", "+", "00", "9198765", "43210", "\0", "ä", "😀", "https://x.org/", "mailto:", "post:", "%", "%C3", "?subject=", "&", "=", "a", "K7M2QX", ".", ",", "$", "card", "____________________",
    ];
    let mut r = Random(77);
    for _ in 0..rounds(100_000) {
        let text: String = (0..r.below(14)).map(|_| r.of(&words)).collect();
        for zone in ["UTC", "America/Santiago", "", "\0"] {
            let q = search_words(&text, zone);
            assert!(q.fts().is_none_or(|f| f.matches('"').count() % 2 == 0), "{text:?}");
        }
        if let Some(code) = sign_in_code(&text) {
            assert!((4..=8).contains(&code.len()) && code.bytes().all(|b| b.is_ascii_alphanumeric()), "{text:?}");
        }
        let number = plain_number(&text, ["IN", "US", "", "ß"][r.below(4)]);
        assert_eq!(plain_number(&number, ""), number, "{text:?}");
        assert!(quoted_at(&text).is_none_or(|q| q > 0 && text.is_char_boundary(q)), "{text:?}");
        let subject = plain_subject(&text);
        assert_eq!(plain_subject(&subject), subject, "{text:?}");
        assert!(snippet(&text).chars().count() <= 1000);
        from_text(&text);
        if let Ok(u) = text.parse::<Unsubscribe>() {
            assert_eq!(u.to_string().parse(), Ok(u.clone()), "{text:?}");
        }
        let _ = calendar::check_rule(&text);
        calendar::zone(&text);
    }
}

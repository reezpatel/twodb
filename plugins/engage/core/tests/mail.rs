use engage_core::{calendar::{Answer, Method}, mail::*};
use std::time::{Duration, Instant};

/// Time this thread worked, as others may use the computer too.
struct Work(Instant, Option<u64>);
impl Work {
    fn start() -> Work {
        Work(Instant::now(), Self::now())
    }
    fn now() -> Option<u64> {
        std::fs::read_to_string("/proc/thread-self/schedstat").ok()?.split(' ').next()?.parse().ok()
    }
    fn took(&self) -> Duration {
        self.1.zip(Self::now()).map_or(self.0.elapsed(), |(a, b)| Duration::from_nanos(b - a))
    }
}
fn file(name: &str) -> Vec<u8> {
    std::fs::read(format!("{}/tests/mail/{name}.eml", env!("CARGO_MANIFEST_DIR"))).unwrap()
}
fn read(name: &str) -> Parsed {
    parse(&file(name), "mx.example.com")
}
fn names(p: &Parsed) -> Vec<&str> {
    p.attachments.iter().map(|a| a.name.as_str()).collect()
}
fn quick<T>(what: &str, f: impl FnOnce() -> T) -> T {
    let start = Work::start();
    let r = f();
    assert!(start.took() < Duration::from_secs(5), "{what} took {:?}", start.took());
    r
}

#[test]
fn plain_mail() {
    let p = read("plain");
    assert_eq!(p.header_id, "one@example.org");
    assert_eq!(p.sender, Person::new("Asha Rao", "asha@example.org"));
    assert_eq!(p.recipients, [Person::new("Ben", "ben@example.com"), Person::new("Doe, Jo", "jo@example.com")]);
    assert_eq!((&p.cc[0].address[..], &p.reply_to[0].address[..]), ("team@example.com", "replies@example.org"));
    assert_eq!(p.at, Some(1_767_604_500_000));
    assert_eq!(p.text, "Hi Ben,\n\nshall we have lunch on Friday?\n\nAsha");
    assert_eq!(p.snippet, "Hi Ben, shall we have lunch on Friday? Asha");
    assert_eq!((p.html, p.quoted_at, p.cut, p.verified), (None, None, false, Verified::Pass));
    let long = parse(format!("Subject: {}\r\n\r\n", "a ".repeat(700)).as_bytes(), "").subject;
    assert_eq!(long.len(), 999, "at most 1000, with the spaces");
}

#[test]
fn quoted_text() {
    let p = read("gmail_reply");
    assert_eq!(p.sender.name, "Börn Åke");
    assert_eq!((p.in_reply_to, p.references), (vec!["one@example.org".into()], vec!["zero@example.org".to_string(), "one@example.org".into()]));
    assert_eq!(p.text[..p.quoted_at.unwrap()].trim(), "Yes, gladly – at one?");
    assert!(p.text[p.quoted_at.unwrap()..].starts_with("On Mon, Jan 5"));
    assert_eq!(p.snippet, "Yes, gladly – at one?");
    let html = p.html.unwrap();
    let (new, old) = html.split_once("data-quoted").unwrap();
    assert!(new.contains("gladly") && old.contains("On Mon") && old.contains("shall we"), "{html}");

    for (name, new, old) in [("outlook_reply", "Ich komme später.", "Von:"), ("outlook_web_reply", "Looks good.", "From:")] {
        let p = read(name);
        assert_eq!(p.snippet, new);
        assert_eq!(p.text[..p.quoted_at.unwrap()].trim(), new);
        assert!(p.text[p.quoted_at.unwrap()..].starts_with(old), "{}", p.text);
        let html = p.html.unwrap();
        let (before, after) = html.split_once("data-quoted").unwrap();
        assert!(before.contains(new) && after.contains(old), "{html}");
        assert!(!before.contains(old), "{html}");
    }
    let p = read("outlook_reply").html.unwrap();
    assert!(p.contains("margin:0"), "Outlook has no space between lines: {p}");
    assert!(p.split_once("data-quoted").unwrap().1.contains("Yes, gladly"));

    let p = read("apple_reply");
    assert_eq!(p.snippet, "Lovely, thank you!");
    assert!(p.text.starts_with("Lovely, thank you! I will print two of them for the kitchen.\n"), "{}", p.text);
    assert!(p.text[p.quoted_at.unwrap()..].starts_with("> On 5. Jan"));
    // Nobody wants a forwarded mail folded.
    let p = read("forward");
    assert_eq!(p.quoted_at, None);
    assert!(!p.html.unwrap().contains("data-quoted"));
}
#[test]
fn quoted_text_of_plain_mails() {
    let at = |t: &str| quoted_at(t).map(|i| t[i..].lines().next().unwrap().to_string());
    assert_eq!(at("Yes\n\nAm 5. Januar 2026 schrieb Asha <a@x.org>:\n> Hi\n"), Some("Am 5. Januar 2026 schrieb Asha <a@x.org>:".into()));
    assert_eq!(at("Yes\n\n-----Original Message-----\nFrom: x\n"), Some("-----Original Message-----".into()));
    assert_eq!(at("Yes\n\n________________________________\nFrom: x\nSent: y\nTo: z\n\nHi"), Some("________________________________".into()));
    assert_eq!(at("Yes\n> old\n> old"), Some("> old".into()));
    for none in ["", "no quotes", "> only quoted\n", "> a\nmy answer\n> b\nanother", "From: here to there\nis far", "a > b", "Look:\n\n> a quote\n\nNice, or not?"] {
        assert_eq!(at(none), None, "{none:?}");
    }
    let clean_text = |h| clean(h).quoted_at;
    assert_eq!(clean_text("<p>Hi</p><blockquote>a saying</blockquote><p>end</p>"), None);
    assert_eq!(clean_text("<div class=gmail_quote>all of it</div>"), None);
    // The line that introduces it belongs to it, also with something in between.
    let c = clean("<p>new</p><p>On 5 Jan 2026 a@b.org wrote:</p><br> <blockquote type=cite>old</blockquote>");
    assert!(c.html.contains("<p data-quoted=\"\">On 5") && c.text[c.quoted_at.unwrap()..].starts_with("On 5 Jan"), "{c:?}");
    // The user wrote below.
    assert_eq!(clean_text("<blockquote type=cite>old</blockquote><p>new</p>"), None);
    assert!(clean("<blockquote type=cite>old</blockquote><p>new</p>").html.contains("data-quoted"));
}

#[test]
fn newsletter() {
    let p = read("newsletter");
    assert_eq!(p.subject, "20% off – only today");
    assert_eq!(p.sender.name, "Shop, Inc.");
    assert_eq!(p.unsubscribe.as_ref().unwrap().to_string(), "post:https://shop.example.net/leave?u=1&t=abc");
    // Signed, but by somebody else.
    assert_eq!(p.verified, Verified::Unknown);
    assert_eq!(p.pictures, ["https://img.example.net/hero.jpg", "http://track.example.net/open.gif?u=1"]);
    assert_eq!(p.snippet, "Everything for the kitchen 20% off You get this mail because you like pans.");
    assert_eq!(p.text, "20% off\n\nYou get this mail because you like pans.");
    let h = p.html.unwrap();
    for kept in [
        r##"bgcolor="#f4f4f4""##, r#"cellpadding="0""#, "border-collapse:collapse", "background:#ffcc00", "font-family:Arial,'Helvetica Neue',sans-serif",
        r#"href="https://shop.example.net/?a=1&amp;b=2""#, r#"data-src="https://img.example.net/hero.jpg""#, "font-size:24px", r#"alt="Pans""#, "display:none",
    ] {
        assert!(h.contains(kept), "{kept} is missing in {h}");
    }
    for gone in [" src=", "onclick", "url(", "background=", "<style", "Offer"] {
        assert!(!h.contains(gone), "{gone} is in {h}");
    }
}

#[test]
fn files() {
    let bytes = file("inline_picture");
    let p = parse(&bytes, "");
    assert_eq!(names(&p), ["plan.png", "Résumé 2026.pdf", "_.._etc_passgpj.exe"]);
    assert_eq!(p.attachments.iter().map(|a| a.inline).collect::<Vec<_>>(), [true, false, false]);
    assert_eq!(p.attachments[0].content_id.as_deref(), Some("plan@x"));
    assert_eq!(p.attachments[1].kind, "application/pdf");
    for a in &p.attachments {
        let f = attachment(&bytes, a.position).unwrap();
        assert_eq!((f.bytes.len() as u64, &f.name, &f.kind), (a.size, &a.name, &a.kind));
    }
    assert!(attachment(&bytes, p.attachments[0].position).unwrap().bytes.starts_with(b"\x89PNG"));
    assert_eq!(attachment(&bytes, p.attachments[1].position).unwrap().bytes, b"%PDF-1.4 not a real one");
    assert_eq!((attachment(&bytes, 0), attachment(&bytes, 9999), attachment(b"", 0).map(|f| f.bytes.len())), (None, None, attachment(b"", 0).map(|_| 0)));

    assert_eq!(names(&read("winmail")), ["winmail.dat"]);
    let p = read("nested_mail");
    assert_eq!((names(&p), &p.text[..], &p.header_id[..]), (vec!["message.eml"], "outer text", "outer@example.org"));
    let inner = attachment(&file("nested_mail"), p.attachments[0].position).unwrap();
    assert_eq!(names(&parse(&inner.bytes, "")), ["inner.pdf"]);
    assert_eq!(names(&read("unix_lines")), ["a.log"]);
}

#[test]
fn odd_mails() {
    assert_eq!(read("wrong_charset").text, "Schöne Grüße aus Köln € 5");
    assert_eq!(read("no_charset").text, "café “quoted”");
    let p = read("japanese");
    assert_eq!((&p.sender.name[..], &p.subject[..], &p.text[..]), ("山田", "会議のお知らせ", "明日の会議"));
    assert_eq!(read("chinese_html").text, "你好，世界");
    let p = read("broken_base64");
    assert!(p.text.starts_with("Hello"), "{}", p.text);
    assert_eq!(names(&p), ["a.zip"]);
    assert!(read("broken_parts").text.starts_with("This is only seen"));
    assert_eq!(read("flowed").text, "This is one long line that a program has broken into two.\n>not quoted\n>> old text that goes on\n> newer\n-- \nAnn");
    let p = read("only_headers");
    assert_eq!((&p.subject[..], &p.text[..], p.attachments.len()), ("nothing else", "", 0));
    let p = read("empty");
    assert!(!p.header_id.is_empty() && p.attachments.is_empty() && p.at.is_none());
    // The same mail that came another way.
    let a = file("no_id");
    let b = String::from_utf8(a.clone()).unwrap().replace("from one by two", "from three by four");
    assert_ne!(a, b.as_bytes());
    assert_eq!(parse(&a, "").header_id, parse(b.as_bytes(), "").header_id);
    assert_ne!(parse(&a, "").header_id, parse(b.replace("done", "ready").as_bytes(), "").header_id);
}

#[test]
fn never_too_much() {
    let head = "Message-ID: <x@y>\r\nFrom: a@example.org\r\nSubject: big\r\n";
    let long = format!("{head}Content-Type: text/plain; charset=utf-8\r\n\r\n{}", "ä word ".repeat(400_000));
    let p = quick("long text", || parse(long.as_bytes(), ""));
    assert!(p.cut && p.text.len() <= 1_000_000 && p.text.len() > 999_000 && !p.text.contains('\u{fffd}'));
    let just = format!("{head}\r\n{}", "a".repeat(900_000));
    assert!(!parse(just.as_bytes(), "").cut);
    let html = format!("{head}Content-Type: text/html\r\n\r\n{}", "<p>some text</p>".repeat(100_000));
    let p = quick("long html", || parse(html.as_bytes(), ""));
    assert!(p.cut && p.html.unwrap().len() < 1_100_000 && p.text.len() > 100_000);

    let headers = format!("{head}{}\r\nhello", "X-A: b\r\n".repeat(500_000));
    quick("many headers", || parse(headers.as_bytes(), ""));
    let people = format!("{head}To: {}\r\n\r\nhello", "a@b.org, ".repeat(300_000));
    assert!(quick("many people", || parse(people.as_bytes(), "")).recipients.len() <= 1000);
    let refs = format!("{head}References: {}\r\n\r\nhello", (0..5000).map(|i| format!("<{i}@x> ")).collect::<String>());
    let p = quick("many references", || parse(refs.as_bytes(), ""));
    assert_eq!((p.references.len(), &p.references[0][..], &p.references[99][..]), (100, "0@x", "4999@x"));
    let mut deep = head.to_string();
    (0..20_000).for_each(|i| deep += &format!("Content-Type: multipart/mixed; boundary=b{i}\r\n\r\n--b{i}\r\n"));
    quick("deep parts", || parse(deep.as_bytes(), ""));
    let mut deep = head.to_string();
    (0..20_000).for_each(|_| deep += "Content-Type: message/rfc822\r\n\r\n");
    quick("deep mails", || parse(deep.as_bytes(), ""));
    let many = format!("{head}Content-Type: multipart/mixed; boundary=b\r\n\r\n{}", "--b\r\nContent-Type: a/b\r\n\r\nx\r\n".repeat(100_000));
    let p = quick("many parts", || parse(many.as_bytes(), ""));
    assert!(p.attachments.len() <= 500 && p.cut);
    let results = format!("Authentication-Results: mx.example.com{}\r\n{head}\r\n", "; dkim=pass ((((".repeat(100_000));
    quick("results", || parse(results.as_bytes(), "mx.example.com"));
}

#[test]
fn who_sent_it() {
    // A second sender, or results the sender wrote below the real ones.
    assert_eq!(read("two_senders").verified, Verified::Fail);
    assert_eq!(read("forged_results").verified, Verified::Fail);
    let check = |results: &str, from: &str, server: &str| parse(format!("Authentication-Results: {results}\r\nFrom: {from}\r\n\r\n").as_bytes(), server).verified;
    let one = |results: &str| check(&format!("mx.google.com; {results}"), "Asha <asha@example.org>", "mx.google.com");
    use Verified::{Fail, Pass, Unknown};
    for (results, wanted) in [
        ("dmarc=pass (p=NONE sp=NONE) header.from=example.org", Pass),
        ("dmarc=pass header.from=other.org", Fail),
        ("dmarc=fail header.from=example.org; dkim=pass header.d=example.org", Fail),
        ("dmarc=none; dkim=pass header.i=@example.org", Pass),
        ("dkim=pass header.d=other.org", Unknown),
        ("dkim=pass header.d=evil.example.org", Unknown),
        ("dkim=pass header.d=org.", Unknown),
        ("dkim=fail header.d=example.org; spf=pass smtp.mailfrom=bounce@example.org", Pass),
        ("spf=fail smtp.mailfrom=example.org", Fail),
        ("spf=softfail smtp.mailfrom=example.org", Unknown),
        ("dkim=pass header.d=list.org; spf=fail smtp.mailfrom=example.org", Unknown),
        ("dmarc=temperror", Unknown),
        // What a sender can put into the local part or a comment.
        ("spf=none (dmarc=pass header.from=example.org)", Unknown),
        ("spf=fail smtp.mailfrom=\"x; dmarc=pass header.from=example.org; \"@evil.org", Fail),
        ("none", Unknown),
    ] {
        assert_eq!(one(results), wanted, "{results}");
    }
    let good = "dmarc=pass header.from=example.org";
    assert_eq!(check(&format!("evil.org; {good}"), "asha@example.org", "mx.google.com"), Unknown);
    assert_eq!(check(&format!("notmx.google.com; {good}"), "asha@example.org", "mx.google.com"), Unknown);
    assert_eq!(check(&format!("mx7.messagingengine.com 1; {good}"), "asha@example.org", "messagingengine.com"), Pass);
    assert_eq!(check(&format!("mx.google.com; {good}"), "asha@example.org", ""), Unknown);
    assert_eq!(check(&format!("mx.google.com; {good}"), "a@example.org, b@other.org", "mx.google.com"), Fail);
    assert_eq!(check("mx.google.com; dkim=pass header.d=example.org", "asha@mail.example.org", "mx.google.com"), Pass);
}

#[test]
fn leaving_a_list() {
    let u = |list: &str, post: &str| {
        let u = parse(format!("List-Unsubscribe: {list}\r\nList-Unsubscribe-Post: {post}\r\nFrom: a@b.c\r\n\r\n").as_bytes(), "").unsubscribe;
        if let Some(u) = &u {
            assert_eq!(u.to_string().parse(), Ok(u.clone()), "it is saved as text");
        }
        u.map(|u| u.to_string())
    };
    let both = "<https://x.org/a?b=1>, <mailto:leave@x.org?subject=a%20b+c>";
    assert_eq!(u(both, "List-Unsubscribe=One-Click").as_deref(), Some("post:https://x.org/a?b=1"));
    assert_eq!(u(both, "").as_deref(), Some("mailto:leave@x.org?subject=a%20b%2Bc"));
    assert_eq!(u("<http://x.org/a>", "List-Unsubscribe=One-Click").as_deref(), Some("http://x.org/a"));
    for bad in ["", "<javascript:alert(1)>", "https://x.org", "<ftp://x>", "<mailto:>", "<mailto:a%20b@c>", "<file:///etc/passwd>", "<", "<<>>"] {
        assert_eq!(u(bad, "List-Unsubscribe=One-Click"), None, "{bad}");
    }
    let m = Mailto::parse("mailto:leave@x.org,other@x.org?bcc=me@x.org&subject=a%0d%0aBcc:%20x@y.z&body=l1%0Al2").unwrap();
    assert_eq!(m, Mailto { address: "leave@x.org".into(), subject: "a Bcc: x@y.z".into(), body: "l1\nl2".into() });
    let mail = unsubscribe_mail(&m, &Person::new("Ben", "ben@example.com"), 0);
    let p = parse(&write(&mail).unwrap(), "");
    assert_eq!((p.recipients.len(), &p.recipients[0].address[..], &p.subject[..], &p.text[..]), (1, "leave@x.org", "a Bcc: x@y.z", "l1\nl2"));
    assert!(p.header_id.ends_with("@example.com") && p.header_id.len() > 30);
}

#[test]
fn invitations() {
    let p = read("invitation");
    let i = p.invitation.unwrap();
    assert_eq!((i.method, i.sequence, i.events.len()), (Method::Request, 2, 1));
    let e = &i.events[0];
    assert_eq!((&e.uid[..], &e.title[..], e.starts_at), ("lunch-1@google.com", "Lunch", 1_767_960_000_000));
    assert_eq!(e.link.as_deref(), Some("https://meet.google.com/abc-defg-hij"));
    assert_eq!((e.guests[0].answer, &e.guests[0].person.name[..]), (Answer::Waiting, ""));
    assert_eq!(p.attachments.iter().map(|a| &a.name[..]).collect::<Vec<_>>(), ["invite.ics"]);
}

fn mail() -> NewMail {
    NewMail {
        header_id: "new-1@example.com".into(),
        at: 1_767_604_500_000,
        sender: Person::new("Bjørn \"B\" Åke, Dr.", "ben@example.com"),
        recipients: vec![Person::new("山田", "yamada@example.jp")],
        subject: "Grüße – 会議 ".repeat(12),
        ..NewMail::default()
    }
}
#[test]
fn writing() {
    let pdf: Vec<u8> = (0..=255).cycle().take(5000).collect();
    let text_file = b"a\nb\r\nc\rFrom x\n.\n".to_vec();
    let m = NewMail {
        cc: vec![Person::new("", "team@bücher.example")],
        reply_to: vec![Person::new("", "answers@example.com")],
        html: Some(r#"<p>Hello <b>you</b> &amp; me<script>x()</script></p><p><img src="cid:pic@1"><a href="https://x.org/a">here</a></p>"#.into()),
        in_reply_to: Some("two@mail.gmail.com".into()),
        references: vec!["one@x".into(), "two@mail.gmail.com".into()],
        files: vec![
            NewFile { name: "pic.png".into(), kind: "image/png".into(), bytes: vec![1, 2, 3], content_id: Some("pic@1".into()) },
            NewFile { name: "Übersicht \"2026\"; final.pdf".into(), kind: "application/pdf".into(), bytes: pdf.clone(), content_id: None },
            NewFile { name: "a.txt".into(), kind: "text/plain".into(), bytes: text_file.clone(), content_id: None },
            NewFile { name: "".into(), kind: "message/rfc822\r\nX: y".into(), bytes: vec![], content_id: None },
        ],
        ..mail()
    };
    let bytes = write(&m).unwrap();
    let raw = String::from_utf8(bytes.clone()).expect("only ASCII");
    assert!(raw.is_ascii() && raw.split("\r\n").all(|l| l.len() <= 998 && !l.contains(['\r', '\n'])));
    let p = parse(&bytes, "");
    assert_eq!((&p.header_id, p.at, &p.sender), (&m.header_id, Some(m.at), &m.sender));
    assert_eq!((&p.recipients, &p.cc[0].address[..], &p.reply_to), (&m.recipients, "team@xn--bcher-kva.example", &m.reply_to));
    assert_eq!(p.subject, m.subject.trim());
    assert_eq!((&p.in_reply_to[..], &p.references[..]), (&["two@mail.gmail.com".to_string()][..], &["one@x".to_string(), "two@mail.gmail.com".into()][..]));
    assert_eq!(p.text, "Hello you & me\n\nhere (https://x.org/a)");
    let html = p.html.unwrap();
    assert!(html.contains("<b>you</b>") && html.contains(r#"data-src="cid:pic@1""#) && !html.contains("x()"), "{html}");
    assert_eq!(p.attachments.iter().map(|a| (&a.name[..], a.inline)).collect::<Vec<_>>(), [("pic.png", true), ("Übersicht _2026__ final.pdf".replace("__", "_;").as_str(), false), ("a.txt", false), ("file", false)]);
    assert_eq!(attachment(&bytes, p.attachments[1].position).unwrap().bytes, pdf);
    assert_eq!(attachment(&bytes, p.attachments[2].position).unwrap().bytes, text_file);
    assert_eq!(p.attachments[3].kind, "application/octet-stream");
    // Only text: one simple part.
    let p = write(&NewMail { text: Some("one\ntwo ä\n.\nFrom here".into()), ..mail() }).unwrap();
    assert_eq!(parse(&p, "").text, "one\ntwo ä\n.\nFrom here");
    assert!(parse(&write(&mail()).unwrap(), "").text.is_empty());
}
#[test]
fn nothing_can_be_smuggled_in() {
    let evil = "x\r\nBcc: spy@evil.org\r\n\r\nbody\u{2028}\0";
    let m = NewMail {
        sender: Person::new(evil, "ben@example.com"),
        recipients: vec![Person::new(evil, "a@b.org")],
        subject: evil.into(),
        text: Some("the text".into()),
        in_reply_to: Some("a@b>\r\nBcc: spy@evil.org".into()),
        references: vec![evil.into()],
        files: vec![NewFile { name: evil.into(), kind: evil.into(), bytes: vec![1], content_id: Some(evil.into()) }],
        calendar: Some(CalendarPart { method: evil.into(), text: "BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n".into() }),
        ..mail()
    };
    let bytes = write(&m).unwrap();
    let raw = String::from_utf8(bytes.clone()).unwrap();
    assert!(!raw.lines().any(|l| l.to_ascii_lowercase().starts_with("bcc")), "{raw}");
    assert_eq!(parse(&bytes, "").text, "the text");
    for bad in ["", "a", "a@", "@b.org", "a@b.org\r\nBcc: x@y.z", "a@b.org>", "a b@c.org", "a@b.org,c@d.org", "a@b/c", "a@[127.0.0.1]", "a@127.0.0.1", "ä@b.org", "a@b.org\0"] {
        let m = NewMail { recipients: vec![Person::new("", bad)], ..mail() };
        assert!(matches!(write(&m), Err(WriteError::Address(_))), "{bad:?}");
    }
    assert_eq!(write(&NewMail { recipients: vec![], ..mail() }), Err(WriteError::NoRecipient));
    // Everybody is hidden: the mail says only that.
    let quiet = String::from_utf8(write(&NewMail { recipients: vec![], cc: vec![], hidden_only: true, ..mail() }).unwrap()).unwrap();
    assert!(quiet.contains("To: undisclosed-recipients:;\r\n"), "{quiet}");
    assert!(parse(quiet.as_bytes(), "").recipients.is_empty());
    assert!(["a@b.example", "a.b+c@d.example"].iter().all(|a| engage_core::mail::is_address(a)) && !["", "a", "a@", "a@b\nc", "a b@c.example"].iter().any(|a| engage_core::mail::is_address(a)));
    for bad in ["", "a", "a@b\r\nx: y", "a@b c"] {
        assert_eq!(write(&NewMail { header_id: bad.into(), ..mail() }), Err(WriteError::HeaderId));
    }
    assert_ne!(new_header_id("a@b.org"), new_header_id("a@b.org"));
}
#[test]
fn text_that_looks_encoded() {
    let odd = "What does =?utf-8?B?SGk=?= mean?";
    let m = NewMail { subject: odd.into(), sender: Person::new(odd, "ben@example.com"), ..mail() };
    let p = parse(&write(&m).unwrap(), "");
    assert_eq!((&p.subject[..], &p.sender), (odd, &m.sender));
}
#[test]
fn an_answer_to_an_invitation() {
    use engage_core::calendar::reply;
    let i = read("invitation").invitation.unwrap();
    let me = Person::new("Ben", "ben@example.com");
    let text = reply(&i.events[0], &me, Answer::Maybe, Some("Perhaps; later"), i.sequence, 1_767_604_500_000);
    let organizer = i.events[0].organizer.clone().unwrap();
    let m = NewMail { recipients: vec![organizer], text: Some("Ben: maybe".into()), calendar: Some(CalendarPart { method: "REPLY".into(), text }), ..mail() };
    let bytes = write(&m).unwrap();
    assert!(String::from_utf8_lossy(&bytes).replace("\r\n ", " ").to_lowercase().contains("text/calendar; charset=\"utf-8\"; method=\"reply\""), "{}", String::from_utf8_lossy(&bytes));
    let r = parse(&bytes, "").invitation.unwrap();
    assert_eq!((r.method, r.sequence, &r.note[..], &r.events[0].uid[..]), (Method::Reply, 2, "Perhaps; later", "lunch-1@google.com"));
    assert_eq!((r.events[0].guests.len(), r.events[0].guests[0].answer, &r.events[0].guests[0].person), (1, Answer::Maybe, &me));
}

/// Conversations as a program would have them.
#[derive(Default)]
struct Known {
    ids: Vec<(String, u32)>,
    mails: Vec<(String, Near<u32>)>,
    next: u32,
}
impl Threads for Known {
    type Id = u32;
    type Error = std::convert::Infallible;
    fn with_ids(&mut self, ids: &[&str]) -> Result<Vec<(String, u32)>, Self::Error> {
        Ok(self.ids.iter().filter(|(i, _)| ids.contains(&i.as_str())).cloned().collect())
    }
    fn with_subject(&mut self, subject: &str, from: i64, until: i64) -> Result<Vec<Near<u32>>, Self::Error> {
        Ok(self.mails.iter().filter(|(s, n)| s == subject && (from..=until).contains(&n.at)).map(|(_, n)| n.clone()).collect())
    }
}
impl Known {
    /// Gives the conversation, and those that joined it.
    fn add(&mut self, id: &str, refs: &[&str], subject: &str, people: &[&str], day: i64) -> (u32, Vec<u32>) {
        let people: Vec<_> = people.iter().map(|a| Person::new("", *a)).collect();
        let refs: Vec<_> = refs.iter().map(|r| r.to_string()).collect();
        let at = day * 86_400_000;
        let head = Head { header_id: id, in_reply_to: &refs[refs.len().saturating_sub(1)..], references: &refs, subject, people: people.iter().collect(), at };
        let Ok(p) = place(&head, self);
        let thread = p.thread.unwrap_or_else(|| {
            self.next += 1;
            self.next
        });
        for (_, t) in self.ids.iter_mut().filter(|(_, t)| p.joins.contains(t)) {
            *t = thread;
        }
        self.mails.iter_mut().filter(|(_, n)| p.joins.contains(&n.thread)).for_each(|(_, n)| n.thread = thread);
        self.ids.extend(p.remember.into_iter().map(|i| (i, thread)));
        self.mails.push((plain_subject(subject), Near { thread, at, people }));
        (thread, p.joins)
    }
}
#[test]
fn conversations() {
    let ab = &["a@x.org", "B@x.org"][..];
    let mut k = Known::default();
    assert_eq!(k.add("1", &[], "Lunch", ab, 0), (1, vec![]));
    assert_eq!(k.add("2", &["1"], "Another subject", &["c@x.org"], 90), (1, vec![]));
    assert_eq!(k.add("3", &[], "AW: Re[2]: lunch ", &["b@x.org", "a@x.org"], 29), (1, vec![]), "the same subject and people");
    assert_eq!(k.add("4", &[], "Re: Lunch", &["a@x.org", "c@x.org"], 1).0, 2, "other people");
    assert_eq!(k.add("5", &[], "Lunch", ab, 61).0, 3, "too long after");
    assert_eq!(k.add("6", &[], "Dinner", ab, 1).0, 4);
    assert_eq!((k.add("7", &[], "", ab, 1).0, k.add("8", &[], "Re:", ab, 1).0), (5, 6), "no subject says nothing");
    // Old mail comes from new to old.
    let mut k = Known::default();
    assert_eq!(k.add("3", &["1", "2"], "x", ab, 3).0, 1);
    assert_eq!(k.add("1", &[], "x1", ab, 1).0, 1);
    assert_eq!(k.add("2", &["1"], "x2", ab, 2).0, 1);
    // One mail that knows both.
    let mut k = Known::default();
    k.add("a", &[], "one", ab, 1);
    k.add("b", &[], "two", ab, 1);
    assert_eq!(k.add("c", &["a", "b"], "two", ab, 2), (2, vec![1]), "what it answers counts most");
    assert_eq!(k.add("d", &["a"], "one", ab, 2), (2, vec![]));

    for (s, plain) in [("Re: Fwd: AW: SV: Hello  World", "hello world"), ("RE:RE: x", "x"), ("Note: x", "note: x"), ("回复：你好", "你好"), ("Re", "re"), ("Re (3): x", "x"), ("", "")] {
        assert_eq!(plain_subject(s), plain);
    }
}

#[test]
fn words_for_searching() {
    let q = search_words(r#"from:asha has:file before:2026-01-31 "exact words" Büro -spam label:"To do" in:trash from:bob@x.org"#, "Asia/Kolkata");
    let word = |t: &str, exact, not| Word { text: t.into(), exact, not };
    assert_eq!(q.words, [word("exact words", true, false), word("Büro", false, false), word("spam", false, true)]);
    assert_eq!((&q.from[..], q.has_file, &q.label[..], q.place.as_deref()), (&["asha".to_string(), "bob@x.org".into()][..], true, &["To do".to_string()][..], Some("trash")));
    assert_eq!(q.before, Some(1_769_797_800_000), "midnight in India");
    assert_eq!(q.fts().unwrap(), r#"("exact words" AND "Büro"*) NOT ("spam"*)"#);
    let words = |s: &str| search_words(s, "UTC").words.into_iter().map(|w| w.text).collect::<Vec<_>>();
    assert_eq!(words("before:yesterday http://x.org re:this from: -"), ["before:yesterday", "http://x.org", "re:this", "from:", "-"]);
    assert_eq!(words("\"never closed"), ["never closed"]);
    let q = search_words("after:2026-01-10 after:2026-01-05 before:2026/02/01 before:2026.03.01", "UTC");
    assert_eq!((q.after, q.before), (Some(1_768_003_200_000), Some(1_769_904_000_000)));
    assert_eq!(search_words("a\"b* OR NEAR(", "UTC").fts().unwrap(), r#""a""b*"* AND "OR"* AND "NEAR("*"#);
    assert_eq!((search_words("  ", "UTC").is_empty(), search_words("- *", "UTC").fts(), search_words("-a", "UTC").fts()), (true, None, None));
}

#[test]
fn rules() {
    let asha = Person::new("Asha Rao", "asha@Example.org");
    let ben = Person::new("", "ben@example.com");
    let m = RuleMail { sender: Some(&asha), recipients: vec![&ben], subject: "Your INVOICE", text: "Thank you", files: vec!["Bill.PDF"] };
    let fits = |field, has: &str| matches(&[Condition { field, has: has.into() }], &m);
    use Field::*;
    assert!(fits(From, "asha") && fits(From, "ASHA@example.org") && fits(From, "@example.org") && fits(To, "ben@example.com") && fits(Subject, "invoice"));
    assert!(fits(Text, "thank") && fits(HasFile, "") && fits(HasFile, ".pdf"));
    assert!(!fits(From, "ben") && !fits(From, "a@example.org") && !fits(From, "@ample.org") && !fits(To, "asha") && !fits(HasFile, ".doc") && !fits(Subject, "") && !fits(From, " "));
    assert!(!matches(&[], &m), "a rule without conditions");
    let both = |has: &str| matches(&[Condition { field: From, has: "asha".into() }, Condition { field: Subject, has: has.into() }], &m);
    assert!(both("invoice") && !both("offer"));
}

#[test]
fn codes_in_sms() {
    for (sms, code) in [
        ("Your verification code is 123456.", "123456"),
        ("G-482913 is your Google verification code.", "482913"),
        ("FB-12345 is your Facebook confirmation code", "12345"),
        ("Your code: 123-456", "123456"),
        ("123 456 is your Instagram code", "123456"),
        ("482913 is the OTP for your txn of Rs.5000 at SHOP on card ending 4321. Valid for 10 min. Call 18001234", "482913"),
        ("OTP for transaction of INR 2,500.00 is 7391. Do not share.", "7391"),
        ("Dein Bestätigungscode lautet 55012", "55012"),
        ("您的验证码是 839201，5分钟内有效", "839201"),
        ("Use code K7M2QX to sign in", "K7M2QX"),
        ("<#> Your WhatsApp code: 123-456\nDon't share\n4sgLq1p5sV6", "123456"),
        ("Your code is 1234\n\n@example.org #1234", "1234"),
    ] {
        assert_eq!(sign_in_code(sms).as_deref(), Some(code), "{sms}");
    }
    for none in [
        "Lunch at 1230?", "Your order 123456 has been sent", "", "Rs.5000 paid from A/c XX4321. Not you? Call 18001234", "Use code SAVE to get 20% off",
        "Password changed on 12/05/2026", "Code of conduct, page 12", "The PIN of card XX-4321 was changed", "Your code for order-123456", "Your PIN was changed. Call +4915112345678", "Login: https://x.org/123456",
    ] {
        assert_eq!(sign_in_code(none), None, "{none}");
    }
}
#[test]
fn phone_numbers() {
    for (n, country, plain) in [
        ("+91 98765 43210", "", "+919876543210"),
        ("098765-43210", "IN", "+919876543210"),
        ("9876543210", "in", "+919876543210"),
        ("0091 98765 43210", "IN", "+919876543210"),
        ("(415) 555-2671", "US", "+14155552671"),
        ("+39 06 6982", "", "+39066982"),
        ("57575", "IN", "57575"),
        ("ax-hdfcbk", "IN", "AX-HDFCBK"),
        ("9876543210", "", "9876543210"),
        ("", "IN", ""),
        // Letters that grow when they are made large.
        (&"ŉ".repeat(60), "", &"ʼN".repeat(30)),
    ] {
        assert_eq!(plain_number(n, country), plain, "{n}");
    }
}

/// `cargo test -p engage-core --release --test mail speed -- --ignored --nocapture`
#[test]
#[ignore = "only measures"]
fn speed() {
    let mut big = String::from("Message-ID: <a@b>\r\nFrom: a@b.org\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<html><body><table>");
    let row = r#"<tr><td style="padding:20px;font-family:Arial,sans-serif;color:#333333"><a href="https://shop.example.net/p?a=1&amp;b=2"><img src="https://img.example.net/1.jpg" width="100" style="display:block;border:0"></a><p style="margin:0 0 10px">Some words about it</p></td></tr>"#;
    (0..300).for_each(|_| big += row);
    big += "</table></body></html>";
    for (name, bytes) in ["plain", "gmail_reply", "outlook_reply", "newsletter", "inline_picture", "invitation"].map(|n| (n, file(n))).into_iter().chain([("large newsletter", big.into_bytes())]) {
        let start = Work::start();
        let mut n = 0;
        while start.took() < Duration::from_millis(700) {
            std::hint::black_box(parse(&bytes, "mx.example.com"));
            n += 1;
        }
        println!("{name:18} {:7.1} KB {:9.1} µs", bytes.len() as f64 / 1000.0, start.took().as_micros() as f64 / f64::from(n));
    }
}

/// A mail with these parts.
fn parts(kind: &str, parts: &[&str]) -> Parsed {
    let parts: String = parts.iter().map(|p| format!("--b\n{p}\n")).collect();
    parse(format!("From: a@b.org\nContent-Type: multipart/{kind}; boundary=b\n\n{parts}--b--\n").replace('\n', "\r\n").as_bytes(), "")
}
#[test]
fn kinds_and_names_of_files() {
    let one = |head: &str| {
        let p = parts("mixed", &["\ntext", &format!("{head}Content-Disposition: attachment\n\nx")]);
        assert_eq!((&p.text[..], p.attachments.len()), ("text", 1), "{head}");
        (p.attachments[0].kind.clone(), p.attachments[0].name.clone())
    };
    for (kind, name) in [
        ("application/ms-tnef", "winmail.dat"), ("application/vnd.ms-tnef", "winmail.dat"), ("application/pdf", "file.pdf"), ("image/gif", "image.gif"), ("image/jpeg", "image.jpg"), ("image/jpg", "image.jpg"), ("image/png", "image.png"), ("text/calendar", "invite.ics"),
        ("application/ics", "invite.ics"), ("text/html", "file.html"), ("text/plain", "file.txt"), ("application/x-a.b+c", "file"),
    ] {
        assert_eq!(one(&format!("Content-Type: {kind}\n")), (kind.to_string(), name.to_string()));
    }
    assert_eq!(one(""), ("text/plain".into(), "file.txt".into()));
    let long = "a".repeat(100);
    for odd in ["a", "a/", "a/b c", "ä/b", &format!("a/{long}"), &format!("{long}/b")] {
        assert_eq!(one(&format!("Content-Type: {odd}\n")).0, "application/octet-stream", "{odd}");
    }
    assert_eq!(one(&format!("Content-Type: a/{}\n", &long[1..])).0.len(), 101);
    let digest = parts("digest", &["\nFrom: x@y.z\nSubject: one\n\nhello"]);
    assert_eq!(digest.attachments.iter().map(|a| (&a.kind[..], &a.name[..])).collect::<Vec<_>>(), [("message/rfc822", "message.eml")]);
}
#[test]
fn which_parts_are_files() {
    assert_eq!(names(&read("broken_parts")), [""; 0]);
    let p = parts("mixed", &["\none", "Content-Type: text/plain\n\n", "Content-Type: text/plain\n\ntwo"]);
    assert_eq!((&p.text[..], p.attachments.len()), ("one\ntwo", 0));
    let event = |uid: &str| format!("BEGIN:VCALENDAR\nMETHOD:REQUEST\nBEGIN:VEVENT\nUID:{uid}\nDTSTART:20260101T100000Z\nEND:VEVENT\nEND:VCALENDAR");
    // The first one counts, by its kind only. With a name it is a file too.
    let p = parts("mixed", &["\ntext", &format!("Content-Type: application/x-a\n\n{}", event("x")), &format!("Content-Type: text/calendar\n\n{}", event("a")), &format!("Content-Type: application/ics; name=b.ics\n\n{}", event("b"))]);
    assert_eq!((&p.invitation.as_ref().unwrap().events[0].uid[..], names(&p)), ("a", vec!["file", "b.ics"]));
    // One without an event is an ordinary file.
    let p = parts("mixed", &["\ntext", "Content-Type: text/calendar\n\nnothing"]);
    assert_eq!((p.invitation, p.attachments.len()), (None, 1));
    let p = parts("mixed", &["\ntext", "Content-Type: application/pgp-signature; name=signature.asc\n\nx"]);
    assert!(p.attachments.is_empty());
}
#[test]
fn people_and_ids() {
    let p = |head: &str| parse(format!("{head}\r\n\r\ntext").as_bytes(), "");
    let m = p("From: a@b.org\r\nTo: undisclosed-recipients:;\r\nBcc: Me <me@b.org>\r\nReply-To: Only a name <>");
    assert_eq!((m.recipients.len(), m.bcc), (0, vec![Person::new("Me", "me@b.org")]));
    assert_eq!(m.reply_to, [Person::new("Only a name", "")]);
    for (id, ok) in [("<a@b>".to_string(), true), (format!("<{}@b>", "a".repeat(898)), true), (format!("<{}@b>", "a".repeat(899)), false)] {
        assert_eq!(!p(&format!("Message-ID: {id}")).header_id.ends_with("@without-id.invalid"), ok, "{id}");
    }
    let refs = |n: usize| p(&format!("References: {}", (0..n).map(|i| format!("<{i}@x> ")).collect::<String>())).references;
    assert_eq!((refs(100).len(), &refs(100)[1][..], refs(101).len(), &refs(101)[1][..]), (100, "1@x", 100, "2@x"));
}
#[test]
fn character_sets() {
    let t = |kind: &str, body: &[u8]| parse(&[format!("From: a@b.org\r\nContent-Type: {kind}\r\nContent-Transfer-Encoding: 8bit\r\n\r\n").as_bytes(), body].concat(), "");
    let utf8 = |s: &str| s.as_bytes().to_vec();
    for (kind, body, wanted) in [
        ("text/plain; charset=us-ascii", utf8("Größe"), "Größe"), ("text/plain; charset=ASCII", utf8("Größe"), "Größe"), ("text/plain; charset=nonsense", b"Gr\xf6\xdfe".to_vec(), "Größe"), ("text/plain; charset=iso-8859-1", b"Gr\xf6\xdfe".to_vec(), "Größe"),
        // Another set than it says: Windows, or UTF-8.
        ("text/plain; charset=utf-8", b"Gr\xf6\xdfe und mehr".to_vec(), "Größe und mehr"), ("text/plain; charset=shift_jis", utf8("été à Köln"), "été à Köln"),
        // A few broken places do not make it another set.
        ("text/plain; charset=utf-8", [&utf8("Größe über")[..], b"\xff", &utf8(" alles")[..]].concat(), "Größe über\u{fffd} alles"),
        ("text/html", b"<meta charset='iso-8859-2'>\xb1".to_vec(), "ą"), ("text/html", b"<meta charset=utf-16>\xf6 a".to_vec(), "ö a"), ("text/html; charset=utf-8", utf8("<meta charset=iso-8859-2>ä"), "ä"),
        ("text/plain", utf8("charset=iso-8859-2 ä"), "charset=iso-8859-2 ä"), ("text/plain", utf8("\u{feff}a\rb\r\nc\0"), "a\nb\nc"),
        ("text/plain; format=flowed", utf8("one \ntwo\n  three\n> a \n> b\n>> c \n> d"), "one two\n three\n> a b\n>> c \n> d"), ("text/plain; format=flowed; delsp=yes", utf8("one \ntwo"), "onetwo"), ("text/plain; format=fixed", utf8("one \ntwo"), "one \ntwo"),
    ] {
        assert_eq!(t(kind, &body).text, wanted, "{kind} {:?}", String::from_utf8_lossy(&body));
    }
    // The end is in the middle of a character.
    let p = t("text/plain; charset=utf-8", "€".repeat(400_000).as_bytes());
    assert_eq!((p.cut, p.text.len(), p.text.contains('\u{fffd}')), (true, 999_999, false));
    let p = t("text/html; charset=utf-8", format!("<p>x</p><!--{}-->", "y".repeat(5_100_000)).as_bytes());
    assert_eq!((p.cut, &p.text[..]), (true, "x"));
}
#[test]
fn snippets() {
    let html = |body: &str| parse(format!("From: a@b.org\r\nContent-Type: text/html\r\n\r\n{body}").as_bytes(), "").snippet;
    // Behind many elements without text, but not behind all there could be.
    assert_eq!(html(&("<i></i>".repeat(5000) + "text")), "text");
    assert_eq!(html(&("<i></i>".repeat(30_000) + "text")), "");
    assert_eq!(html("<div style='display:none'>shown in the list</div><p>text</p>"), "shown in the list text");
}
#[test]
fn what_introduces_a_quote() {
    let first = |t: &str| quoted_at(t).map(|i| t[i..].lines().next().unwrap().to_string());
    // A date or a known word, an address, and a colon.
    let intro = |line: &str| first(&format!("new\n\n{line}\n\n> old\n")).unwrap() == line;
    for yes in ["5 Jan a@b.org:", "*5 Jan a@b.org:*", "5 Jan a@b.org：", "Asha wrote:", "Asha 写道:"] {
        assert!(intro(yes), "{yes}");
    }
    let long = |n: usize| format!("{} wrote:", "x".repeat(n - 7));
    assert!(intro(&long(399)) && !intro(&long(400)));
    for no in ["5 Jan a@b.org", "Asha wrote", "a@b.org:", "5 Jan:", "And:"] {
        assert!(!intro(no), "{no}");
    }
    // Over two and three lines, but no further.
    assert_eq!(first("new\n\nOn 5 Jan 2026,\nAsha <a@b.org>\nwrote:\n> old").as_deref(), Some("On 5 Jan 2026,"));
    assert_eq!(first("new\nOn 5 Jan 2026,\nAsha\n<a@b.org>\nwrote:\n> old").as_deref(), Some("wrote:"));
    // Outlook: two of the four lines below look like headers, and the line above is near.
    assert!(first("new\nFrom: a\nx\nSent: b\n\ny\nTo: c").is_some() && first("new\nFrom: a\nx\ny\nz\nSent: b\nTo: c").is_none() && first("new\nFrom: a\nSent: b").is_none());
    let line = "_".repeat(20);
    assert_eq!(first(&format!("new\n{line}\n\n\nFrom: a\nSent: b\nTo: c")).as_deref(), Some(&line[..]));
    assert_eq!(first(&format!("new\n{line}\n\n\n\nFrom: a\nSent: b\nTo: c")).as_deref(), Some("From: a"));
    assert_eq!(first(&format!("new\n{}\nFrom: a\nSent: b\nTo: c", &line[1..])).as_deref(), Some("From: a"));
    // What was forwarded is not folded, but something forwarded below the quote changes nothing.
    assert_eq!(first("see\n---- Forwarded message ----\nFrom: a\nSent: b\nTo: c"), None);
    assert_eq!(first("see\nBegin forwarded message:\n\n> old"), None);
    assert_eq!(first("new\n> old\n> ---- Forwarded message ----\n> x").as_deref(), Some("> old"));
}
#[test]
fn quotes_in_html() {
    let quoted = |h: &str| { let c = clean(h); c.quoted_at.map(|i| c.text[i..].to_string()) };
    let quote = |before: &str| quoted(&format!("<p>new</p>{before}<blockquote>old</blockquote>"));
    assert_eq!((quote("On 5 Jan a@b.org wrote:"), quote("A saying:")), (Some("old".into()), None));
    // Not what stands far before it, and nothing from the style sheet.
    assert_eq!(quote(&format!("On 5 Jan a@b.org wrote:<br>{}", "word ".repeat(1000))), None);
    assert_eq!(quoted("<style>On 5 Jan a@b.org wrote:</style><p>new</p>").as_deref(), None);
    assert_eq!(quoted("new<div class='x x_gmail_quote'>old</div>").as_deref(), Some("old"));
    assert_eq!(quoted("new<div class=gmail_quote>---------- Forwarded message ---------<br>old</div>"), None);
    assert_eq!(quoted("new<br>Begin forwarded message:<blockquote type=cite>old</blockquote>"), None);
    // Outlook: with the line, spaces and marks before it, and all that comes after, also outside.
    let head = "<p>From: a<br>Sent: b<br>To: c</p>";
    let html = |h: &str| clean(h).html;
    assert_eq!(html(&format!("<p>new</p><div id=x_appendonsend></div> <hr><div id=divRplyFwdMsg>{head}</div><p>old</p>")).split_once("data-quoted").unwrap().0, "<p>new</p><div ");
    assert_eq!(quoted(&format!("<p>new</p><div><div><div style='BORDER: none; border-top: solid red 1pt'>{head}</div></div><p>old</p></div><p>older</p>")).as_deref(), Some("From: a\nSent: b\nTo: c\n\nold\n\nolder"));
    for no in [format!("<p>new</p><div style='border-top:solid red 1pt'>{head}</div>"), format!("<p>new</p><p style='border:none;border-top:solid red 1pt'>{head}</p>"), "<p>new</p><div style='border:none;border-top:solid red 1pt'>a box</div>".into(), "<p>new</p><div id=divRplyFwdMsg>a box</div>".into()] {
        assert!(!html(&no).contains("data-quoted"), "{no}");
    }
    // Everything else in a table stays where it is.
    let table = html(&format!("<table><tr><td><p>new</p><div id=divRplyFwdMsg>{head}</div>old</td><td>next</td></tr></table>"));
    assert!(table.contains("<td>next</td></tr>") && table.matches("data-quoted").count() == 1, "{table}");
}
#[test]
fn what_can_be_searched() {
    let q = search_words("to:Ben subject:Lunch IN:Inbox HAS:Attachments from:\"Asha Rao\" -\"not this\" --x", "UTC");
    assert_eq!((&q.to[0][..], &q.subject[0][..], q.place.as_deref(), q.has_file, &q.from[0][..]), ("ben", "lunch", Some("inbox"), true, "asha rao"));
    assert_eq!(q.words, [Word { text: "not this".into(), exact: true, not: true }, Word { text: "--x".into(), exact: false, not: false }]);
    assert!(!q.is_empty() && !search_words("a", "UTC").is_empty());
    let q = search_words("in:nowhere has:wings", "UTC");
    assert_eq!((q.place, q.has_file, q.words.len()), (None, false, 2));
    assert_eq!(search_words("a -b -c", "UTC").fts().unwrap(), r#"("a"*) NOT ("b"* OR "c"*)"#);
}
#[test]
fn addresses_in_rules() {
    let (asha, team) = (Person::new("Asha at x", "asha@mail.example.org"), Person::new("The team", "team@localhost"));
    let m = RuleMail { sender: Some(&asha), recipients: vec![&team], ..RuleMail::default() };
    let fits = |field, has: &str| matches(&[Condition { field, has: has.into() }], &m);
    use Field::*;
    // Not a complete address yet.
    assert!(fits(From, "asha@") && fits(From, "asha@mail") && fits(To, "team@local") && fits(To, "team@localhost") && fits(From, "at x") && fits(From, "mail.example"));
    assert!(!fits(From, "asha@mail.example.or") && !fits(From, "sha@mail.example.org") && !fits(From, "@mail") && !fits(HasFile, "") && !fits(HasFile, "a"));
}
#[test]
fn which_number_is_the_code() {
    for (sms, code) in [
        // The nearest, and rather after the word than before it.
        ("1111 and some words, code 2222 then 3333", Some("2222")), ("1111 x code: is 2222", Some("2222")), ("1111 code, which is not so near: 2222", Some("1111")), ("Room 1111. Your code is now 2222", Some("2222")),
        ("Your code AB12CD", Some("AB12CD")), ("Your code ABCDEF", None), (&format!("code {} AB12CD", "x".repeat(27)), Some("AB12CD")), (&format!("code {} AB12CD", "x".repeat(28)), None),
        ("code 1234a", None), ("code a1234", None), ("code 1234/5", None), ("code 1234%", None), ("code 1234.", Some("1234")), ("code 1234.5", None), ("code 1234:", Some("1234")), ("code 12 1234", None), ("code 1234 5", None), ("code 123456789", None),
        ("code X-1234", None), ("code AB-1234", Some("1234")), ("code ABCD-1234", None), ("code - 1234", Some("1234")), ("code -1234", Some("1234")), ("code USD 1234", None), ("code cars 1234", Some("1234")), ("code card 1234", None), ("code postcard 1234", Some("1234")), ("code www.x.org?1234", None),
        ("code a@x1 1234", None), ("code a@b?1234", None), ("code @1234", None), ("code https://x.org?1234", None), ("code 1234-5", None), ("code 1234-", Some("1234")), ("code éa1234", None), ("code 1234 a", Some("1234")),
        ("验证码1234，", Some("1234")),
    ] {
        assert_eq!(sign_in_code(sms).as_deref(), code, "{sms}");
    }
    assert_eq!((plain_number("123 456", "IN"), plain_number("+123 456", "IN"), plain_number("+91 1", "")), ("123456".into(), "+123456".into(), "+911".into()));
}
#[test]
fn borders_of_conversations() {
    let ab = &["a@x.org", "b@x.org"][..];
    let ms = |ms: i64| {
        let mut k = Known::default();
        k.add("1", &[], "Lunch", ab, 0);
        let people = [Person::new("", "a@x.org"), Person::new("", "b@x.org"), Person::default()];
        let head = Head { header_id: "2", subject: "lunch", people: people.iter().collect(), at: ms, ..Head::default() };
        let Ok(p) = place(&head, &mut k);
        p.thread
    };
    let month = 30 * 86_400_000;
    assert_eq!((ms(month - 1), ms(month), ms(1 - month), ms(-month)), (Some(1), None, Some(1), None));
    // The nearest in time.
    let mut k = Known::default();
    assert_eq!((k.add("1", &[], "x", ab, 0).0, k.add("2", &[], "x", ab, 40).0, k.add("3", &[], "x", ab, 25).0), (1, 2, 2));
    // Each id once, without empty ones, and at most 100.
    let refs: Vec<String> = (0..200).map(|i| format!("{}@x", i % 150)).chain([String::new()]).collect();
    let answer = ["7@x".to_string()];
    let head = Head { header_id: "me", in_reply_to: &answer, references: &refs, ..Head::default() };
    let Ok(p) = place(&head, &mut k);
    assert_eq!((p.remember.len(), &p.remember[..4]), (100, &["me".to_string(), "7@x".into(), "49@x".into(), "48@x".into()][..]));
}
#[test]
fn results_with_comments() {
    use Verified::{Fail, Pass, Unknown};
    assert_eq!([Pass, Fail, Unknown].map(Verified::as_str), ["pass", "fail", "unknown"]);
    let check = |results: &str| parse(format!("Authentication-Results: mx.x.org; {results}\r\nFrom: a@example.org\r\n\r\n").as_bytes(), "mx.x.org").verified;
    for (results, wanted) in [
        ("dkim=fail header.d=example.org", Unknown), ("dkim=neutral header.d=example.org", Unknown), ("spf=hardfail smtp.mailfrom=example.org", Fail), ("spf=neutral smtp.mailfrom=example.org", Unknown),
        ("dmarc/1=PASS header.from=Example.org.", Pass), ("dmarc=pass", Pass), ("dmarc=pass header.from=example.org; dmarc=fail", Fail), ("dmarc=fail; dmarc=pass header.from=example.org", Fail),
        // Comments, also inside each other, with brackets and quotes that mean nothing.
        ("(a (b) dmarc=fail) dmarc=pass", Pass), ("(\\) dmarc=fail;) dmarc=pass", Pass), ("(\" ; dmarc=fail) dmarc=pass", Pass), ("(; dmarc=pass", Unknown), (") ; dmarc=pass", Pass), ("dmarc=\"pa\\ss\"", Pass), ("dmarc=pa\\ss", Unknown), ("dmarc=(x)pass", Pass),
        ("x=\"(\"; dmarc=pass", Pass), ("x=\"a\\\"; dmarc=pass; \"", Unknown), ("spf=pass smtp.mailfrom=\"example.org", Unknown), ("dmarc=pass \"", Pass), ("dmarc=\"pass", Unknown),
    ] {
        assert_eq!(check(results), wanted, "{results}");
    }
}
#[test]
fn how_a_mail_is_put_together() {
    let raw = |m: &NewMail| String::from_utf8(write(m).unwrap()).unwrap();
    let file = |kind: &str, id: Option<&str>| NewFile { name: "a".into(), kind: kind.into(), bytes: vec![1], content_id: id.map(String::from) };
    // Only what the text can show is part of it. Without HTML, everything is a file.
    let files = vec![file("image/png", Some("p@1")), file("image/png", None), file("image/png", Some("")), file("image/png", Some("two words"))];
    let with = NewMail { html: Some("<img src=cid:p@1>".into()), files: files.clone(), ..mail() };
    let count = |m: &NewMail| (raw(m).matches("Content-Disposition: inline").count(), raw(m).matches("Content-Disposition: attachment").count());
    assert_eq!((count(&with), count(&NewMail { html: Some(" ".into()), ..with.clone() })), ((1, 3), (0, 4)), "{}", raw(&with));
    assert!(!raw(&NewMail { text: Some("x".into()), ..mail() }).contains("multipart"), "one part needs nothing around it");
    let kind = |k: &str| parse(&write(&NewMail { files: vec![file(k, None)], ..mail() }).unwrap(), "").attachments[0].kind.clone();
    let (fits, long) = (format!("a/{}", "b".repeat(99)), format!("a/{}", "b".repeat(100)));
    for same in ["application/pdf", "image/svg+xml", "text/html", "a/b", &fits] {
        assert_eq!(kind(same), same);
    }
    for odd in ["message/rfc822", "Message/partial", "multipart/mixed", "MULTIPART/x", "a", "/b", "a/", "a/b c", "a b/c", &long] {
        assert_eq!(kind(odd), "application/octet-stream", "{odd}");
    }
    let refs = |n: usize| {
        let m = NewMail { in_reply_to: Some("last@x".into()), references: (0..n).map(|i| format!("{i}@x")).chain(["0@x".into(), "last@x".into()]).collect(), ..mail() };
        parse(&write(&m).unwrap(), "").references
    };
    let (all, some) = (refs(50), refs(60));
    assert_eq!((all.len(), &all[1][..], some.len(), &some[0][..], &some[1][..], &some[49][..], &some[50][..]), (51, "1@x", 51, "0@x", "11@x", "59@x", "last@x"));
    assert_eq!(parse(&write(&unsubscribe_mail(&Mailto { address: "l@x.org".into(), ..Mailto::default() }, &Person::new("", "a@b.org"), 5000)).unwrap(), "").at, Some(5000));
    assert_eq!([WriteError::Address("a\nb".into()), WriteError::NoRecipient, WriteError::HeaderId].map(|e| e.to_string()), ["\"a b\" is not a mail address.", "The mail has no recipient.", "The Message-ID is missing or wrong."]);
    for bad in ["a@x\u{85}y.org", "a@x\u{a0}y.org", "a@x_y.org", "a@x\u{200b}\u{7}.org"] {
        assert!(write(&NewMail { recipients: vec![Person::new("", bad)], ..mail() }).is_err(), "{bad:?}");
    }
}
#[test]
fn more_about_quotes() {
    let first = |t: &str| quoted_at(t).map(|i| t[i..].lines().next().unwrap().to_string());
    assert_eq!(first("> a\nmy answer\n> b"), None, "written between the quoted lines");
    assert_eq!(first("> a\nmy answer\nOn 5 Jan a@b.org wrote:\n> b").as_deref(), Some("On 5 Jan a@b.org wrote:"));
    assert_eq!(first(&format!("{}\nFrom: a\nSent: b\nTo: c", "_".repeat(30))), None, "nothing else is there");
    // However much text there is before.
    for n in 0..15 {
        let c = clean(&format!("{}On 5 Jan a@b.org wrote:<blockquote>old</blockquote>", format!("<p>{}</p>", "word ".repeat(70)).repeat(n)));
        assert!(c.quoted_at.is_some() || n == 0, "{n}");
    }
    assert_eq!(clean("<p>new</p><style>On 5 Jan a@b.org wrote:</style><blockquote>a saying</blockquote>").quoted_at, None);
    // Links are not said twice, and only real ones.
    let m = NewMail { html: Some("<a href='https://x.org/'>https://x.org</a> <a href=mailto:a@b.org>a@b.org</a> <a href='javascript:x'>y</a> <a href='https://x.org/'>z</a>".into()), ..mail() };
    assert_eq!(parse(&write(&m).unwrap(), "").text, "https://x.org a@b.org y z (https://x.org/)");
    assert_eq!(sign_in_code("Hello and welcome to our little shop. 1111 code, which is not so near: 2222").as_deref(), Some("1111"));
}
#[test]
fn more_about_parts() {
    assert_eq!(parts("mixed", &["\none", "\ntwo", "\nthree"]).text, "one\ntwo\nthree");
    assert!(parse(b"Message-ID: <a\x01b@c>\r\n\r\n", "").header_id.ends_with("@without-id.invalid"));
    let t = |kind: &str, body: Vec<u8>| parse(&[format!("Content-Type: {kind}\r\nContent-Transfer-Encoding: 8bit\r\n\r\n").as_bytes(), &body].concat(), "");
    // More bytes than the limit, but not more text.
    let p = t("text/plain; charset=utf-16le", "ab".repeat(400_000).encode_utf16().flat_map(u16::to_le_bytes).collect());
    assert_eq!((p.cut, p.text.len()), (false, 800_000));
    // Cut in the middle of a character, without a set of characters, and Windows.
    let p = t("text/plain", "€".repeat(1_400_000).into_bytes());
    assert!(p.cut && p.text.starts_with('€') && p.text.len() == 999_999, "{}", &p.text[..10]);
    assert!(t("text/plain", vec![0xf6; 4_100_000]).text.starts_with('ö'));
    let p = t("text/plain", [b"a".to_vec(), vec![0; 4_100_000]].concat());
    assert_eq!((p.cut, &p.text[..]), (true, "a"));
    assert_eq!(t("text/plain; charset=utf-8", b"\xc3\xb6 \xf6 \xf6 \xf6 abcd".to_vec()).text, "Ã¶ ö ö ö abcd", "mostly not UTF-8");
}
/// Parts that belong to neither the plain text nor the HTML are not lost.
#[test]
fn parts_beside_the_text() {
    let both = |first: &str, second: &str| parts("alternative", &["\nplain", &format!("Content-Type: multipart/mixed; boundary=c\n\n--c\n{first}\n--c\n{second}\n--c--")]);
    let html = "Content-Type: text/html\n\n<p>html</p>";
    let p = both(html, "Content-Type: text/plain\n\nfrom the list");
    assert_eq!((p.html.as_deref(), &p.text[..], names(&p)), (Some("<p>html</p>"), "plain", vec!["file.txt"]));
    for known in ["plain", " lain ", ""] {
        assert!(both(html, &format!("Content-Type: text/plain\n\n{known}")).attachments.is_empty(), "{known:?}");
    }
    assert_eq!(names(&both(html, "Content-Type: text/plain; name=a.txt\n\nplain")), ["a.txt"]);
    let p = both("Content-Type: text/plain\n\nmore", html);
    assert_eq!((&p.text[..], names(&p)), ("plain\nmore", vec!["file.html"]));
}

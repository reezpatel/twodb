//! Writes a ZIP into a file, one entry after the other, without keeping any of it in memory.
use flate2::{Compression, Crc, write::DeflateEncoder};
use std::io::{Error, Result, Seek, SeekFrom, Write};

struct Entry {
    name: String,
    at: u32,
    crc: u32,
    small: u32,
    size: u32,
    packed: bool,
}
/// Counts what comes out of the packing.
struct Counted<W> {
    to: W,
    written: u64,
}
impl<W: Write> Write for Counted<W> {
    fn write(&mut self, b: &[u8]) -> Result<usize> {
        let n = self.to.write(b)?;
        self.written += n as u64;
        Ok(n)
    }
    fn flush(&mut self) -> Result<()> {
        self.to.flush()
    }
}
enum Out<W: Write> {
    Plain(Counted<W>),
    Packed(DeflateEncoder<Counted<W>>),
    Gone,
}
struct Open {
    entry: Entry,
    crc: Crc,
    from: u64,
}

pub struct Zip<W: Write + Seek> {
    out: Out<W>,
    /// Day and time of all entries, as in MS-DOS.
    day: u16,
    open: Option<Open>,
    done: Vec<Entry>,
}
fn small(n: u64) -> Result<u32> {
    // No export is that large. The last number has another meaning in a ZIP.
    u32::try_from(n).ok().filter(|n| *n < u32::MAX).ok_or_else(|| Error::other("the ZIP is too large"))
}
impl<W: Write + Seek> Zip<W> {
    /// `day` as year, month, day. A ZIP has none before 1980.
    pub fn new(to: W, (year, month, day): (i32, u32, u32)) -> Self {
        let year = year.clamp(1980, 2107) as u16 - 1980;
        Zip { out: Out::Plain(Counted { to, written: 0 }), day: year << 9 | (month as u16) << 5 | day as u16, open: None, done: vec![] }
    }
    fn plain(&mut self) -> Result<&mut Counted<W>> {
        match &mut self.out {
            Out::Plain(w) => Ok(w),
            _ => Err(Error::other("the entry is not finished")),
        }
    }
    /// Bytes so far. What is still being packed is not in it.
    pub fn len(&self) -> u64 {
        match &self.out {
            Out::Plain(w) => w.written,
            Out::Packed(w) => w.get_ref().written,
            Out::Gone => 0,
        }
    }
    pub fn is_empty(&self) -> bool {
        self.done.is_empty() && self.open.is_none()
    }
    /// The next entry. `packed`: worth it for text, but not for pictures.
    pub fn begin(&mut self, name: &str, packed: bool) -> Result<()> {
        self.end()?;
        let entry = Entry { name: name.into(), at: small(self.len())?, crc: 0, small: 0, size: 0, packed };
        let head = self.head(&entry)?;
        let w = self.plain()?;
        w.write_all(&head)?;
        let from = w.written;
        self.open = Some(Open { entry, crc: Crc::new(), from });
        if packed && let Out::Plain(w) = std::mem::replace(&mut self.out, Out::Gone) {
            self.out = Out::Packed(DeflateEncoder::new(w, Compression::default()));
        }
        Ok(())
    }
    /// What both descriptions of an entry have in common.
    fn common(&self, e: &Entry) -> Result<Vec<u8>> {
        let mut b = vec![];
        // Names are UTF-8.
        for n in [20, 1 << 11, if e.packed { 8 } else { 0 }, 0, self.day] {
            b.extend(u16::to_le_bytes(n));
        }
        for n in [e.crc, e.small, e.size] {
            b.extend(n.to_le_bytes());
        }
        b.extend(u16::try_from(e.name.len()).map_err(Error::other)?.to_le_bytes());
        b.extend([0, 0]);
        Ok(b)
    }
    fn head(&self, e: &Entry) -> Result<Vec<u8>> {
        Ok([&b"PK\x03\x04"[..], &self.common(e)?, e.name.as_bytes()].concat())
    }
    fn end(&mut self) -> Result<()> {
        let Some(Open { mut entry, crc, from }) = self.open.take() else { return Ok(()) };
        self.out = match std::mem::replace(&mut self.out, Out::Gone) {
            Out::Packed(w) => Out::Plain(w.finish()?),
            w => w,
        };
        let w = self.plain()?;
        let end = w.written;
        small(end)?;
        (entry.crc, entry.small, entry.size) = (crc.sum(), small(end - from)?, crc.amount());
        // Now these are known, so the head is written again.
        let head = self.head(&entry)?;
        let w = self.plain()?;
        w.to.seek(SeekFrom::Current(-((end - u64::from(entry.at)) as i64)))?;
        w.to.write_all(&head)?;
        w.to.seek(SeekFrom::Current((end - from) as i64))?;
        self.done.push(entry);
        Ok(())
    }
    /// The list of all entries, which makes it a ZIP. Gives back the file and its size.
    pub fn finish(mut self) -> Result<(W, u64)> {
        self.end()?;
        let from = self.len();
        for e in std::mem::take(&mut self.done) {
            // Files as on Unix, which everybody may read and only the owner may change.
            let b = [&b"PK\x01\x02\x14\x03"[..], &self.common(&e)?, &[0; 6], &(0o100644u32 << 16).to_le_bytes(), &e.at.to_le_bytes(), e.name.as_bytes()].concat();
            self.plain()?.write_all(&b)?;
            self.done.push(e);
        }
        let (size, count) = (self.len() - from, self.done.len() as u64);
        let mut b = vec![];
        if count >= u64::from(u16::MAX) {
            let at = self.len();
            b.extend(b"PK\x06\x06");
            b.extend(44u64.to_le_bytes());
            b.extend([45, 3, 45, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
            for n in [count, count, size, from] {
                b.extend(n.to_le_bytes());
            }
            b.extend(b"PK\x06\x07\0\0\0\0");
            b.extend(at.to_le_bytes());
            b.extend(1u32.to_le_bytes());
        }
        b.extend(b"PK\x05\x06\0\0\0\0");
        let count = u16::try_from(count).unwrap_or(u16::MAX);
        b.extend([count.to_le_bytes(), count.to_le_bytes()].concat());
        b.extend([small(size)?.to_le_bytes(), small(from)?.to_le_bytes()].concat());
        b.extend([0, 0]);
        self.plain()?.write_all(&b)?;
        match self.out {
            Out::Plain(mut w) => {
                w.flush()?;
                Ok((w.to, w.written))
            }
            _ => Err(Error::other("the entry is not finished")),
        }
    }
}
impl<W: Write + Seek> Write for Zip<W> {
    fn write(&mut self, b: &[u8]) -> Result<usize> {
        let Some(open) = &mut self.open else { return Err(Error::other("there is no entry")) };
        let n = match &mut self.out {
            Out::Plain(w) => w.write(b)?,
            Out::Packed(w) => w.write(b)?,
            Out::Gone => return Err(Error::other("an entry has failed")),
        };
        open.crc.update(&b[..n]);
        Ok(n)
    }
    fn flush(&mut self) -> Result<()> {
        Ok(())
    }
}

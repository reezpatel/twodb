//! Streaming ZIP 2.0 writer. Entries are stored (not deflated), so no file is buffered.
//! The writer owns a bounded set of central-directory records, not the archive bytes.
use std::io::{self, Write};

const LOCAL: u32 = 0x0403_4b50;
const CENTRAL: u32 = 0x0201_4b50;
const END: u32 = 0x0605_4b50;
const VERSION: u16 = 20;
const FLAGS: u16 = 1 << 11 | 1 << 3; // UTF-8 names; CRC/sizes follow in a data descriptor.

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Entry {
    pub path: String,
    pub offset: u64,
    pub size: u64,
    pub crc32: u32,
    pub directory: bool,
}

pub struct ZipWriter<W: Write> {
    out: W,
    offset: u64,
    entries: Vec<Entry>,
}

fn write_u16(out: &mut impl Write, value: u16) -> io::Result<()> {
    out.write_all(&value.to_le_bytes())
}
fn write_u32(out: &mut impl Write, value: u32) -> io::Result<()> {
    out.write_all(&value.to_le_bytes())
}
fn checked_u32(value: u64, what: &str) -> io::Result<u32> {
    value.try_into().map_err(|_| io::Error::new(io::ErrorKind::InvalidInput, format!("{what} exceeds the ZIP32 limit")))
}
fn safe_path(path: &str, directory: bool) -> bool {
    !path.is_empty()
        && !path.starts_with('/')
        && !path.ends_with('/')
        && path.split('/').all(|p| !p.is_empty() && p != "." && p != ".." && !p.contains('\\') && !p.contains('\0'))
        && (directory || !path.ends_with('/'))
}

impl<W: Write> ZipWriter<W> {
    pub fn new(out: W) -> Self {
        Self { out, offset: 0, entries: Vec::new() }
    }

    fn write(&mut self, bytes: &[u8]) -> io::Result<()> {
        self.out.write_all(bytes)?;
        self.offset = self
            .offset
            .checked_add(bytes.len() as u64)
            .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "ZIP offset overflow"))?;
        Ok(())
    }

    fn start(&mut self, path: &str, directory: bool) -> io::Result<u64> {
        let stored_path = if directory { format!("{path}/") } else { path.to_owned() };
        if !safe_path(path, directory) || stored_path.len() > u16::MAX as usize {
            return Err(io::Error::new(io::ErrorKind::InvalidInput, "unsafe or overlong ZIP path"));
        }
        let offset = self.offset;
        let mut header = Vec::with_capacity(30);
        write_u32(&mut header, LOCAL)?;
        write_u16(&mut header, VERSION)?;
        write_u16(&mut header, FLAGS)?;
        write_u16(&mut header, 0)?; // Stored.
        write_u16(&mut header, 0)?; // Deterministic DOS time/date: 1980-01-01.
        write_u16(&mut header, 0x21)?;
        write_u32(&mut header, 0)?; // CRC and sizes are in the data descriptor.
        write_u32(&mut header, 0)?;
        write_u32(&mut header, 0)?;
        write_u16(&mut header, stored_path.len() as u16)?;
        write_u16(&mut header, 0)?;
        self.write(&header)?;
        self.write(stored_path.as_bytes())?;
        Ok(offset)
    }

    /// Adds an empty directory. `path` has no trailing slash in the manifest.
    pub fn directory(&mut self, path: &str) -> io::Result<()> {
        let offset = self.start(path, true)?;
        let stored_path = format!("{path}/");
        let mut descriptor = Vec::with_capacity(16);
        write_u32(&mut descriptor, 0x0807_4b50)?;
        write_u32(&mut descriptor, 0)?;
        write_u32(&mut descriptor, 0)?;
        write_u32(&mut descriptor, 0)?;
        self.write(&descriptor)?;
        self.entries.push(Entry { path: stored_path, offset, size: 0, crc32: 0, directory: true });
        Ok(())
    }

    /// Begins a file. `finish` must be called before another entry is started.
    pub fn file<'a>(&'a mut self, path: &str) -> io::Result<FileWriter<'a, W>> {
        let offset = self.start(path, false)?;
        Ok(FileWriter { zip: self, path: path.into(), offset, crc: 0xffff_ffff, size: 0, finished: false })
    }

    pub fn finish(mut self) -> io::Result<W> {
        let central_offset = self.offset;
        for entry in self.entries.clone() {
            let path = entry.path.as_bytes();
            let mut record = Vec::with_capacity(46 + path.len());
            write_u32(&mut record, CENTRAL)?;
            write_u16(&mut record, VERSION)?;
            write_u16(&mut record, VERSION)?;
            write_u16(&mut record, FLAGS)?;
            write_u16(&mut record, 0)?;
            write_u16(&mut record, 0)?;
            write_u16(&mut record, 0x21)?;
            write_u32(&mut record, entry.crc32)?;
            write_u32(&mut record, checked_u32(entry.size, "entry")?)?;
            write_u32(&mut record, checked_u32(entry.size, "entry")?)?;
            write_u16(&mut record, path.len() as u16)?;
            write_u16(&mut record, 0)?;
            write_u16(&mut record, 0)?;
            write_u16(&mut record, 0)?;
            write_u16(&mut record, 0)?;
            write_u32(&mut record, if entry.directory { 0x10 } else { 0 })?;
            write_u32(&mut record, checked_u32(entry.offset, "entry offset")?)?;
            self.write(&record)?;
            self.write(path)?;
        }
        let central_size = self.offset - central_offset;
        let count: u16 = self.entries.len().try_into().map_err(|_| io::Error::new(io::ErrorKind::InvalidInput, "too many ZIP entries"))?;
        let mut end = Vec::with_capacity(22);
        write_u32(&mut end, END)?;
        write_u16(&mut end, 0)?;
        write_u16(&mut end, 0)?;
        write_u16(&mut end, count)?;
        write_u16(&mut end, count)?;
        write_u32(&mut end, checked_u32(central_size, "central directory")?)?;
        write_u32(&mut end, checked_u32(central_offset, "central offset")?)?;
        write_u16(&mut end, 0)?;
        self.write(&end)?;
        self.out.flush()?;
        Ok(self.out)
    }
}

pub struct FileWriter<'a, W: Write> {
    zip: &'a mut ZipWriter<W>,
    path: String,
    offset: u64,
    crc: u32,
    size: u64,
    finished: bool,
}

impl<W: Write> Write for FileWriter<'_, W> {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        if self.finished {
            return Err(io::Error::new(io::ErrorKind::InvalidInput, "ZIP entry is finished"));
        }
        self.zip.write(bytes)?;
        self.crc = crc32_update(self.crc, bytes);
        self.size =
            self.size.checked_add(bytes.len() as u64).ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "entry size overflow"))?;
        Ok(bytes.len())
    }
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

impl<W: Write> FileWriter<'_, W> {
    pub fn finish(mut self) -> io::Result<()> {
        self.finish_inner()
    }
    fn finish_inner(&mut self) -> io::Result<()> {
        if self.finished {
            return Ok(());
        }
        let crc = !self.crc;
        let size = checked_u32(self.size, "entry")?;
        let mut descriptor = Vec::with_capacity(16);
        write_u32(&mut descriptor, 0x0807_4b50)?;
        write_u32(&mut descriptor, crc)?;
        write_u32(&mut descriptor, size)?;
        write_u32(&mut descriptor, size)?;
        self.zip.write(&descriptor)?;
        self.zip.entries.push(Entry { path: self.path.clone(), offset: self.offset, size: self.size, crc32: crc, directory: false });
        self.finished = true;
        Ok(())
    }
}

fn crc32_update(mut crc: u32, bytes: &[u8]) -> u32 {
    for byte in bytes {
        crc ^= *byte as u32;
        for _ in 0..8 {
            crc = if crc & 1 != 0 { (crc >> 1) ^ 0xedb8_8320 } else { crc >> 1 };
        }
    }
    crc
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn writes_standard_stored_zip_with_crc_and_utf8_names() {
        let mut out = Vec::new();
        {
            let mut zip = ZipWriter::new(&mut out);
            zip.directory("Café").unwrap();
            let mut file = zip.file("Café/hello.txt").unwrap();
            file.write_all(b"hello").unwrap();
            file.finish().unwrap();
            zip.finish().unwrap();
        }
        assert_eq!(&out[..4], b"PK\x03\x04");
        assert!(out.windows(5).any(|w| w == b"hello"));
        assert!(out.windows(4).any(|w| w == b"PK\x01\x02"));
        assert!(out.windows(4).any(|w| w == b"PK\x05\x06"));
        // CRC-32("hello") = 0x3610a686; descriptor and central record contain it LE.
        assert!(out.windows(4).filter(|w| *w == [0x86, 0xa6, 0x10, 0x36]).count() >= 2);
        assert_eq!(crc32_update(0xffff_ffff, b"123456789"), !0xcbf4_3926u32);
    }
    #[test]
    fn refuses_traversal_and_backslashes() {
        let mut zip = ZipWriter::new(Vec::new());
        assert!(zip.file("../secret").is_err());
        assert!(zip.file("a/../secret").is_err());
        assert!(zip.file("a\\secret").is_err());
    }
}

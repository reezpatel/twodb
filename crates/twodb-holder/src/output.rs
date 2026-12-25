//! The last part of an output, in files that are named after the place of their first byte. So nothing else has to be saved, and the
//! oldest part goes by deleting a file.
use std::{
    collections::VecDeque,
    fs::{self, File, OpenOptions},
    io::{self, Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
};

pub struct Output {
    folder: PathBuf,
    keep: u64,
    /// Where each file starts, and how long it is.
    parts: VecDeque<(u64, u64)>,
    end: u64,
    /// The last one of `parts`.
    open: Option<File>,
}

impl Output {
    pub fn open(folder: &Path, keep: u64) -> io::Result<Self> {
        let mut parts = vec![];
        for e in fs::read_dir(folder)? {
            let e = e?;
            if let Some(start) = e.file_name().to_str().and_then(|n| n.strip_suffix(".out")?.parse().ok()) {
                let len = e.metadata()?.len();
                if len > 0 {
                    parts.push((start, len));
                }
            }
        }
        parts.sort();
        let end = parts.last().map_or(0, |(start, len)| start + len);
        Ok(Output { folder: folder.into(), keep, parts: parts.into(), end, open: None })
    }
    pub fn end(&self) -> u64 {
        self.end
    }
    /// Nothing more comes.
    pub fn close(&mut self) {
        self.open = None;
    }
    fn file(&self, start: u64) -> PathBuf {
        self.folder.join(format!("{start:020}.out"))
    }

    /// Counts the bytes also if they cannot be saved, e.g. on a full disk. Then they are missing in what is read.
    pub fn add(&mut self, data: &[u8]) -> io::Result<()> {
        let at = self.end;
        self.end += data.len() as u64;
        let done = self.save(at, data);
        if done.is_err() {
            // A part of it may be there. The next bytes start a new file at their own place.
            self.open = None;
            if let Some((start, len)) = self.parts.back().copied() {
                let there = fs::metadata(self.file(start)).map_or(len, |m| m.len());
                self.parts.back_mut().unwrap().1 = there;
            }
        }
        done
    }
    fn save(&mut self, at: u64, data: &[u8]) -> io::Result<()> {
        if self.parts.back().is_some_and(|p| p.1 >= self.keep / 10) {
            self.open = None;
        }
        if self.open.is_none() {
            self.open = Some(OpenOptions::new().append(true).create(true).open(self.file(at))?);
            self.parts.push_back((at, 0));
        }
        if let (Some(f), Some(p)) = (&mut self.open, self.parts.back_mut()) {
            f.write_all(data)?;
            p.1 += data.len() as u64;
        }
        while self.parts.len() > 1 && self.end - self.parts[1].0 >= self.keep {
            let (start, _) = self.parts.pop_front().unwrap();
            fs::remove_file(self.file(start))?;
        }
        Ok(())
    }

    /// The next bytes from this place on, or after what is not kept any more. `None`: that is all.
    pub fn read(&self, from: u64, most: usize) -> io::Result<Option<(u64, Vec<u8>)>> {
        let Some(&(start, len)) = self.parts.iter().find(|(start, len)| start + len > from) else { return Ok(None) };
        let at = from.max(start);
        let mut data = vec![0; most.min((start + len - at) as usize)];
        let mut f = File::open(self.file(start))?;
        f.seek(SeekFrom::Start(at - start))?;
        f.read_exact(&mut data)?;
        Ok(Some((at, data)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn all(o: &Output, mut from: u64, most: usize) -> Vec<(u64, u8)> {
        let mut out = vec![];
        while let Some((at, data)) = o.read(from, most).unwrap() {
            assert!(at >= from && !data.is_empty() && data.len() <= most);
            out.extend(data.iter().enumerate().map(|(i, b)| (at + i as u64, *b)));
            from = at + data.len() as u64;
        }
        out
    }
    /// Each byte says where it belongs.
    fn bytes(from: u64, n: u64) -> Vec<u8> {
        (from..from + n).map(|i| (i % 251) as u8).collect()
    }

    #[test]
    fn keeps_the_end_with_its_place() {
        let d = tempfile::tempdir().unwrap();
        let mut o = Output::open(d.path(), 1000).unwrap();
        assert_eq!(all(&o, 0, 10), []);
        let mut end = 0;
        for i in 0..400 {
            let n = i * 7 % 90 + 1;
            o.add(&bytes(end, n)).unwrap();
            end += n;
            let got = all(&o, 0, 37);
            assert!(got.iter().all(|(at, b)| *b == (at % 251) as u8), "{i}");
            assert_eq!(got.last().unwrap().0 + 1, end);
            assert!(got.windows(2).all(|w| w[0].0 + 1 == w[1].0));
            assert!(got.len() as u64 >= end.min(1000) && got.len() < 1300, "{} kept", got.len());
            // Never one that was there already.
            assert_eq!(all(&o, end - 1, 37).len(), 1);
            assert_eq!(all(&o, end, 37), []);
        }
        // The same after opening it again, and it goes on at the same place.
        let before = all(&o, 0, 100);
        let mut o = Output::open(d.path(), 1000).unwrap();
        assert_eq!((o.end(), all(&o, 0, 100)), (end, before));
        o.add(&bytes(end, 5)).unwrap();
        assert_eq!(all(&o, end, 100).len(), 5);
    }

    #[test]
    fn what_cannot_be_saved_is_missing_and_not_moved() {
        let d = tempfile::tempdir().unwrap();
        let folder = d.path().join("x");
        fs::create_dir(&folder).unwrap();
        let mut o = Output::open(&folder, 1000).unwrap();
        o.add(&bytes(0, 150)).unwrap();
        // The next file cannot be made.
        fs::rename(&folder, d.path().join("y")).unwrap();
        o.add(&bytes(150, 20)).unwrap_err();
        fs::rename(d.path().join("y"), &folder).unwrap();
        o.add(&bytes(170, 30)).unwrap();
        let got = all(&o, 0, 1000);
        assert_eq!(got.len(), 180);
        assert!(got.iter().all(|(at, b)| *b == (at % 251) as u8 && !(150..170).contains(at)));
        assert_eq!(o.end(), 200);
    }
}

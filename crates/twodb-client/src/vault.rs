//! Encrypted files on the device. Each has a key of its own, made from the key of the database, and is
//! encrypted in pieces, so that large ones never have to be in memory.
//!
//! `salt (16 bytes) | piece | piece | ..`, each piece with 16 bytes that prove it was not changed. The last
//! one is marked, so a file that was cut off is noticed.
use crate::{homes::private, random};
use chacha20poly1305::{ChaCha20Poly1305, KeyInit, aead::Aead};
use sha2::{Digest, Sha256};
use std::{
    fs::File,
    io::{self, Read, Seek, SeekFrom, Write},
    path::Path,
};
use twodb_contract::{Error, Result};

pub(crate) const PIECE: usize = 64 * 1024;
const SALT: usize = 16;
const TAG: usize = 16;

fn fail(e: impl std::fmt::Display) -> Error {
    Error::internal(format!("a file on this device: {e}"))
}
/// `what` is where the file belongs. One that was put in the place of another cannot be opened.
fn cipher(key: &[u8; 32], salt: &[u8; SALT], what: &str) -> ChaCha20Poly1305 {
    let key = Sha256::new().chain_update(b"twodb-client file 1").chain_update(key).chain_update(salt).chain_update(what).finalize();
    ChaCha20Poly1305::new(&key)
}
fn nonce(n: u64, last: bool) -> [u8; 12] {
    let mut nonce = [0; 12];
    nonce[..8].copy_from_slice(&n.to_be_bytes());
    nonce[8] = last as u8;
    nonce
}

/// Writes one.
pub(crate) struct Sealer {
    file: File,
    cipher: ChaCha20Poly1305,
    waiting: Vec<u8>,
    n: u64,
    size: u64,
}
impl Sealer {
    pub fn new(key: &[u8; 32], what: &str, path: &Path) -> Result<Sealer> {
        let salt = random()?;
        let mut file = private(File::options().write(true).create_new(true)).open(path).map_err(fail)?;
        file.write_all(&salt).map_err(fail)?;
        Ok(Sealer { file, cipher: cipher(key, &salt, what), waiting: Vec::with_capacity(PIECE), n: 0, size: 0 })
    }
    fn piece(&mut self, last: bool) -> Result<()> {
        let sealed = self.cipher.encrypt(&nonce(self.n, last).into(), &self.waiting[..]).map_err(fail)?;
        self.file.write_all(&sealed).map_err(fail)?;
        self.size += self.waiting.len() as u64;
        self.n += 1;
        self.waiting.clear();
        Ok(())
    }
    pub fn write(&mut self, mut bytes: &[u8]) -> Result<()> {
        while !bytes.is_empty() {
            // Only now is it clear that it is not the last one.
            if self.waiting.len() == PIECE {
                self.piece(false)?;
            }
            let n = bytes.len().min(PIECE - self.waiting.len());
            self.waiting.extend_from_slice(&bytes[..n]);
            bytes = &bytes[n..];
        }
        Ok(())
    }
    /// The size of the contents.
    pub fn finish(mut self) -> Result<u64> {
        self.piece(true)?;
        self.file.sync_all().map_err(fail)?;
        Ok(self.size)
    }
}

/// A file as it was before it was encrypted. Nothing readable is written to the disk.
pub struct OpenFile {
    file: File,
    cipher: ChaCha20Poly1305,
    size: u64,
    at: u64,
    piece: Vec<u8>,
    /// Which one is in `piece`.
    have: Option<u64>,
    /// E.g. `image/png`.
    pub kind: String,
}
impl std::fmt::Debug for OpenFile {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        write!(f, "OpenFile({}, {} bytes)", self.kind, self.size)
    }
}
impl OpenFile {
    pub(crate) fn open(key: &[u8; 32], what: &str, path: &Path, kind: &str) -> Result<OpenFile> {
        let mut file = File::open(path).map_err(fail)?;
        let mut salt = [0; SALT];
        file.read_exact(&mut salt).map_err(fail)?;
        let body = file.metadata().map_err(fail)?.len() - SALT as u64;
        let pieces = body.div_ceil((PIECE + TAG) as u64);
        let size = body.checked_sub(pieces * TAG as u64).filter(|_| pieces > 0).ok_or_else(|| fail("it is damaged"))?;
        let mut f = OpenFile { file, cipher: cipher(key, &salt, what), size, at: 0, piece: vec![], have: None, kind: kind.into() };
        f.load(pieces - 1).map_err(fail)?; // so that one that was cut off is not used at all
        Ok(f)
    }
    /// Of the contents, in bytes.
    pub fn size(&self) -> u64 {
        self.size
    }
    fn load(&mut self, n: u64) -> io::Result<()> {
        if self.have == Some(n) {
            return Ok(());
        }
        self.have = None;
        self.file.seek(SeekFrom::Start(SALT as u64 + n * (PIECE + TAG) as u64))?;
        let mut sealed = Vec::with_capacity(PIECE + TAG);
        (&mut self.file).take((PIECE + TAG) as u64).read_to_end(&mut sealed)?;
        let last = n == self.size.saturating_sub(1) / PIECE as u64;
        self.piece = self.cipher.decrypt(&nonce(n, last).into(), &sealed[..]).map_err(|_| io::Error::new(io::ErrorKind::InvalidData, "it is damaged"))?;
        self.have = Some(n);
        Ok(())
    }
}
impl Read for OpenFile {
    fn read(&mut self, to: &mut [u8]) -> io::Result<usize> {
        if self.at >= self.size {
            return Ok(0);
        }
        self.load(self.at / PIECE as u64)?;
        let from = &self.piece[(self.at % PIECE as u64) as usize..];
        let n = from.len().min(to.len());
        to[..n].copy_from_slice(&from[..n]);
        self.at += n as u64;
        Ok(n)
    }
}
impl Seek for OpenFile {
    fn seek(&mut self, to: SeekFrom) -> io::Result<u64> {
        let to = match to {
            SeekFrom::Start(n) => Some(n),
            SeekFrom::End(n) => self.size.checked_add_signed(n),
            SeekFrom::Current(n) => self.at.checked_add_signed(n),
        };
        self.at = to.ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "before the start of the file"))?;
        Ok(self.at)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_goes_in_comes_out_and_changes_are_noticed() {
        let folder = tempfile::tempdir().unwrap();
        let key = [7; 32];
        for size in [0, 1, PIECE - 1, PIECE, PIECE + 1, 2 * PIECE, 3 * PIECE + 5] {
            let path = folder.path().join(size.to_string());
            let data: Vec<u8> = (0..size).map(|i| (i * 7 / 3) as u8).collect();
            let mut s = Sealer::new(&key, "a", &path).unwrap();
            data.chunks(1000).for_each(|c| s.write(c).unwrap());
            assert_eq!(s.finish().unwrap(), size as u64);
            let mut f = OpenFile::open(&key, "a", &path, "x/y").unwrap();
            let mut out = vec![];
            f.read_to_end(&mut out).unwrap();
            assert!(out == data && f.size() == size as u64);
            if size > 10 {
                f.seek(SeekFrom::End(-10)).unwrap();
                out.clear();
                f.read_to_end(&mut out).unwrap();
                assert_eq!(out, data[size - 10..]);
            }
            assert!(OpenFile::open(&[8; 32], "a", &path, "").is_err() && OpenFile::open(&key, "b", &path, "").is_err());

            let sealed = std::fs::read(&path).unwrap();
            // Cut off exactly between two pieces, and somewhere.
            for end in [sealed.len().saturating_sub(PIECE + TAG).max(SALT), sealed.len() - 1, SALT + 3, 3] {
                std::fs::write(&path, &sealed[..end]).unwrap();
                assert!(OpenFile::open(&key, "a", &path, "").is_err(), "{size} cut to {end}");
            }
            if size > PIECE {
                let mut wrong = sealed.clone();
                wrong[SALT + 5] ^= 1; // the first piece, which is read later
                std::fs::write(&path, &wrong).unwrap();
                assert!(OpenFile::open(&key, "a", &path, "").unwrap().read_to_end(&mut out).is_err());
            }
        }
        // Two files with the same contents do not look alike.
        for n in ["x", "y"] {
            let mut s = Sealer::new(&key, "a", &folder.path().join(n)).unwrap();
            s.write(b"hello").unwrap();
            s.finish().unwrap();
        }
        let read = |n| std::fs::read(folder.path().join(n)).unwrap();
        assert_ne!(read("x")[SALT..], read("y")[SALT..]);
    }
}

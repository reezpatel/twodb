//! Compact message format: varints, tagged values, LZ4. Reading never panics.
use crate::{Error, Result};
use rusqlite::types::{Assign, ToSql, Value, ValueRef};

pub(crate) const VERSION: u8 = 3;

/// Reply kinds.
pub(crate) const NEED_SCOPES: u8 = 0;
pub(crate) const CHANGES: u8 = 1;
pub(crate) const NEED_SCHEMA: u8 = 2;

/// What a request contains, added together.
pub(crate) const HAS_SCHEMA: u8 = 1;
pub(crate) const HAS_SCOPES: u8 = 2;

/// Why a table is not synced.
pub(crate) const HUB_OUTDATED: u8 = 0;
pub(crate) const DIFFERENT: u8 = 1;
pub(crate) const APP_OUTDATED: u8 = 2;
pub(crate) const PAUSED: u8 = 3;

/// Steps in a reply.
pub(crate) const END: u8 = 0;
pub(crate) const ROW: u8 = 1;
pub(crate) const COLUMNS: u8 = 2;
pub(crate) const REMOVE: u8 = 3;
/// Remove all children of a row; the right ones follow.
pub(crate) const CLEAR_CHILDREN: u8 = 4;

#[derive(Clone, Copy, Debug)]
pub(crate) enum V<'a> {
    Null,
    Int(i64),
    Real(f64),
    Text(&'a str),
    Blob(&'a [u8]),
}

impl<'a> V<'a> {
    pub fn text(&self) -> Result<&'a str> {
        match self {
            V::Text(s) => Ok(s),
            _ => Err(Error::Protocol("id is not text")),
        }
    }
    pub fn int(&self) -> Result<i64> {
        match self {
            V::Int(i) => Ok(*i),
            _ => Err(Error::Protocol("expected a whole number")),
        }
    }
    pub fn owned(&self) -> Value {
        match *self {
            V::Null => Value::Null,
            V::Int(i) => i.into(),
            V::Real(r) => r.into(),
            V::Text(t) => t.to_string().into(),
            V::Blob(b) => b.to_vec().into(),
        }
    }
}

impl ToSql for V<'_> {
    fn to_sql(&self, a: Assign) -> rusqlite::Result<()> {
        match *self {
            V::Null => ValueRef::Null,
            V::Int(i) => ValueRef::Integer(i),
            V::Real(r) => ValueRef::Real(r),
            V::Text(t) => ValueRef::Text(t.as_bytes()),
            V::Blob(b) => ValueRef::Blob(b),
        }
        .to_sql(a)
    }
}

#[derive(Default)]
pub(crate) struct Writer(pub Vec<u8>);

impl Writer {
    pub fn byte(&mut self, b: u8) {
        self.0.push(b);
    }
    #[inline]
    pub fn uint(&mut self, mut n: u64) {
        while n > 127 {
            self.0.push(n as u8 | 128);
            n >>= 7;
        }
        self.0.push(n as u8);
    }
    pub fn int(&mut self, n: i64) {
        self.uint(((n << 1) ^ (n >> 63)) as u64);
    }
    /// What another writer made.
    pub fn raw(&mut self, b: &[u8]) {
        self.0.extend_from_slice(b);
    }
    pub fn bytes(&mut self, b: &[u8]) {
        self.uint(b.len() as u64);
        self.0.extend_from_slice(b);
    }
    pub fn str(&mut self, s: &str) {
        self.bytes(s.as_bytes());
    }
    pub fn strs<'a>(&mut self, v: impl ExactSizeIterator<Item = &'a String>) {
        self.uint(v.len() as u64);
        for s in v {
            self.str(s);
        }
    }
    /// Text is `len*4+3`, so short text costs one byte; other types have their own tag.
    #[inline]
    pub fn value(&mut self, v: ValueRef) {
        match v {
            ValueRef::Null => self.byte(0),
            ValueRef::Integer(i) => {
                self.byte(1);
                self.int(i);
            }
            ValueRef::Real(r) => {
                self.byte(2);
                self.0.extend_from_slice(&r.to_le_bytes());
            }
            ValueRef::Text(t) => {
                self.uint((t.len() as u64) << 2 | 3);
                self.0.extend_from_slice(t);
            }
            ValueRef::Blob(b) => {
                self.byte(4);
                self.bytes(b);
            }
        }
    }
    pub fn len(&self) -> usize {
        self.0.len()
    }
    pub fn append(&mut self, other: Writer) {
        self.0.extend_from_slice(&other.0);
    }
    pub fn done(self) -> Vec<u8> {
        self.0
    }
    pub fn pack(self) -> Vec<u8> {
        lz4_flex::compress_prepend_size(&self.0)
    }
}

pub(crate) fn unpack(data: &[u8], limit: usize) -> Result<Vec<u8>> {
    let (size, rest) = lz4_flex::block::uncompressed_size(data).map_err(|_| Error::Protocol("too short"))?;
    // LZ4 cannot expand more than about 255 times, so a larger claim is a lie.
    if size > limit || size > rest.len().saturating_mul(256) {
        return Err(Error::Protocol("too large"));
    }
    lz4_flex::decompress(rest, size).map_err(|_| Error::Protocol("not a sync message"))
}

pub(crate) struct Reader<'a>(pub &'a [u8]);

impl<'a> Reader<'a> {
    #[inline]
    pub fn byte(&mut self) -> Result<u8> {
        let (first, rest) = self.0.split_first().ok_or(Error::Protocol("ends early"))?;
        self.0 = rest;
        Ok(*first)
    }
    #[inline]
    pub fn uint(&mut self) -> Result<u64> {
        let (mut n, mut shift) = (0u64, 0);
        loop {
            let b = self.byte()?;
            if shift > 63 {
                return Err(Error::Protocol("number too long"));
            }
            n |= ((b & 127) as u64) << shift;
            if b < 128 {
                return Ok(n);
            }
            shift += 7;
        }
    }
    pub fn int(&mut self) -> Result<i64> {
        let n = self.uint()?;
        Ok((n >> 1) as i64 ^ -((n & 1) as i64))
    }
    #[inline]
    fn take(&mut self, n: u64) -> Result<&'a [u8]> {
        if n > self.0.len() as u64 {
            return Err(Error::Protocol("ends early"));
        }
        let (a, b) = self.0.split_at(n as usize);
        self.0 = b;
        Ok(a)
    }
    pub fn bytes(&mut self) -> Result<&'a [u8]> {
        let n = self.uint()?;
        self.take(n)
    }
    pub fn str(&mut self) -> Result<&'a str> {
        utf8(self.bytes()?)
    }
    pub fn strs(&mut self) -> Result<Vec<&'a str>> {
        (0..self.uint()?).map(|_| self.str()).collect()
    }
    /// An index below `len`.
    pub fn index(&mut self, len: usize) -> Result<usize> {
        let i = self.uint()?;
        if i < len as u64 { Ok(i as usize) } else { Err(Error::Protocol("unknown table or column")) }
    }
    #[inline]
    pub fn value(&mut self) -> Result<V<'a>> {
        let tag = self.uint()?;
        if tag & 3 == 3 {
            return Ok(V::Text(utf8(self.take(tag >> 2)?)?));
        }
        Ok(match tag {
            0 => V::Null,
            1 => V::Int(self.int()?),
            2 => V::Real(f64::from_le_bytes(self.take(8)?.try_into().expect("8 bytes"))),
            4 => V::Blob(self.bytes()?),
            _ => return Err(Error::Protocol("unknown value type")),
        })
    }
}

fn utf8(b: &[u8]) -> Result<&str> {
    std::str::from_utf8(b).map_err(|_| Error::Protocol("text is not UTF-8"))
}

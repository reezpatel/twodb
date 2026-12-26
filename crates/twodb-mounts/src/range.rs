use std::fmt;

/// An inclusive byte range in a file of known size.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct ByteRange {
    pub start: u64,
    pub end: u64,
}

impl ByteRange {
    pub fn new(start: u64, end: u64) -> std::result::Result<Self, RangeError> {
        if start <= end { Ok(Self { start, end }) } else { Err(RangeError::Invalid) }
    }

    /// Inclusive-end length; a full `u64` address space cannot be represented and is rejected.
    pub fn len(self) -> std::result::Result<u64, RangeError> {
        self.end.checked_sub(self.start).and_then(|n| n.checked_add(1)).ok_or(RangeError::Invalid)
    }
}

/// A validated whole-file response or one HTTP 206 range.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RangeHeader {
    All { size: u64 },
    Single { range: ByteRange, file_size: u64 },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RangeError {
    /// Malformed, multiple, or otherwise unsupported Range syntax: ignore it or return 400 by policy.
    Invalid,
    /// No selected byte exists: return 416 and `Content-Range: bytes */<size>`.
    Unsatisfiable,
}

impl RangeHeader {
    /// Parses exactly one RFC 9110 bytes range. Coalescing/multiple ranges are not implemented.
    pub fn parse(header: Option<&str>, file_size: u64) -> std::result::Result<Self, RangeError> {
        let Some(header) = header else { return Ok(Self::All { size: file_size }) };
        let spec = header.strip_prefix("bytes=").ok_or(RangeError::Invalid)?;
        if spec.is_empty() || spec.contains(',') || spec.bytes().any(|b| b.is_ascii_whitespace()) {
            return Err(RangeError::Invalid);
        }
        let (first, last) = spec.split_once('-').ok_or(RangeError::Invalid)?;
        if first.is_empty() {
            let count: u64 = last.parse().map_err(|_| RangeError::Invalid)?;
            if count == 0 || file_size == 0 {
                return Err(RangeError::Unsatisfiable);
            }
            let count = count.min(file_size);
            return Ok(Self::Single { range: ByteRange { start: file_size - count, end: file_size - 1 }, file_size });
        }
        let start: u64 = first.parse().map_err(|_| RangeError::Invalid)?;
        let end = if last.is_empty() {
            if start >= file_size {
                return Err(RangeError::Unsatisfiable);
            }
            file_size - 1
        } else {
            let end: u64 = last.parse().map_err(|_| RangeError::Invalid)?;
            if start > end {
                return Err(RangeError::Invalid);
            }
            if start >= file_size {
                return Err(RangeError::Unsatisfiable);
            }
            end.min(file_size - 1)
        };
        Ok(Self::Single { range: ByteRange { start, end }, file_size })
    }

    pub fn file_size(self) -> u64 {
        match self {
            Self::All { size } | Self::Single { file_size: size, .. } => size,
        }
    }

    pub fn offset(self) -> u64 {
        match self {
            Self::All { .. } => 0,
            Self::Single { range, .. } => range.start,
        }
    }

    pub fn len(self) -> u64 {
        match self {
            Self::All { size } => size,
            Self::Single { range, .. } => range.len().expect("a range within a u64-sized file has a length"),
        }
    }

    pub fn is_partial(self) -> bool {
        matches!(self, Self::Single { .. })
    }

    pub fn content_range(self) -> Option<String> {
        match self {
            Self::All { .. } => None,
            Self::Single { range, file_size } => Some(format!("bytes {}-{}/{}", range.start, range.end, file_size)),
        }
    }

    pub fn unsatisfied_content_range(file_size: u64) -> String {
        format!("bytes */{file_size}")
    }
}

impl fmt::Display for RangeError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::Invalid => "Only one valid bytes range is supported.",
            Self::Unsatisfiable => "The requested bytes are outside the file.",
        })
    }
}
impl std::error::Error for RangeError {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn single_ranges_match_http_semantics() {
        let one = |s| RangeHeader::parse(Some(s), 10);
        assert_eq!(one("bytes=0-4").unwrap().len(), 5);
        assert_eq!(one("bytes=5-").unwrap().offset(), 5);
        assert_eq!(one("bytes=7-100").unwrap().content_range().unwrap(), "bytes 7-9/10");
        assert_eq!(one("bytes=-3").unwrap().offset(), 7);
        assert_eq!(one("bytes=-30").unwrap().len(), 10);
        assert_eq!(one("bytes=10-").unwrap_err(), RangeError::Unsatisfiable);
        assert_eq!(one("bytes=-0").unwrap_err(), RangeError::Unsatisfiable);
        assert_eq!(RangeHeader::parse(Some("bytes=0-"), 0).unwrap_err(), RangeError::Unsatisfiable);
        for bad in ["items=0-1", "bytes=", "bytes=1", "bytes=1-2,4-5", "bytes=2-1", "bytes=-", "bytes=a-b", "bytes= 1-2", "bytes=1-2-3"] {
            assert_eq!(one(bad).unwrap_err(), RangeError::Invalid, "{bad}");
        }
        assert_eq!(RangeHeader::parse(None, 0).unwrap().len(), 0);
    }
}

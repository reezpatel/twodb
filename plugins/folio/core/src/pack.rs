//! Makes the text of a page small.
use flate2::{Compression, read::DeflateDecoder, write::DeflateEncoder};
use std::io::{Read, Write};
use twodb_contract::{Error, Result, serde::{Serialize, de::DeserializeOwned}};

pub fn pack(value: &impl Serialize) -> Result<Vec<u8>> {
    let mut out = DeflateEncoder::new(vec![], Compression::fast());
    let json = serde_json::to_vec(value).map_err(Error::internal)?;
    out.write_all(&json).and_then(|_| out.finish()).map_err(Error::internal)
}
pub fn unpack<T: DeserializeOwned>(bytes: &[u8]) -> Result<T> {
    let mut json = vec![];
    DeflateDecoder::new(bytes).read_to_end(&mut json).map_err(Error::internal)?;
    serde_json::from_slice(&json).map_err(Error::internal)
}

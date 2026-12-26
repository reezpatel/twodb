//! The websites are part of the program, so build it again when they were.
fn main() {
    for site in ["twodb-hub", "cord", "decode", "engage", "folio", "layers", "keeper", "publish", "tacktick", "unpack"] {
        println!("cargo:rerun-if-changed=../../webapp/{site}/dist");
    }
}

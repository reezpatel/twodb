//! The websites are part of the program, so build it again when they were.
fn main() {
    for site in ["twodb-hub", "cord", "decode", "engage", "folio", "kinetic", "layers", "membrain", "keeper", "publish", "tacktick", "unpack", "twodrive"] {
        println!("cargo:rerun-if-changed=../../webapp/{site}/dist");
    }
}

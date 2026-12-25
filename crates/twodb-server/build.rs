//! The websites are part of the program, so build it again when they were.
fn main() {
    for site in ["twodb-hub", "cord", "engage", "tacktick"] {
        println!("cargo:rerun-if-changed=../../webapp/{site}/dist");
    }
}

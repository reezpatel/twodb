//! The hub is part of the program, so build it again when the hub was.
fn main() {
    println!("cargo:rerun-if-changed=../../webapp/twodb-hub/dist");
}

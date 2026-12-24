//! The websites are part of the program, so build it again when they were.
fn main() {
    println!("cargo:rerun-if-changed=../../webapp/twodb-hub/dist");
    println!("cargo:rerun-if-changed=../../webapp/engage/dist");
}

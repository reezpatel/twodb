//! The same as the program `decode-acp`, which cargo does not build for the tests of another crate.
fn main() -> std::process::ExitCode {
    decode_acp::main()
}

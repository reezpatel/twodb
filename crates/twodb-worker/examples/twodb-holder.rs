//! The same as the program of `twodb-holder`, which cargo does not build for the tests of another crate.
fn main() -> std::process::ExitCode {
    twodb_holder::main(std::env::args_os().skip(1))
}

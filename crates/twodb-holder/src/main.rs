use std::process::ExitCode;

fn main() -> ExitCode {
    twodb_holder::main(std::env::args_os().skip(1))
}

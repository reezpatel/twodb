/// All plugins of the server: `k.plugin::<Example>().plugin::<Second>()`.
fn main() -> std::process::ExitCode {
    twodb_server::program(|k| k)
}

use tracing_subscriber::EnvFilter;
use twodb_hub::{config::Config, server};

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| EnvFilter::new("twodb_hub=info,tower_http=info")),
        )
        .with_target(false)
        .init();
    let config = match Config::from_env() {
        Ok(config) => config,
        Err(error) => {
            eprintln!("TwoDB Hub configuration error: {error}");
            std::process::exit(2);
        }
    };
    if let Err(error) = server::serve(config).await {
        tracing::error!(error = %error, "TwoDB Hub stopped");
        std::process::exit(1);
    }
}

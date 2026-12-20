use axum::{
    Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use serde::Serialize;

#[derive(Debug, thiserror::Error)]
pub enum HubError {
    #[error("{message}")]
    Api {
        code: &'static str,
        message: String,
        retryable: bool,
    },
    #[error("database error: {0}")]
    Database(#[from] rusqlite::Error),
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
    #[error("{0}")]
    Configuration(String),
    #[error("{0}")]
    Internal(String),
}

#[derive(Debug, Clone, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ErrorBody {
    pub code: String,
    pub message: String,
    pub retryable: bool,
}

impl HubError {
    pub fn new(code: &'static str, message: impl Into<String>, retryable: bool) -> Self {
        Self::Api {
            code,
            message: message.into(),
            retryable,
        }
    }
    pub fn invalid_input(message: impl Into<String>) -> Self {
        Self::new("invalid_input", message, false)
    }
    pub fn unauthenticated(message: impl Into<String>) -> Self {
        Self::new("unauthenticated", message, false)
    }
    pub fn permission_denied(message: impl Into<String>) -> Self {
        Self::new("permission_denied", message, false)
    }
    pub fn not_found(message: impl Into<String>) -> Self {
        Self::new("not_found", message, false)
    }
    pub fn conflict(message: impl Into<String>) -> Self {
        Self::new("conflict", message, false)
    }
    pub fn configuration(message: impl Into<String>) -> Self {
        Self::Configuration(message.into())
    }
    pub fn internal(message: impl Into<String>) -> Self {
        Self::Internal(message.into())
    }
    pub fn internal_error(error: impl std::fmt::Display) -> Self {
        Self::Internal(error.to_string())
    }
    pub fn code(&self) -> &str {
        match self {
            Self::Api { code, .. } => code,
            Self::Configuration(_) => "configuration_error",
            Self::Database(_) => "database_unavailable",
            Self::Io(_) => "storage_unavailable",
            Self::Internal(_) => "internal_error",
        }
    }
    pub fn status_code(&self) -> StatusCode {
        match self {
            Self::Api { code, .. } => match *code {
                "invalid_input" => StatusCode::BAD_REQUEST,
                "workbench_limit_exceeded" => StatusCode::FORBIDDEN,
                "unauthenticated" => StatusCode::UNAUTHORIZED,
                "permission_denied" => StatusCode::FORBIDDEN,
                "not_found" => StatusCode::NOT_FOUND,
                "conflict" => StatusCode::CONFLICT,
                "database_count_exceeded"
                | "database_quota_exceeded"
                | "storage_quota_exceeded"
                | "object_too_large" => StatusCode::PAYLOAD_TOO_LARGE,
                "rate_limited" => StatusCode::TOO_MANY_REQUESTS,
                "turso_not_configured"
                | "resource_not_ready"
                | "storage_unavailable"
                | "database_unavailable" => StatusCode::SERVICE_UNAVAILABLE,
                _ => StatusCode::INTERNAL_SERVER_ERROR,
            },
            Self::Database(_) | Self::Io(_) => StatusCode::SERVICE_UNAVAILABLE,
            Self::Configuration(_) | Self::Internal(_) => StatusCode::INTERNAL_SERVER_ERROR,
        }
    }
    pub fn body(&self) -> ErrorBody {
        match self {
            Self::Api {
                code,
                message,
                retryable,
            } => ErrorBody {
                code: (*code).to_owned(),
                message: message.clone(),
                retryable: *retryable,
            },
            Self::Configuration(message) => ErrorBody {
                code: self.code().into(),
                message: message.clone(),
                retryable: false,
            },
            _ => ErrorBody {
                code: self.code().into(),
                message: "The service could not complete this request".into(),
                retryable: true,
            },
        }
    }
}

impl IntoResponse for HubError {
    fn into_response(self) -> Response {
        let status = self.status_code();
        if matches!(self, Self::Database(_) | Self::Io(_) | Self::Internal(_)) {
            tracing::error!(error = %self, code = self.code(), "request failed");
        }
        (status, Json(serde_json::json!({"error": self.body()}))).into_response()
    }
}

pub type HubResult<T> = Result<T, HubError>;

//! Describes types to programs in other languages.
use crate::{FileId, Id, Json};
use schemars::{JsonSchema, Schema, SchemaGenerator, json_schema};
use std::{any::type_name, borrow::Cow};

/// What goes in and out of a method.
#[derive(Debug, Clone)]
pub struct MethodSchemas {
    pub request: Schema,
    /// Of one piece, if the method streams.
    pub reply: Schema,
    pub errors: Vec<ErrorInfo>,
}
#[derive(Debug, Clone)]
pub struct ErrorInfo {
    pub code: String,
    pub message: &'static str,
    /// The name and type of each value in `data`.
    pub data: Vec<(&'static str, Schema)>,
}

/// `Id<example_api::Item>` -> `Item`
fn marker<T>() -> &'static str {
    let name = type_name::<T>();
    name.split('<').next().unwrap_or(name).rsplit("::").next().unwrap_or(name)
}
impl<T> JsonSchema for Id<T> {
    fn inline_schema() -> bool {
        true
    }
    fn schema_name() -> Cow<'static, str> {
        format!("{}Id", marker::<T>()).into()
    }
    fn json_schema(_: &mut SchemaGenerator) -> Schema {
        json_schema!({ "type": "string", "format": "ulid", "x-id": marker::<T>() })
    }
}
impl JsonSchema for FileId {
    fn inline_schema() -> bool {
        true
    }
    fn schema_name() -> Cow<'static, str> {
        "FileId".into()
    }
    fn json_schema(g: &mut SchemaGenerator) -> Schema {
        Id::<crate::file::File>::json_schema(g)
    }
}
impl<T: JsonSchema> JsonSchema for Json<T> {
    fn inline_schema() -> bool {
        T::inline_schema()
    }
    fn schema_name() -> Cow<'static, str> {
        T::schema_name()
    }
    fn schema_id() -> Cow<'static, str> {
        T::schema_id()
    }
    fn json_schema(g: &mut SchemaGenerator) -> Schema {
        T::json_schema(g)
    }
}

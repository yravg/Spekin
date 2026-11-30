//! The database of the `conversations` group and JavaScript's reading of values, which decides
//! what is stored and answered: the engine binds every number as a float, keeps what a column's
//! type makes of it, and refuses booleans and objects.

use std::path::Path;

use rusqlite::types::{Value as Sql, ValueRef};
use rusqlite::{Connection, OpenFlags, Row};
use serde_json::{Map, Number, Value};

use crate::projects::{Refusal, engine_db};

const SCHEMA: &str = include_str!("schema.sql");

/// A database failure, in the words of the engine's own records.
pub(crate) fn failed(error: rusqlite::Error) -> Refusal {
    engine_db::failed(error)
}

/// This server's own database of conversations, used only without an engine's: made when first
/// needed.
pub(crate) fn open_own(path: &Path) -> Result<Connection, Refusal> {
    if let Some(folder) = path.parent() {
        std::fs::create_dir_all(folder).map_err(|e| {
            Refusal::new(
                axum::http::StatusCode::INTERNAL_SERVER_ERROR,
                "INTERNAL_ERROR",
                format!("cannot make the data folder: {}", e.kind()),
            )
        })?;
    }
    let flags = OpenFlags::SQLITE_OPEN_READ_WRITE
        | OpenFlags::SQLITE_OPEN_CREATE
        | OpenFlags::SQLITE_OPEN_NO_MUTEX;
    let db = Connection::open_with_flags(path, flags).map_err(failed)?;
    engine_db::prepare(&db)?;
    db.execute_batch(SCHEMA).map_err(failed)?;
    Ok(db)
}

/// What the engine's foreign keys remove with a project, in this server's own database.
pub(crate) fn forget_project(db: &Connection, project: &str) -> Result<(), Refusal> {
    for table in [
        "conversations",
        "preview_comments",
        "chat_artifact_snapshots",
        "workspace_artifacts",
    ] {
        db.execute(
            &format!("DELETE FROM {table} WHERE project_id = ?1"),
            [project],
        )
        .map_err(failed)?;
    }
    Ok(())
}

/// A JSON value as the engine's database driver binds it. An absent value is `NULL`.
pub(crate) fn bind(value: Option<&Value>) -> Result<Sql, Refusal> {
    match value {
        None | Some(Value::Null) => Ok(Sql::Null),
        Some(Value::String(text)) => Ok(Sql::Text(text.clone())),
        Some(Value::Number(number)) => Ok(Sql::Real(number.as_f64().unwrap_or(f64::NAN))),
        Some(_) => Err(Refusal::new(
            axum::http::StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "TypeError: SQLite3 can only bind numbers, strings, bigints, buffers, and null",
        )),
    }
}

/// A float as JSON writes it in JavaScript: a whole number without a fraction.
pub(crate) fn number(value: f64) -> Value {
    const SAFE: f64 = 9_007_199_254_740_991.0;
    if value.fract() == 0.0 && value.abs() <= SAFE {
        return Value::from(value as i64);
    }
    Number::from_f64(value).map_or(Value::Null, Value::Number)
}

/// A column's value, whatever the column's type; `None` for `NULL`.
pub(crate) fn column(row: &Row<'_>, name: &str) -> rusqlite::Result<Option<Value>> {
    Ok(match row.get_ref(name)? {
        ValueRef::Null | ValueRef::Blob(_) => None,
        ValueRef::Integer(i) => Some(Value::from(i)),
        ValueRef::Real(f) => Some(number(f)),
        ValueRef::Text(t) => Some(Value::from(String::from_utf8_lossy(t).into_owned())),
    })
}

/// A text column; `None` for `NULL` or another type.
pub(crate) fn text(row: &Row<'_>, name: &str) -> rusqlite::Result<Option<String>> {
    Ok(match column(row, name)? {
        Some(Value::String(text)) => Some(text),
        _ => None,
    })
}

/// JavaScript's `if (value)`.
pub(crate) fn truthy(value: Option<&Value>) -> bool {
    match value {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().is_some_and(|f| f != 0.0),
        Some(Value::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}

/// JavaScript's `Number(value)` for the values a request or a column holds.
pub(crate) fn js_number(value: Option<&Value>) -> f64 {
    match value {
        None => f64::NAN,
        Some(Value::Null) => 0.0,
        Some(Value::Bool(b)) => f64::from(u8::from(*b)),
        Some(Value::Number(n)) => n.as_f64().unwrap_or(f64::NAN),
        Some(Value::String(s)) => match s.trim() {
            "" => 0.0,
            // Rust also reads "inf" and "nan", which JavaScript does not.
            t if t
                .bytes()
                .any(|b| b.is_ascii_alphabetic() && !matches!(b, b'e' | b'E')) =>
            {
                f64::NAN
            }
            t => t.parse().unwrap_or(f64::NAN),
        },
        Some(_) => f64::NAN,
    }
}

/// The text of a stored JSON column, parsed; `None` when empty or unreadable.
pub(crate) fn parsed(text: Option<&Value>) -> Option<Value> {
    match text {
        Some(Value::String(s)) if !s.is_empty() => serde_json::from_str(s).ok(),
        _ => None,
    }
}

/// Set a key, or leave it out, as JSON leaves out `undefined`.
pub(crate) fn put(map: &mut Map<String, Value>, key: &str, value: Option<Value>) {
    match value {
        Some(value) => {
            map.insert(key.into(), value);
        }
        None => {
            map.remove(key);
        }
    }
}

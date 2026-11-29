//! Why a file operation failed, with the words the engine's answers use (Node's error texts).

use std::path::Path;

use spekin_core::StoreError;

#[derive(Debug)]
pub(crate) struct Fail {
    /// Node's error code, such as `ENOENT`; empty for a refusal of the engine's own.
    pub code: &'static str,
    pub message: String,
}

impl Fail {
    pub fn coded(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }

    pub fn other(message: impl Into<String>) -> Self {
        Self::coded("", message)
    }

    /// Node's message for a failed system call on `path`.
    pub fn io(error: &std::io::Error, call: &str, path: &Path) -> Self {
        use std::io::ErrorKind;
        let (code, text) = match error.kind() {
            ErrorKind::NotFound => ("ENOENT", "no such file or directory"),
            ErrorKind::NotADirectory => ("ENOTDIR", "not a directory"),
            ErrorKind::IsADirectory => ("EISDIR", "illegal operation on a directory"),
            ErrorKind::PermissionDenied => ("EACCES", "permission denied"),
            ErrorKind::AlreadyExists => ("EEXIST", "file already exists"),
            ErrorKind::DirectoryNotEmpty => ("ENOTEMPTY", "directory not empty"),
            ErrorKind::InvalidFilename => ("ENAMETOOLONG", "name too long"),
            _ => ("EIO", "i/o error"),
        };
        Self::coded(code, format!("{code}: {text}, {call} '{}'", path.display()))
    }

    pub fn is_missing(&self) -> bool {
        self.code == "ENOENT"
    }

    /// `String(error)` in the engine.
    pub fn titled(&self) -> String {
        format!("Error: {}", self.message)
    }
}

impl From<StoreError> for Fail {
    fn from(error: StoreError) -> Self {
        Self::other(error.to_string())
    }
}

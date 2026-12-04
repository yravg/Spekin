//! The tool input path scanner (`tool-input-path-scanner.ts`): it reads the target path of a file
//! write out of the tool's JSON arguments while they still stream, and for whole-file writes counts
//! the lines of `content` as they arrive. It walks UTF-16 units, as the daemon's string does.

/// `FILE_WRITE_TOOLS`: tools whose arguments name a file they are about to write.
const FILE_WRITE_TOOLS: [&str; 6] = [
    "Write",
    "Edit",
    "MultiEdit",
    "NotebookEdit",
    "write_file",
    "replace",
];
/// `PATH_KEYS`: argument keys that hold that file's path.
const PATH_KEYS: [&str; 4] = ["file_path", "notebook_path", "filePath", "path"];
/// `COUNT_REPORT_STEP_CHARS`: content characters between two line counts.
const COUNT_STEP: usize = 512;
/// `MAX_PATH_CHARS`.
const MAX_PATH: usize = 4096;
/// `MAX_KEY_CHARS`.
const MAX_KEY: usize = 64;
/// `SCAN_BUDGET_BYTES` (counted in UTF-16 units, as the daemon does).
const SCAN_BUDGET: usize = 1 << 18;

/// What the string being read is (`Capture`).
#[derive(Clone, Copy, PartialEq, Eq)]
enum Capture {
    None,
    Key,
    Path,
    Content,
}

/// What one fragment newly established (`ToolInputScanUpdate`).
pub(crate) struct ScanUpdate {
    pub(crate) path: Option<String>,
    pub(crate) lines: Option<f64>,
}

/// The resumable scanner (`JsonPathScanner`).
pub(crate) struct PathScanner {
    counts_lines: bool,
    scanned: usize,
    depth: i64,
    closed: bool,
    in_string: bool,
    capture: Capture,
    buf: Vec<u16>,
    overflowed: bool,
    escaping: bool,
    unicode: Option<Vec<u16>>,
    last_significant: Option<u16>,
    pending_key: Option<String>,
    expect_colon: bool,
    expect_path_value: bool,
    expect_content_value: bool,
    path_found: bool,
    content_seen: bool,
    content_closed: bool,
    newlines: usize,
    chars_since_report: usize,
    reported_lines: Option<usize>,
}

/// `createToolInputPathScanner(name)`: a scanner for a file-writing tool, `None` for any other.
pub(crate) fn scanner_for(name: Option<&str>) -> Option<PathScanner> {
    let name = name.filter(|name| FILE_WRITE_TOOLS.contains(name))?;
    let lower = name.to_lowercase();
    Some(PathScanner::new(lower == "write" || lower == "write_file"))
}

const QUOTE: u16 = b'"' as u16;
const BACKSLASH: u16 = b'\\' as u16;
const NEWLINE: u16 = b'\n' as u16;

impl PathScanner {
    /// `new JsonPathScanner(countsLines)`.
    fn new(counts_lines: bool) -> Self {
        PathScanner {
            counts_lines,
            scanned: 0,
            depth: 0,
            closed: false,
            in_string: false,
            capture: Capture::None,
            buf: Vec::new(),
            overflowed: false,
            escaping: false,
            unicode: None,
            last_significant: None,
            pending_key: None,
            expect_colon: false,
            expect_path_value: false,
            expect_content_value: false,
            path_found: false,
            content_seen: false,
            content_closed: false,
            newlines: 0,
            chars_since_report: 0,
            reported_lines: None,
        }
    }

    /// `push(fragment)`: the path the first time it is complete and/or a throttled line count.
    pub(crate) fn push(&mut self, fragment: &str) -> Option<ScanUpdate> {
        if self.closed {
            return None;
        }
        let units: Vec<u16> = fragment.encode_utf16().collect();
        self.scanned += units.len();
        if self.scanned > SCAN_BUDGET && !self.path_found && !self.content_seen {
            self.closed = true;
            return None;
        }
        let mut path = None;
        for unit in units {
            let found = self.step(unit);
            if found.is_some() && path.is_none() {
                path = found;
                self.path_found = true;
            }
            if self.closed {
                break;
            }
        }
        let lines = self.due_line_count();
        if path.is_none() && lines.is_none() {
            return None;
        }
        #[allow(clippy::cast_precision_loss)] // A line count, far below 2^53.
        let lines = lines.map(|n| n as f64);
        Some(ScanUpdate { path, lines })
    }

    /// `dueLineCount`: a line count when the throttle lets one through or the content has closed.
    fn due_line_count(&mut self) -> Option<usize> {
        if !self.counts_lines || !self.path_found || !self.content_seen {
            return None;
        }
        let lines = self.newlines + 1;
        if self.content_closed {
            if self.reported_lines == Some(lines) {
                return None;
            }
            self.reported_lines = Some(lines);
            return Some(lines);
        }
        if self.chars_since_report < COUNT_STEP {
            return None;
        }
        if self
            .reported_lines
            .is_some_and(|reported| lines <= reported)
        {
            return None;
        }
        self.chars_since_report = 0;
        self.reported_lines = Some(lines);
        Some(lines)
    }

    /// `step`: one UTF-16 unit outside or inside a string.
    fn step(&mut self, ch: u16) -> Option<String> {
        if self.in_string {
            return self.step_in_string(ch);
        }
        if ch == QUOTE {
            self.in_string = true;
            self.buf.clear();
            self.overflowed = false;
            let after_open = matches!(self.last_significant, Some(c) if c == u16::from(b'{') || c == u16::from(b','));
            if self.depth == 1 && after_open {
                self.capture = Capture::Key;
            } else if self.expect_path_value {
                self.capture = Capture::Path;
            } else if self.expect_content_value {
                self.capture = Capture::Content;
                self.content_seen = true;
            } else {
                self.capture = Capture::None;
            }
            self.expect_path_value = false;
            self.expect_content_value = false;
            return None;
        }
        if b" \t\n\r".iter().any(|b| u16::from(*b) == ch) {
            return None;
        }
        let colon = u16::from(b':');
        if ch == u16::from(b'{') || ch == u16::from(b'[') {
            self.depth += 1;
        } else if ch == u16::from(b'}') || ch == u16::from(b']') {
            self.depth -= 1;
            if self.depth <= 0 {
                self.closed = true;
            }
        } else if ch == colon && self.expect_colon {
            self.expect_colon = false;
            let key = self.pending_key.as_deref();
            self.expect_path_value =
                !self.path_found && key.is_some_and(|key| PATH_KEYS.contains(&key));
            self.expect_content_value =
                self.counts_lines && !self.content_seen && key == Some("content");
            self.pending_key = None;
        }
        if ch != colon {
            self.expect_colon = false;
            self.pending_key = None;
        }
        if ch != colon && ch != QUOTE {
            self.expect_path_value = false;
            self.expect_content_value = false;
        }
        self.last_significant = Some(ch);
        None
    }

    /// `stepInString`: one unit inside a string, with escapes that may be split across fragments.
    fn step_in_string(&mut self, ch: u16) -> Option<String> {
        if let Some(mut unicode) = self.unicode.take() {
            unicode.push(ch);
            if unicode.len() < 4 {
                self.unicode = Some(unicode);
                return None;
            }
            match parse_int_16(&String::from_utf16_lossy(&unicode)) {
                // `String.fromCharCode` keeps the low 16 bits.
                #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
                Some(code) => self.append(code.rem_euclid(65536) as u16),
                None => self.abandon(),
            }
            return None;
        }
        if self.escaping {
            self.escaping = false;
            if ch == u16::from(b'u') {
                self.unicode = Some(Vec::new());
                return None;
            }
            let plain = match u8::try_from(ch).ok() {
                Some(b'n') => u16::from(b'\n'),
                Some(b't') => u16::from(b'\t'),
                Some(b'r') => u16::from(b'\r'),
                Some(b'b') => 8,
                Some(b'f') => 12,
                _ => ch,
            };
            self.append(plain);
            return None;
        }
        if ch == BACKSLASH {
            self.escaping = true;
            return None;
        }
        if ch != QUOTE {
            self.append(ch);
            return None;
        }
        self.in_string = false;
        let captured = self.capture;
        let value = std::mem::take(&mut self.buf);
        let overflowed = self.overflowed;
        self.capture = Capture::None;
        self.overflowed = false;
        self.last_significant = Some(QUOTE);
        match captured {
            Capture::Key if !overflowed => {
                self.pending_key = Some(String::from_utf16_lossy(&value));
                self.expect_colon = true;
                None
            }
            Capture::Content => {
                self.content_closed = true;
                None
            }
            Capture::Path if !overflowed && !value.is_empty() => {
                Some(String::from_utf16_lossy(&value))
            }
            _ => None,
        }
    }

    /// `abandon`: stop reading the current string.
    fn abandon(&mut self) {
        self.capture = Capture::None;
        self.buf.clear();
        self.overflowed = true;
    }

    /// `append`: content is only counted; keys and paths are kept up to their limits.
    fn append(&mut self, ch: u16) {
        if self.capture == Capture::Content {
            self.chars_since_report += 1;
            if ch == NEWLINE {
                self.newlines += 1;
            }
            return;
        }
        if self.capture == Capture::None || self.overflowed {
            return;
        }
        let limit = if self.capture == Capture::Key {
            MAX_KEY
        } else {
            MAX_PATH
        };
        if self.buf.len() >= limit {
            self.buf.clear();
            self.overflowed = true;
            return;
        }
        self.buf.push(ch);
    }
}

/// `Number.parseInt(text, 16)`: leading whitespace, a sign, an optional `0x`, then the longest run
/// of hex digits; `None` (NaN) when there is none.
fn parse_int_16(text: &str) -> Option<i64> {
    let mut rest = text.trim_start_matches(super::json::is_js_space);
    let negative = rest.starts_with('-');
    if negative || rest.starts_with('+') {
        rest = &rest[1..];
    }
    if rest.starts_with("0x") || rest.starts_with("0X") {
        rest = &rest[2..];
    }
    let digits: String = rest.chars().take_while(char::is_ascii_hexdigit).collect();
    if digits.is_empty() {
        return None;
    }
    let value = i64::from_str_radix(&digits, 16).ok()?;
    Some(if negative { -value } else { value })
}

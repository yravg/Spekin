//! A finished run's events as the engine sends them again (`stream`, runtimes/runs.ts, and
//! `createSseResponse`, server.ts): `id`, `event` and `data` lines, the data as the journal
//! holds it.

use std::fmt::Write as _;

use super::journal::Record;
use crate::conversations::db::number;

/// JavaScript's `Number(text)`.
fn js_number(text: &str) -> f64 {
    let text = text.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}');
    if text.is_empty() {
        return 0.0;
    }
    for (prefix, radix) in [("0x", 16), ("0o", 8), ("0b", 2)] {
        if let Some(digits) = text
            .get(..2)
            .filter(|head| head.eq_ignore_ascii_case(prefix))
            .map(|_| &text[2..])
        {
            if digits.starts_with(['+', '-']) {
                return f64::NAN;
            }
            #[allow(clippy::cast_precision_loss)] // A cursor this large is past every event.
            return u128::from_str_radix(digits, radix).map_or(f64::NAN, |n| n as f64);
        }
    }
    // Rust also reads "inf" and "nan", which JavaScript does not.
    let plain = |b: u8| b.is_ascii_digit() || matches!(b, b'+' | b'-' | b'.' | b'e' | b'E');
    if text.bytes().all(plain) {
        text.parse().unwrap_or(f64::NAN)
    } else {
        f64::NAN
    }
}

/// Where the replay starts: the `Last-Event-ID` header, else the one `after` of the query. The
/// engine reads a repeated or nested `after` as no number.
pub(crate) fn cursor(header: Option<&str>, query: &str) -> f64 {
    let text = match header.filter(|text| !text.is_empty()) {
        Some(text) => Some(text.to_owned()),
        None => {
            let url = reqwest::Url::parse(&format!("http://run/?{query}"));
            let after: Vec<(String, String)> = url.map_or_else(
                |_| Vec::new(),
                |url| {
                    url.query_pairs()
                        .filter(|(key, _)| key == "after" || key.starts_with("after["))
                        .map(|(key, value)| (key.into_owned(), value.into_owned()))
                        .collect()
                },
            );
            match after.as_slice() {
                [(key, value)] if key == "after" => Some(value.clone()),
                _ => None,
            }
        }
    };
    let found = text.map_or(0.0, |text| js_number(&text));
    if found.is_finite() {
        found.max(0.0)
    } else {
        0.0
    }
}

fn frame(out: &mut String, record: &Record) {
    let data = record.raw.as_deref().unwrap_or("undefined");
    let _ = write!(
        out,
        "id: {}\nevent: {}\ndata: {data}\n\n",
        number(record.id),
        record.event
    );
}

/// The whole answer for a run that has ended: every record after the cursor, numbers only going up;
/// when none is left, the last one once more, so a client that reattaches hears the end. A journal
/// that no longer reaches back to the cursor answers nothing.
pub(crate) fn replay(events: &[Record], cursor: f64) -> String {
    let mut out = String::new();
    if events.first().is_some_and(|first| cursor < first.id - 1.0) {
        return out;
    }
    let mut last = cursor;
    for record in events {
        if record.id > last {
            last = record.id;
            frame(&mut out, record);
        }
    }
    if out.is_empty()
        && let Some(record) = events.last()
    {
        frame(&mut out, record);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::super::journal;
    use super::*;

    #[test]
    fn the_cursor_is_read_as_javascript_reads_a_number() {
        for (header, query, expected) in [
            (None, "", 0.0),
            (None, "after=3", 3.0),
            (None, "after=%203%20", 3.0),
            (None, "after=1e1", 10.0),
            (None, "after=0X10", 16.0),
            (None, "after=.5", 0.5),
            (None, "after=Infinity", 0.0),
            (None, "after=inf", 0.0),
            (None, "after=-2", 0.0),
            (None, "after=1&after=1", 0.0),
            (None, "after[x]=1", 0.0),
            (Some(""), "after=2", 2.0),
            (Some("4"), "after=2", 4.0),
            (Some("four"), "after=2", 0.0),
        ] {
            assert!(
                (cursor(header, query) - expected).abs() < f64::EPSILON,
                "{header:?} {query}"
            );
        }
    }

    #[test]
    fn numbers_only_go_up_and_a_journal_without_its_start_answers_nothing() {
        let line = |id: u32| format!("{{\"id\":{id},\"event\":\"e\"}}");
        let twice = journal::parse(&[line(1), line(1), line(3), line(2)].join("\n"));
        assert_eq!(
            replay(&twice, 0.0),
            "id: 1\nevent: e\ndata: undefined\n\nid: 3\nevent: e\ndata: undefined\n\n"
        );
        let late = journal::parse(&line(5));
        assert_eq!(replay(&late, 0.0), "");
        assert_eq!(replay(&late, 4.0), "id: 5\nevent: e\ndata: undefined\n\n");
        assert_eq!(replay(&[], 0.0), "");
    }
}

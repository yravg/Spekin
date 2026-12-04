//! A run's journal, `od/runs/<id>/events.jsonl`, as OpenDesign's daemon reads it back
//! (`readDurableRunEvents`, vendor/open-design/apps/daemon/src/runtimes/runs.ts): one JSON record a
//! line, `{"id","event","data","timestamp"}`. The `data` text is kept exactly as written, so the
//! event stream sends the bytes the daemon would.

use serde_json::Value;
use serde_json::value::RawValue;

/// One event of a run.
#[derive(Debug, Clone)]
pub(crate) struct Record {
    /// The event's number, from 1.
    pub id: f64,
    /// `start`, `agent`, `stdout`, `stderr`, `error`, `diagnostic`, `end`, …
    pub event: String,
    /// The `data` as a value (`Null` when the record has none).
    pub data: Value,
    /// The `data` exactly as the journal holds it; `None` when the record has none.
    pub raw: Option<String>,
    /// When it happened, in milliseconds; `None` when the record has no number there.
    pub timestamp: Option<f64>,
}

#[derive(serde::Deserialize)]
struct Line<'a> {
    id: Option<Value>,
    event: Option<Value>,
    #[serde(borrow, default)]
    data: Option<&'a RawValue>,
    timestamp: Option<Value>,
}

/// The records of a journal. A line that is not JSON empties the whole list, as in the engine; a
/// line without a finite `id` and a text `event` is left out.
pub(crate) fn parse(text: &str) -> Vec<Record> {
    let mut records = Vec::new();
    for line in text.split('\n').filter(|line| !line.is_empty()) {
        // `JSON.parse` takes any value; only an object can be a record.
        let Ok(value) = serde_json::from_str::<&RawValue>(line) else {
            return Vec::new();
        };
        if !value.get().starts_with('{') {
            continue;
        }
        let Ok(found) = serde_json::from_str::<Line<'_>>(value.get()) else {
            return Vec::new();
        };
        let (Some(id), Some(Value::String(event))) =
            (found.id.as_ref().and_then(Value::as_f64), found.event)
        else {
            continue;
        };
        let raw = found.data.map(|data| data.get().to_owned());
        let data = match &raw {
            Some(raw) => match serde_json::from_str(raw) {
                Ok(data) => data,
                Err(_) => return Vec::new(),
            },
            None => Value::Null,
        };
        records.push(Record {
            id,
            event,
            data,
            raw,
            timestamp: found.timestamp.as_ref().and_then(Value::as_f64),
        });
    }
    records
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_data_is_kept_as_written() {
        let text = "{\"id\":1,\"event\":\"start\",\"data\":{\"b\":1,\"a\":1e21,\"c\":\"\\u2028\"},\"timestamp\":5}\n\n";
        let records = parse(text);
        assert_eq!(records.len(), 1);
        assert_eq!(
            records[0].raw.as_deref(),
            Some("{\"b\":1,\"a\":1e21,\"c\":\"\\u2028\"}")
        );
        assert_eq!((records[0].id, records[0].timestamp), (1.0, Some(5.0)));
    }

    #[test]
    fn a_broken_line_empties_the_journal_and_a_record_without_a_number_is_left_out() {
        let good = "{\"id\":1,\"event\":\"start\",\"data\":{}}";
        assert!(parse(&format!("{good}\n{{\"id\":2,")).is_empty());
        let odd = format!("{good}\n{{\"id\":\"2\",\"event\":\"x\"}}\n7\n{{\"event\":\"x\"}}");
        assert_eq!(parse(&odd).len(), 1);
    }
}

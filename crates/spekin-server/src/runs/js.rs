//! JSON as OpenDesign's daemon (JavaScript) reads and writes it, for the records a run start writes
//! (OD-B9): `JSON.parse` keeps an object's keys in the order they came, except that keys which
//! are array indexes come first in ascending order, and a repeated key keeps its first place with
//! its last value; `JSON.stringify` writes numbers as JavaScript does (`1e+21`, `1e-7`) and leaves
//! out nothing else. serde_json's `Value` sorts keys, so it cannot write what the daemon writes.

use std::fmt::Write as _;

use serde::de::{self, Deserialize, Deserializer, MapAccess, SeqAccess, Visitor};

/// A JSON value with JavaScript's key order.
#[derive(Debug, Clone, PartialEq)]
pub(crate) enum Js {
    Null,
    Bool(bool),
    Num(f64),
    Str(String),
    Arr(Vec<Js>),
    Obj(Vec<(String, Js)>),
}

/// A key JavaScript orders as an array index: a canonical whole number below 2^32 - 1.
fn index_key(key: &str) -> Option<u32> {
    if key.is_empty() || key.len() > 10 || (key.len() > 1 && key.starts_with('0')) {
        return None;
    }
    if !key.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    key.parse::<u64>()
        .ok()
        .filter(|n| *n < u64::from(u32::MAX))
        .and_then(|n| u32::try_from(n).ok())
}

impl Js {
    /// An empty object.
    pub fn obj() -> Js {
        Js::Obj(Vec::new())
    }

    /// `JSON.parse`; `None` where it would throw. Numbers past f64 (`1e400`) are refused here,
    /// where JavaScript reads Infinity, and so is nesting past serde_json's 128 levels.
    pub fn parse(text: &str) -> Option<Js> {
        let mut de = serde_json::Deserializer::from_str(text);
        let value = Js::deserialize(&mut de).ok()?;
        de.end().ok()?;
        Some(value)
    }

    /// `JSON.stringify`.
    pub fn stringify(&self) -> String {
        let mut out = String::new();
        self.write(&mut out);
        out
    }

    fn write(&self, out: &mut String) {
        match self {
            Js::Null => out.push_str("null"),
            Js::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
            Js::Num(n) => out.push_str(&number(*n)),
            Js::Str(s) => quote(s, out),
            Js::Arr(items) => {
                out.push('[');
                for (i, item) in items.iter().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    item.write(out);
                }
                out.push(']');
            }
            Js::Obj(entries) => {
                out.push('{');
                for (i, (key, value)) in entries.iter().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    quote(key, out);
                    out.push(':');
                    value.write(out);
                }
                out.push('}');
            }
        }
    }

    /// `object[key] = value`: a key already there keeps its place.
    pub fn set(&mut self, key: &str, value: Js) {
        let Js::Obj(entries) = self else { return };
        if let Some(found) = entries.iter_mut().find(|(k, _)| k == key) {
            found.1 = value;
            return;
        }
        match index_key(key) {
            Some(n) => {
                let at = entries
                    .iter()
                    .position(|(k, _)| index_key(k).is_none_or(|m| m > n))
                    .unwrap_or(entries.len());
                entries.insert(at, (key.to_owned(), value));
            }
            None => entries.push((key.to_owned(), value)),
        }
    }

    /// Builder form of `set`.
    #[must_use]
    pub fn with(mut self, key: &str, value: impl Into<Js>) -> Js {
        self.set(key, value.into());
        self
    }

    pub fn get(&self, key: &str) -> Option<&Js> {
        match self {
            Js::Obj(entries) => entries.iter().find(|(k, _)| k == key).map(|(_, v)| v),
            _ => None,
        }
    }

    pub fn as_str(&self) -> Option<&str> {
        match self {
            Js::Str(s) => Some(s),
            _ => None,
        }
    }

    pub fn as_f64(&self) -> Option<f64> {
        match self {
            Js::Num(n) => Some(*n),
            _ => None,
        }
    }

    /// A non-array object (`isRecord` in the daemon).
    pub fn is_record(&self) -> bool {
        matches!(self, Js::Obj(_))
    }

    pub fn as_array(&self) -> Option<&Vec<Js>> {
        match self {
            Js::Arr(items) => Some(items),
            _ => None,
        }
    }

    /// JavaScript truthiness.
    pub fn truthy(&self) -> bool {
        match self {
            Js::Null => false,
            Js::Bool(b) => *b,
            Js::Num(n) => *n != 0.0 && !n.is_nan(),
            Js::Str(s) => !s.is_empty(),
            Js::Arr(_) | Js::Obj(_) => true,
        }
    }

    /// The value as serde_json reads it (keys sorted), for checks that do not write it back.
    pub fn to_value(&self) -> serde_json::Value {
        serde_json::from_str(&self.stringify()).unwrap_or(serde_json::Value::Null)
    }
}

impl From<&str> for Js {
    fn from(s: &str) -> Js {
        Js::Str(s.to_owned())
    }
}
impl From<String> for Js {
    fn from(s: String) -> Js {
        Js::Str(s)
    }
}
impl From<bool> for Js {
    fn from(b: bool) -> Js {
        Js::Bool(b)
    }
}
impl From<f64> for Js {
    fn from(n: f64) -> Js {
        Js::Num(n)
    }
}
impl From<i64> for Js {
    fn from(n: i64) -> Js {
        #[allow(clippy::cast_precision_loss)] // As JavaScript holds it.
        Js::Num(n as f64)
    }
}
impl<T: Into<Js>> From<Option<T>> for Js {
    fn from(v: Option<T>) -> Js {
        v.map_or(Js::Null, Into::into)
    }
}

/// `JSON.stringify` of a string.
fn quote(s: &str, out: &mut String) {
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            '\u{8}' => out.push_str("\\b"),
            '\u{c}' => out.push_str("\\f"),
            c if (c as u32) < 0x20 => {
                let _ = write!(out, "\\u{:04x}", c as u32);
            }
            c => out.push(c),
        }
    }
    out.push('"');
}

/// JavaScript's `String(number)` for a finite number, `null` otherwise (as `JSON.stringify`).
pub(crate) fn number(n: f64) -> String {
    if !n.is_finite() {
        return "null".to_owned();
    }
    if n == 0.0 {
        return "0".to_owned();
    }
    // Rust writes the shortest digits that read back the same, as JavaScript does.
    let sci = format!("{:e}", n.abs());
    let (mantissa, exp) = sci.split_once('e').unwrap_or((&sci, "0"));
    let digits: String = mantissa.chars().filter(char::is_ascii_digit).collect();
    let k = i64::try_from(digits.len()).unwrap_or(0);
    let n_pos = exp.parse::<i64>().unwrap_or(0) + 1;
    let sign = if n < 0.0 { "-" } else { "" };
    let body = if k <= n_pos && n_pos <= 21 {
        format!(
            "{digits}{}",
            "0".repeat(usize::try_from(n_pos - k).unwrap_or(0))
        )
    } else if 0 < n_pos && n_pos <= 21 {
        let at = usize::try_from(n_pos).unwrap_or(0);
        format!("{}.{}", &digits[..at], &digits[at..])
    } else if -6 < n_pos && n_pos <= 0 {
        format!(
            "0.{}{digits}",
            "0".repeat(usize::try_from(-n_pos).unwrap_or(0))
        )
    } else {
        let e = n_pos - 1;
        let e_sign = if e < 0 { '-' } else { '+' };
        if k == 1 {
            format!("{digits}e{e_sign}{}", e.abs())
        } else {
            format!("{}.{}e{e_sign}{}", &digits[..1], &digits[1..], e.abs())
        }
    };
    format!("{sign}{body}")
}

impl<'de> Deserialize<'de> for Js {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Js, D::Error> {
        d.deserialize_any(JsVisitor)
    }
}

struct JsVisitor;

impl<'de> Visitor<'de> for JsVisitor {
    type Value = Js;
    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("JSON")
    }
    fn visit_unit<E: de::Error>(self) -> Result<Js, E> {
        Ok(Js::Null)
    }
    fn visit_bool<E: de::Error>(self, b: bool) -> Result<Js, E> {
        Ok(Js::Bool(b))
    }
    #[allow(clippy::cast_precision_loss)] // JavaScript reads every number as a float.
    fn visit_i64<E: de::Error>(self, n: i64) -> Result<Js, E> {
        Ok(Js::Num(n as f64))
    }
    #[allow(clippy::cast_precision_loss)]
    fn visit_u64<E: de::Error>(self, n: u64) -> Result<Js, E> {
        Ok(Js::Num(n as f64))
    }
    fn visit_f64<E: de::Error>(self, n: f64) -> Result<Js, E> {
        Ok(Js::Num(n))
    }
    fn visit_str<E: de::Error>(self, s: &str) -> Result<Js, E> {
        Ok(Js::Str(s.to_owned()))
    }
    fn visit_string<E: de::Error>(self, s: String) -> Result<Js, E> {
        Ok(Js::Str(s))
    }
    fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Js, A::Error> {
        let mut items = Vec::new();
        while let Some(item) = seq.next_element::<Js>()? {
            items.push(item);
        }
        Ok(Js::Arr(items))
    }
    fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Js, A::Error> {
        let mut obj = Js::obj();
        while let Some((key, value)) = map.next_entry::<String, Js>()? {
            obj.set(&key, value);
        }
        Ok(obj)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_are_written_as_javascript_writes_them() {
        for (n, s) in [
            (1.0, "1"),
            (-0.0, "0"),
            (1e21, "1e+21"),
            (1e20, "100000000000000000000"),
            (1.5e-7, "1.5e-7"),
            (0.000_001, "0.000001"),
            (123.456, "123.456"),
            (6.308_250_000_000_044, "6.308250000000044"),
            (1_796_389_617_728.280_5, "1796389617728.2805"),
            (f64::NAN, "null"),
        ] {
            assert_eq!(number(n), s, "{n}");
        }
    }

    #[test]
    fn keys_keep_javascript_order() {
        let v = Js::parse(r#"{"b":1,"2":0,"a":{"x":[1,"\u0001"]},"1":0,"b":3}"#).unwrap();
        assert_eq!(
            v.stringify(),
            r#"{"1":0,"2":0,"b":3,"a":{"x":[1,"\u0001"]}}"#
        );
    }
}

//! A stored run answer goes through serde_json and back. JavaScript (the daemon) prints the shortest
//! form that reads back as the same number, so Rust must read every float exactly or the two servers'
//! answers differ in the last digit (od-b8 live proof, 4 Dec 2026: checkerDurationMs 9.127375000000029).

#[test]
fn floats_survive_a_read_and_write_unchanged() {
    for text in [
        "9.127375000000029",
        "0.1",
        "1796391490357.123",
        "2.2250738585072014e-308",
        "0.30000000000000004",
        "123.45600000000002",
    ] {
        let value: serde_json::Value = serde_json::from_str(text).unwrap();
        let back = serde_json::to_string(&value).unwrap();
        let again: f64 = back.parse().unwrap();
        assert_eq!(
            again.to_bits(),
            text.parse::<f64>().unwrap().to_bits(),
            "{text} came back as {back}"
        );
    }
    let body = r#"{"metrics":{"checkerDurationMs":9.127375000000029}}"#;
    let value: serde_json::Value = serde_json::from_str(body).unwrap();
    assert_eq!(serde_json::to_string(&value).unwrap(), body);
}

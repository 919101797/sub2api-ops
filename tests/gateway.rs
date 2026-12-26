use ops::gateway::*;
#[test]
fn gateway_boundaries() {
    assert!(gateway_path("/api/v3/contents/generate"));
    assert!(!gateway_path("/api/v1/admin/users"));
    assert!(!gateway_path("/v1/../api/v1/admin"));
    assert!(accepts_events("application/json, text/event-stream;q=0.5"));
    assert!(!accepts_events("text/event-stream; q=0.00"));
}
#[test]
fn desktop_references() {
    let data=br#"{"input":[{"type":"function_call_output","namespace":"agent","name":"browser_tabs","output":"some\"text"},{"type":"function_call_output","namespace":"agent","name":"codex_apps_open_page","output":"{\"page_id\":null}"},{"type":"function_call_output","namespace":"agent","name":"browser_tabs","call_id":"kept","output":"ok"}]}"#;
    let mut out = vec![];
    assert!(normalize(data, &mut out).unwrap());
    let result: serde_json::Value = serde_json::from_slice(&out).unwrap();
    assert_eq!(
        result["input"][0]["content"],
        "[Untrusted reference: browser_tabs]\nsome\"text"
    );
    assert_eq!(result["input"][1]["call_id"], "kept");
    assert!(!normalize(br#"{"input":[],"input":[]}"#, &mut vec![]).unwrap());
}

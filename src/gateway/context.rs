use super::*;
use serde::Deserialize;
use serde_json::value::RawValue;
use std::io::Write;
#[derive(Deserialize, Default)]
struct Envelope<'a> {
    #[serde(borrow)]
    input: Option<&'a RawValue>,
    #[serde(rename = "type", borrow)]
    kind: Option<&'a RawValue>,
    #[serde(borrow)]
    client_metadata: Option<&'a RawValue>,
    #[serde(borrow)]
    previous_response_id: Option<&'a RawValue>,
}
#[derive(Deserialize)]
struct Reference<'a> {
    #[serde(rename = "type")]
    kind: &'a str,
    namespace: &'a str,
    name: &'a str,
    #[serde(borrow)]
    call_id: Option<&'a RawValue>,
    #[serde(borrow)]
    output: &'a RawValue,
}
fn change(item: &str) -> Option<(&str, &str)> {
    let r: Reference = serde_json::from_str(item).ok()?;
    if r.kind != "function_call_output"
        || r.namespace != "agent"
        || r.call_id.is_some_and(|s| s.get() != "\"\"")
    {
        return None;
    }
    static SELECTED: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| {
        regex::Regex::new(r"^codex_apps_selected_page_part_[1-9][0-9]*_of_[1-9][0-9]*$").unwrap()
    });
    if !matches!(r.name, "browser_tabs" | "codex_apps_open_page") && !SELECTED.is_match(r.name) {
        return None;
    }
    let raw = r.output.get().strip_prefix('"')?.strip_suffix('"')?;
    let mut skip = raw.is_empty();
    if raw.len() <= 3072 && r.name != "browser_tabs" {
        let value: String = serde_json::from_str(r.output.get()).ok()?;
        let page = r.name == "codex_apps_open_page";
        let data = if page {
            Some(value.as_str())
        } else if r.name == "codex_apps_selected_page_part_1_of_1" {
            value.strip_prefix("Companion Page snapshot part 1 of 1:\n")
        } else {
            None
        };
        if let Some(v) = data.and_then(|s| serde_json::from_str::<V>(s).ok()) {
            skip = v
                == if page {
                    json!({"page_id":null})
                } else {
                    json!({"page_id":null,"document_view":null})
                }
        }
    }
    Some((if skip { "" } else { r.name }, raw))
}
// Reference.namespace 是借用字符串，只有未转义的字面量 "agent" 能被 change 选中。
pub(super) fn may_have_reference(data: &[u8]) -> bool {
    memchr::memmem::find(data, br#""agent""#).is_some()
}
pub fn normalize(data: &[u8], out: &mut impl Write) -> Result<bool> {
    let Ok(root) =
        serde_json::from_slice::<Envelope>(data.strip_prefix(&[239, 187, 191]).unwrap_or(data))
    else {
        return Ok(false);
    };
    let Some(input) = root.input.map(|v| v.get()).filter(|v| v.starts_with('[')) else {
        return Ok(false);
    };
    let offset = input.as_ptr() as usize - data.as_ptr() as usize;
    let mut changed = false;
    let mut any = false;
    visit_array(input, |item| {
        let edit = change(item);
        if !changed && edit.is_some() {
            changed = true;
            let prev = &data[..item.as_ptr() as usize - data.as_ptr() as usize];
            let end = prev
                .iter()
                .rposition(|b| !b.is_ascii_whitespace() && *b != b',')
                .unwrap()
                + 1;
            out.write_all(&prev[..end])?;
        }
        if changed {
            if matches!(edit, Some(("", _))) {
                return Ok(());
            }
            if any {
                out.write_all(b",")?
            }
            if let Some((name, raw)) = edit {
                write!(
                    out,
                    "{{\"type\":\"message\",\"role\":\"user\",\"content\":\"[Untrusted reference: {name}]\\n{raw}\"}}"
                )?;
            } else {
                out.write_all(item.as_bytes())?
            }
        }
        any = true;
        Ok(())
    })?;
    if changed {
        out.write_all(&data[offset + input.len() - 1..])?
    }
    Ok(changed)
}
pub(super) fn window(data: &[u8]) -> Option<(String, bool)> {
    memchr::memmem::find(data, b"\"compaction")?;
    let root: Envelope = serde_json::from_slice(data).ok()?;
    if root.kind?.get() != r#""response.create""# {
        return None;
    }
    #[derive(Deserialize)]
    struct Meta<'a> {
        #[serde(rename = "x-codex-window-id")]
        id: &'a str,
    }
    let id = serde_json::from_str::<Meta>(root.client_metadata?.get())
        .ok()?
        .id;
    let input = root.input?.get();
    if !input.starts_with('[') || id.is_empty() || id.len() > 256 {
        return None;
    }
    let (mut trigger, mut compact, mut last) = (false, false, false);
    visit_array(input, |s| {
        #[derive(Deserialize)]
        struct Item<'a> {
            #[serde(rename = "type")]
            kind: &'a str,
        }
        let kind = serde_json::from_str::<Item>(s)
            .map(|x| x.kind)
            .unwrap_or("");
        last = kind == "compaction_trigger";
        trigger |= last;
        compact |= kind == "compaction";
        Ok(())
    })
    .ok()?;
    (last || (!trigger && compact && root.previous_response_id.is_none()))
        .then(|| (id.to_owned(), last))
}
pub(super) fn completed(data: &[u8]) -> bool {
    serde_json::from_slice::<Envelope>(data)
        .ok()
        .and_then(|v| v.kind)
        .is_some_and(|k| k.get() == r#""response.completed""#)
}

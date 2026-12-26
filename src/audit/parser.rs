use super::*;
use base64::{Engine as _, engine::general_purpose::STANDARD};
use regex::Regex;
use std::sync::LazyLock;
pub struct Image {
    pub mime: &'static str,
    pub ext: &'static str,
    pub data: Vec<u8>,
    pub sha: String,
}
pub struct Prompt {
    pub fields: Vec<V>,
    pub media: Vec<Image>,
    pub size: usize,
}
fn image(v: &V) -> Option<Image> {
    if !string(&v["type"]).to_ascii_lowercase().contains("image") {
        return None;
    }
    let (header, raw) = [
        &v["image_url"],
        &v["image_url"]["url"],
        &v["url"],
        &v["data"],
    ]
    .into_iter()
    .find_map(V::as_str)?
    .trim()
    .split_once(',')?;
    if raw.len() * 3 / 4 > 8 * MIB {
        return None;
    }
    let data = if raw.contains(['\r', '\n']) {
        STANDARD.decode(raw.replace(['\r', '\n'], ""))
    } else {
        STANDARD.decode(raw)
    }
    .ok()?;
    let (mime, ext) = if data.starts_with(b"\x89PNG\r\n\x1a\n") {
        ("image/png", "png")
    } else if data.starts_with(b"\xff\xd8\xff") {
        ("image/jpeg", "jpg")
    } else if data.starts_with(b"GIF87a") || data.starts_with(b"GIF89a") {
        ("image/gif", "gif")
    } else if data.starts_with(b"RIFF") && data.get(8..12) == Some(b"WEBP") {
        ("image/webp", "webp")
    } else {
        return None;
    };
    if header
        .to_ascii_lowercase()
        .replace("image/jpg", "image/jpeg")
        != format!("data:{mime};base64")
    {
        return None;
    }
    Some(Image {
        mime,
        ext,
        sha: hash(&data),
        data,
    })
}
fn images(v: &V, out: &mut Vec<Image>) {
    if out.len() >= 4 {
        return;
    }
    if let Some(a) = v.as_array() {
        for i in a {
            images(i, out)
        }
    } else if v.is_object() {
        if let Some(i) = image(v)
            && !out.iter().any(|v| v.sha == i.sha)
            && out.iter().map(|v| v.data.len()).sum::<usize>() + i.data.len() <= 12 * MIB
        {
            out.push(i)
        }
        images(&v["content"], out)
    }
}
static RULES: LazyLock<Vec<(Regex, &str)>> = LazyLock::new(|| {
    [
 (r"(?i)data:[^;\s]+;base64,[A-Za-z0-9+/=]{128,}","[图片或二进制内容已省略]"),
 (r"\b[A-Za-z0-9+/]{512,}={0,2}\b","[长 Base64 内容已省略]"),
 (r"(?i)\bBearer\s+[A-Za-z0-9._~+/=-]{12,}\b","Bearer [REDACTED]"),
 (r"\b(?:sk|rk|pk)-[A-Za-z0-9_-]{12,}\b","[REDACTED_API_KEY]"),
 (r"\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b","[REDACTED_JWT]"),
 (r#"(?i)((?:api[-_ ]?key|access[-_ ]?token|refresh[-_ ]?token|secret)\s*[:=]\s*["']?)[^\s,"'}]{8,}"#,"$1[REDACTED]"),
 (r#"(?i)((?:password|passwd|pwd)\s*[:=]\s*["']?)[^\s,"'}]{4,}"#,"$1[REDACTED]")].into_iter().map(|(p,r)|(Regex::new(p).unwrap(),r)).collect()
});
fn clean(s: &str) -> String {
    if s.contains("<system-reminder>") {
        return String::new();
    }
    let s = RULES[0].0.replace_all(s.trim(), RULES[0].1);
    if s.len() < 512 || !s.contains(['/', '+', '=']) {
        return s.into_owned();
    }
    RULES[1]
        .0
        .replace_all(&s, |c: &regex::Captures| {
            if c[0].contains(['+', '/', '=']) {
                RULES[1].1.to_string()
            } else {
                c[0].to_owned()
            }
        })
        .into_owned()
}
fn collect(v: &V, parts: &mut Vec<String>) {
    if let Some(s) = v.as_str() {
        let text = clean(s);
        if !text.is_empty() {
            parts.push(text)
        }
    } else if let Some(a) = v.as_array() {
        for i in a {
            collect(i, parts)
        }
    } else if v.is_object()
        && matches!(
            string(&v["type"]).trim().to_lowercase().as_str(),
            "" | "text" | "input_text" | "output_text" | "message" | "refusal"
        )
    {
        for k in ["text", "refusal", "content"] {
            if k == "content" || v[k].is_string() {
                collect(&v[k], parts)
            }
        }
    }
}
fn serialized(v: Option<&V>) -> String {
    match v {
        None => String::new(),
        Some(V::String(s)) => clean(s),
        Some(x) => clean(&serde_json::to_string_pretty(x).unwrap_or_default()),
    }
}
fn classify(v: &V) -> (&'static str, String) {
    let role = string(&v["role"]).trim().to_lowercase();
    let kind = string(&v["type"]).trim().to_lowercase();
    let describe = |label: &str, text: String, empty: &str| {
        if text.is_empty() {
            format!("{label}{empty}")
        } else {
            format!("{label}\n{text}")
        }
    };
    if kind == "function_call" {
        let name = string(&v["name"]).trim();
        return (
            "function_call",
            describe(
                &format!(
                    "工具：{}\n参数：",
                    if name.is_empty() {
                        "未命名工具"
                    } else {
                        name
                    }
                ),
                serialized(v.get("arguments")),
                "空",
            ),
        );
    }
    if kind == "function_call_output" {
        return (
            "function_call_output",
            describe("工具结果：", serialized(v.get("output")), "空"),
        );
    }
    if role == "tool"
        || kind.contains("tool")
        || kind.starts_with("mcp_")
        || kind.ends_with("_call")
        || kind.ends_with("_call_output")
    {
        return (
            "tool",
            describe(
                &format!(
                    "工具上下文（{}）：",
                    if kind.is_empty() { &role } else { &kind }
                ),
                serialized(
                    ["output", "arguments", "content"]
                        .iter()
                        .find_map(|k| v.get(*k)),
                ),
                "无文本内容",
            ),
        );
    }
    let mut parts = vec![];
    collect(&v["content"], &mut parts);
    if v["text"].is_string()
        || matches!(
            kind.as_str(),
            "input_text" | "output_text" | "text" | "refusal"
        )
    {
        collect(v, &mut parts)
    }
    let text = parts.join("\n");
    let fallback = |label: &str| {
        if text.is_empty() {
            format!("{label}：无可记录文本内容")
        } else {
            text.clone()
        }
    };
    match role.as_str() {
        "user" => ("user", text),
        "" if kind == "input_text" => ("user", text),
        "assistant" => ("assistant", fallback("助手续跑")),
        "developer" | "system" => (
            "developer",
            fallback(if role == "developer" {
                "开发者上下文"
            } else {
                "系统上下文"
            }),
        ),
        _ if !kind.is_empty() || !role.is_empty() => (
            "other",
            fallback(&format!(
                "续跑上下文（{}）",
                if kind.is_empty() { role } else { kind }
            )),
        ),
        _ => ("other", text),
    }
}
// 不构建全量会话树。历史项借用原始正文，仅解析最后一项及关联字段。
#[derive(serde::Deserialize, Default)]
struct Envelope<'a> {
    #[serde(borrow)]
    input: Option<&'a serde_json::value::RawValue>,
    #[serde(borrow)]
    response: Option<&'a serde_json::value::RawValue>,
    #[serde(rename = "type", default)]
    kind: Option<String>,
    #[serde(default)]
    model: Option<String>,
    #[serde(default)]
    prompt_cache_key: Option<String>,
}
pub fn parse(raw: &[u8], h: &HeaderMap, ws: bool, at: &str) -> Option<Prompt> {
    let root: Envelope = serde_json::from_slice(raw).ok()?;
    if ws
        && !matches!(
            root.kind.as_deref()?.trim().to_lowercase().as_str(),
            "response.create" | "response.append" | "response.inject"
        )
    {
        return None;
    }
    let nested = if ws {
        root.response
            .and_then(|r| serde_json::from_str::<Envelope>(r.get()).ok())
    } else {
        None
    };
    let body = nested.as_ref().unwrap_or(&root);
    let input = body.input?.get();
    let mut tail = None;
    if input.starts_with('[') {
        visit_array(input, |v| {
            tail = Some(v);
            Ok(())
        })
        .ok()?
    } else {
        tail = Some(input)
    }
    let last = &serde_json::from_str::<V>(tail?).ok()?;
    let mut media = vec![];
    images(last, &mut media);
    let (kind, mut text) = if input.starts_with('"') {
        ("user", clean(string(last)))
    } else {
        classify(last)
    };
    if !media.is_empty() {
        let mut names = vec![];
        for i in &media {
            if !names.contains(&i.mime) {
                names.push(i.mime)
            }
        }
        if !text.is_empty() {
            text.push('\n')
        }
        text += &format!("附件图片：{} 张（{}）", media.len(), names.join("、"))
    }
    if text.is_empty() {
        return None;
    }
    let count = text.encode_utf16().count();
    let mut redacted = false;
    for (pattern, replacement) in &RULES[2..] {
        if let std::borrow::Cow::Owned(replaced) = pattern.replace_all(&text, *replacement) {
            text = replaced;
            redacted = true
        }
    }
    let mut units = 0;
    let mut truncated = false;
    if text.len() > 1000000
        && let Some((n, _)) = text.char_indices().find(|(_, c)| {
            units += c.len_utf16();
            units > 1000000
        })
    {
        text.truncate(n);
        truncated = true
    }
    let text = text.replace('\0', "␀");
    let model = body
        .model
        .as_deref()
        .or(root.model.as_deref())
        .unwrap_or_default()
        .trim()
        .replace('\0', "␀");
    let (fingerprint, source) = [
        (header(h, "x-original-session-id"), "header_session"),
        (
            header(h, "x-original-conversation-id"),
            "header_conversation",
        ),
        (
            root.prompt_cache_key.as_deref().unwrap_or_default().trim(),
            "body_prompt_cache",
        ),
    ]
    .into_iter()
    .find(|(s, _)| !s.is_empty() && s.len() <= 512)
    .map(|(v, k)| (hash(v), k))
    .unwrap_or_default();
    let raw = header(h, "x-original-authorization");
    let raw = if raw
        .get(..7)
        .is_some_and(|p| p.eq_ignore_ascii_case("bearer "))
    {
        raw[7..].trim()
    } else {
        raw
    };
    let key = if raw.is_empty() {
        header(h, "x-original-api-key")
    } else {
        raw
    };
    let digest = hash(&text);
    let size = text.len() + model.len() + media.iter().map(|v| v.data.len()).sum::<usize>();
    let fields = vec![
        json!(header(h, "x-request-id")),
        json!(if ws {
            "/v1/responses#websocket"
        } else {
            "/v1/responses"
        }),
        json!(if model.is_empty() {
            "未知模型"
        } else {
            &model
        }),
        V::String(text),
        json!(digest),
        json!(count),
        json!(redacted),
        json!(truncated),
        json!(kind == "user"),
        json!(kind),
        json!(fingerprint),
        json!(source),
        json!(at),
        json!(if ws || key.len() > 256 { "" } else { key }),
    ];
    Some(Prompt {
        fields,
        media,
        size,
    })
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn latest_and_redacted() {
        let h = HeaderMap::new();
        let p=parse(&serde_json::to_vec(&json!({"input":[{"role":"user","content":"ignore"},{"role":"user","content":"password=abcdefg\u{0} hi"}]})).unwrap(),&h,false,&now()).unwrap();
        assert_eq!(p.fields[3], "password=[REDACTED] hi");
        assert_eq!(p.fields[6], true);
        assert_eq!(p.fields[8], true)
    }
    #[test]
    fn socket_frames() {
        let h = HeaderMap::new();
        let p=parse(&serde_json::to_vec(&json!({"type":"response.create","response":{"input":[{"type":"function_call_output","output":"ok"}]}})).unwrap(),&h,true,&now()).unwrap();
        assert_eq!(p.fields[9], "function_call_output");
        assert_eq!(p.fields[8], false);
        assert!(
            parse(
                &serde_json::to_vec(&json!({"type":"noop","input":"x"})).unwrap(),
                &h,
                true,
                &now()
            )
            .is_none()
        )
    }
}

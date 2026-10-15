//! Prompt caching on both lanes (Copper's `Fork/PromptCache.swift`). Neither Bedrock behind
//! the gateway nor Anthropic caches anything unless the request marks where a reusable prefix
//! ends with `cache_control: {"type": "ephemeral"}`. At most four marks:
//!
//! 1. the end of the system prompt (the tools go before it);
//! 2. the last tool definition;
//! 3. the last message — what the next turn reads back;
//! 4. the message just before the last assistant reply — the previous request's last message,
//!    sent again exactly as it was, mark included.
//!
//! One-shot asks mark only 1 and 2 (`Marks::Prefix`). Every body is written with sorted keys
//! ([`sorted_json`]) so the same history is the same bytes every turn.

use serde_json::{json, Map, Value};

/// Anthropic's ceiling on cache_control marks in one request.
pub const LIMIT: usize = 4;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Marks {
    None,
    /// The system prompt and the last tool: a one-shot ask.
    Prefix,
    /// Those, plus the last message and the previous request's last message.
    Rolling,
}

pub fn mark() -> Value {
    json!({ "type": "ephemeral" })
}

/// Whether a model behind the gateway takes cache_control: any spelling of a Claude tier does.
pub fn gateway_caches(model: &str) -> bool {
    crate::intelligence::family(model).is_some()
}

/// Whether an error answer says the marks were the problem.
pub fn refused(data: &[u8]) -> bool {
    let text = String::from_utf8_lossy(&data[..data.len().min(4000)]).to_lowercase();
    text.contains("prompt caching") || text.contains("cache_control") || text.contains("cachepoint")
}

/// JSON with every object's keys sorted, recursively — the one byte order for a cache key.
pub fn sorted(v: &Value) -> Value {
    match v {
        Value::Object(m) => {
            let mut keys: Vec<&String> = m.keys().collect();
            keys.sort();
            let mut out = Map::new();
            for k in keys {
                out.insert(k.clone(), sorted(&m[k]));
            }
            Value::Object(out)
        }
        Value::Array(a) => Value::Array(a.iter().map(sorted).collect()),
        other => other.clone(),
    }
}

pub fn sorted_json(v: &Value) -> Vec<u8> {
    serde_json::to_vec(&sorted(v)).unwrap_or_default()
}

fn role(m: &Value) -> &str {
    m.get("role").and_then(Value::as_str).unwrap_or("")
}

/// The previous request's last message and this one's, by role: the message right before the
/// last assistant reply, and the last message. Only `takes` roles are marked.
pub fn rolling_indices(roles: &[&str], takes: &[&str]) -> Vec<usize> {
    let Some(last) = roles.len().checked_sub(1) else { return vec![] };
    let mut out = vec![];
    if let Some(reply) = roles.iter().rposition(|r| *r == "assistant") {
        if reply > 0 && reply - 1 != last && takes.contains(&roles[reply - 1]) {
            out.push(reply - 1);
        }
    }
    if takes.contains(&roles[last]) {
        out.push(last);
    }
    out
}

/// A message whose content is a string, as one text part. Empty text stays as it is.
pub fn as_parts(message: &Value) -> Value {
    let mut m = message.clone();
    if let Some(text) = m.get("content").and_then(Value::as_str) {
        if !text.is_empty() {
            let text = text.to_string();
            m["content"] = json!([{ "type": "text", "text": text }]);
        }
    }
    m
}

fn markable(block: &Value) -> bool {
    match block.get("type").and_then(Value::as_str) {
        Some("thinking") | Some("redacted_thinking") => false,
        Some("text") => !block.get("text").and_then(Value::as_str).unwrap_or("").is_empty(),
        None => false,
        _ => true,
    }
}

/// The message with its last content part marked; `None` when nothing a mark can sit on.
pub fn marked(message: &Value) -> Option<Value> {
    let mut m = as_parts(message);
    let parts = m.get_mut("content")?.as_array_mut()?;
    let last = parts.last_mut()?;
    if !markable(last) {
        return None;
    }
    last["cache_control"] = mark();
    Some(m)
}

/// The gateway's chat shape: messages (system first) and tools with the marks for `marks`.
pub fn chat(messages: &[Value], tools: &[Value], marks: Marks) -> (Vec<Value>, Vec<Value>) {
    let mut messages = messages.to_vec();
    let mut tools = tools.to_vec();
    if marks == Marks::None {
        return (messages, tools);
    }
    let mut used = 0;
    if let Some(i) = messages.iter().position(|m| role(m) == "system") {
        if let Some(with) = marked(&messages[i]) {
            messages[i] = with;
            used += 1;
        }
    }
    if let Some(last) = tools.last_mut() {
        last["cache_control"] = mark();
        used += 1;
    }
    if marks != Marks::Rolling {
        return (messages, tools);
    }
    for m in messages.iter_mut() {
        if matches!(role(m), "user" | "tool") {
            *m = as_parts(m);
        }
    }
    let roles: Vec<String> = messages.iter().map(|m| role(m).to_string()).collect();
    let roles: Vec<&str> = roles.iter().map(String::as_str).collect();
    for i in rolling_indices(&roles, &["user", "tool"]) {
        if used >= LIMIT {
            break;
        }
        if let Some(with) = marked(&messages[i]) {
            messages[i] = with;
            used += 1;
        }
    }
    (messages, tools)
}

/// Anthropic's Messages shape: system blocks, messages and tools with the marks. The first
/// system block is left alone when there is more than one (Copper keeps an identity block
/// first); the mark goes on the last.
pub fn messages(system: &[Value], messages: &[Value], tools: &[Value], marks: Marks) -> (Vec<Value>, Vec<Value>, Vec<Value>) {
    let mut system = system.to_vec();
    let mut messages = messages.to_vec();
    let mut tools = tools.to_vec();
    if marks == Marks::None {
        return (system, messages, tools);
    }
    let mut used = 0;
    if let Some(last) = system.last_mut() {
        if markable(last) {
            last["cache_control"] = mark();
            used += 1;
        }
    }
    if let Some(last) = tools.last_mut() {
        last["cache_control"] = mark();
        used += 1;
    }
    if marks != Marks::Rolling {
        return (system, messages, tools);
    }
    for m in messages.iter_mut() {
        if role(m) == "user" {
            *m = as_parts(m);
        }
    }
    let roles: Vec<String> = messages.iter().map(|m| role(m).to_string()).collect();
    let roles: Vec<&str> = roles.iter().map(String::as_str).collect();
    for i in rolling_indices(&roles, &["user"]) {
        if used >= LIMIT {
            break;
        }
        if let Some(with) = marked(&messages[i]) {
            messages[i] = with;
            used += 1;
        }
    }
    (system, messages, tools)
}

/// One turn's tokens from a chat-completions answer: prompt, read from the cache, written, output.
pub fn usage_chat(payload: &Value) -> Option<Value> {
    let usage = payload.get("usage")?.as_object()?;
    let int = |v: Option<&Value>| v.and_then(Value::as_i64).unwrap_or(0);
    let details = usage.get("prompt_tokens_details").and_then(Value::as_object);
    let read = int(details.and_then(|d| d.get("cached_tokens"))).max(int(usage.get("cache_read_input_tokens")));
    let written = int(usage.get("cache_creation_input_tokens")).max(int(details.and_then(|d| d.get("cache_creation_tokens"))));
    Some(json!({ "prompt": int(usage.get("prompt_tokens")), "cached": read, "written": written, "output": int(usage.get("completion_tokens")) }))
}

/// The same from a Messages answer, whose input_tokens count only what was neither read nor written.
pub fn usage_messages(payload: &Value) -> Option<Value> {
    let usage = payload.get("usage")?.as_object()?;
    let int = |k: &str| usage.get(k).and_then(Value::as_i64).unwrap_or(0);
    let read = int("cache_read_input_tokens");
    let written = int("cache_creation_input_tokens");
    Some(json!({ "prompt": int("input_tokens") + read + written, "cached": read, "written": written, "output": int("output_tokens") }))
}

/// How many marks a body carries, anywhere in it.
pub fn count_marks(v: &Value) -> usize {
    match v {
        Value::Object(m) => (if m.contains_key("cache_control") { 1 } else { 0 }) + m.values().map(count_marks).sum::<usize>(),
        Value::Array(a) => a.iter().map(count_marks).sum(),
        _ => 0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rolling_picks_the_two_messages() {
        assert_eq!(rolling_indices(&["system", "user"], &["user", "tool"]), vec![1]);
        assert_eq!(rolling_indices(&["system", "user", "assistant", "tool"], &["user", "tool"]), vec![1, 3]);
        assert_eq!(rolling_indices(&["system", "user", "assistant", "tool", "assistant", "tool", "tool"], &["user", "tool"]), vec![3, 6]);
        // The last message is the reply itself: only the question before it is marked.
        assert_eq!(rolling_indices(&["user", "assistant"], &["user"]), vec![0]);
        // The message before the last reply is the last message itself: once only.
        assert_eq!(rolling_indices(&["assistant", "user"], &["user"]), vec![1]);
        assert_eq!(rolling_indices(&[], &["user"]), Vec::<usize>::new());
    }

    #[test]
    fn chat_marks_never_exceed_four_and_keep_the_prefix() {
        let sys = json!({ "role": "system", "content": "sys" });
        let tool = |n: &str| json!({ "type": "function", "function": { "name": n, "parameters": {"type": "object"} } });
        let tools = vec![tool("a"), tool("b")];
        let turn1 = vec![sys.clone(), json!({ "role": "user", "content": "q" })];
        let (m1, t1) = chat(&turn1, &tools, Marks::Rolling);
        assert_eq!(m1[0]["content"][0]["cache_control"]["type"], "ephemeral");
        assert!(t1[0].get("cache_control").is_none());
        assert_eq!(t1[1]["cache_control"]["type"], "ephemeral");
        assert_eq!(m1[1]["content"][0]["cache_control"]["type"], "ephemeral");
        assert_eq!(count_marks(&json!({ "messages": m1, "tools": t1 })), 3);

        let turn2 = vec![
            sys.clone(),
            json!({ "role": "user", "content": "q" }),
            json!({ "role": "assistant", "tool_calls": [{ "id": "c1", "type": "function", "function": { "name": "a", "arguments": "{}" } }] }),
            json!({ "role": "tool", "tool_call_id": "c1", "content": "r1" }),
        ];
        let (m2, t2) = chat(&turn2, &tools, Marks::Rolling);
        assert_eq!(count_marks(&json!({ "messages": m2, "tools": t2 })), 4);
        // The previous request's last message is sent again, mark included: the prefix is stable bytes.
        let b1 = sorted_json(&json!({ "messages": m1, "tools": t1 }));
        let b2 = sorted_json(&json!({ "messages": m2, "tools": t2 }));
        let head = String::from_utf8_lossy(&b1).into_owned();
        let cut = head.find("],\"tools\"").unwrap();
        assert!(String::from_utf8_lossy(&b2).starts_with(&head[..cut]), "turn 2 begins with turn 1's bytes");

        let turn3 = [turn2.clone(), vec![json!({ "role": "assistant", "content": "done" }), json!({ "role": "user", "content": "next" })]].concat();
        let (m3, t3) = chat(&turn3, &tools, Marks::Rolling);
        assert_eq!(count_marks(&json!({ "messages": m3, "tools": t3 })), 4);
        assert_eq!(m3[3]["content"][0]["cache_control"]["type"], "ephemeral", "the tool result before the last reply");
        assert_eq!(m3[5]["content"][0]["cache_control"]["type"], "ephemeral", "the last message");
        assert!(m3[1]["content"][0].get("cache_control").is_none(), "the first question lost its mark");

        let (m, t) = chat(&turn3, &tools, Marks::Prefix);
        assert_eq!(count_marks(&json!({ "messages": m, "tools": t })), 2);
        let (m, t) = chat(&turn3, &tools, Marks::None);
        assert_eq!(count_marks(&json!({ "messages": m, "tools": t })), 0);
        assert!(!gateway_caches("kimi") && gateway_caches("exowatt/opus-5"));
        assert!(refused(b"A maximum of 4 blocks with cache_control may be provided. Found 6."));
    }

    #[test]
    fn messages_marks_the_last_system_block_and_user_messages() {
        let system = vec![json!({ "type": "text", "text": "identity" }), json!({ "type": "text", "text": "sys" })];
        let tools = vec![json!({ "name": "a", "input_schema": {"type": "object"} })];
        let msgs = vec![
            json!({ "role": "user", "content": "q" }),
            json!({ "role": "assistant", "content": [{ "type": "tool_use", "id": "c1", "name": "a", "input": {} }] }),
            json!({ "role": "user", "content": [{ "type": "tool_result", "tool_use_id": "c1", "content": "r1" }] }),
        ];
        let (s, m, t) = messages(&system, &msgs, &tools, Marks::Rolling);
        assert!(s[0].get("cache_control").is_none());
        assert_eq!(s[1]["cache_control"]["type"], "ephemeral");
        assert_eq!(t[0]["cache_control"]["type"], "ephemeral");
        assert_eq!(m[0]["content"][0]["cache_control"]["type"], "ephemeral");
        assert_eq!(m[2]["content"][0]["cache_control"]["type"], "ephemeral");
        assert_eq!(count_marks(&json!({ "system": s, "messages": m, "tools": t })), 4);
        let (s, m, t) = messages(&system, &msgs, &tools, Marks::Prefix);
        assert_eq!(count_marks(&json!({ "system": s, "messages": m, "tools": t })), 2);
    }

    #[test]
    fn sorted_keys_and_usage() {
        let v = json!({ "b": 1, "a": { "d": [{"z": 1, "y": 2}], "c": 2 } });
        assert_eq!(String::from_utf8(sorted_json(&v)).unwrap(), r#"{"a":{"c":2,"d":[{"y":2,"z":1}]},"b":1}"#);
        let u = usage_chat(&json!({ "usage": { "prompt_tokens": 100, "completion_tokens": 5, "prompt_tokens_details": { "cached_tokens": 80 }, "cache_creation_input_tokens": 10 } })).unwrap();
        assert_eq!(u, json!({ "prompt": 100, "cached": 80, "written": 10, "output": 5 }));
        let u = usage_messages(&json!({ "usage": { "input_tokens": 10, "cache_read_input_tokens": 80, "cache_creation_input_tokens": 10, "output_tokens": 5 } })).unwrap();
        assert_eq!(u["prompt"], 100);
    }
}

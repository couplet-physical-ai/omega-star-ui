//! The model lanes on the wire. The transcript is kept in OpenAI's chat shape; the gateway
//! lane sends it as is (`/v1/chat/completions`) and the Anthropic lane translates it to the
//! Messages API at the boundary (Copper's `Claude.swift`). No `temperature`, no `thinking`,
//! `tool_choice` auto, prompt-cache marks per [`crate::cache`], sorted keys.

use std::time::{Duration, Instant};

use serde_json::{json, Map, Value};

use crate::cache::{self, Marks};
use crate::intelligence::{Effective, Lane};

pub const ANTHROPIC_URL: &str = "https://api.anthropic.com/v1/messages";
pub const ANTHROPIC_VERSION: &str = "2023-06-01";
/// Output tokens a reply may take (a big tool call has to fit).
pub const OUTPUT_LIMIT: u32 = 16_000;
/// The old ceiling, for a gateway model that refuses the new one.
pub const FALLBACK_LIMIT: u32 = 4_096;
/// Long enough for a 16k-token reply from a slow model.
pub const TIMEOUT: Duration = Duration::from_secs(300);

/// One reply, in the chat shape plus `_stop`, `_model`, `_usage`, `_blocks` (Anthropic).
pub type Reply = Map<String, Value>;

#[derive(Clone)]
pub struct Net {
    client: reqwest::Client,
}

impl Default for Net {
    fn default() -> Self {
        Self::new()
    }
}

impl Net {
    pub fn new() -> Net {
        Net {
            client: reqwest::Client::builder()
                .user_agent(crate::USER_AGENT)
                .connect_timeout(Duration::from_secs(20))
                .build()
                .expect("a reqwest client"),
        }
    }

    pub async fn post(&self, url: &str, headers: &[(&str, String)], body: Vec<u8>, timeout: Duration) -> Result<(u16, Vec<u8>), String> {
        let mut req = self.client.post(url).timeout(timeout).header("Content-Type", "application/json").body(body);
        for (k, v) in headers {
            req = req.header(*k, v);
        }
        let resp = req.send().await.map_err(|e| describe(&e))?;
        let status = resp.status().as_u16();
        let bytes = resp.bytes().await.map_err(|e| describe(&e))?;
        Ok((status, bytes.to_vec()))
    }
}

/// A transport failure as a sentence.
pub fn describe(e: &reqwest::Error) -> String {
    if e.is_timeout() {
        return format!("The model took more than {} minutes to answer, so the request was given up. Try a smaller piece of the job.", TIMEOUT.as_secs() / 60);
    }
    if e.is_connect() {
        return format!("Couldn't reach the model server: {e}");
    }
    e.to_string()
}

// MARK: - bodies

/// The gateway's chat-completions body.
pub fn gateway_body(model: &str, max_tokens: u32, messages: &[Value], tools: &[Value], marks: Marks) -> Value {
    let marks = if cache::gateway_caches(model) { marks } else { Marks::None };
    let (messages, tools) = cache::chat(messages, tools, marks);
    let mut body = json!({ "model": model, "max_tokens": max_tokens, "messages": messages });
    if !tools.is_empty() {
        body["tools"] = Value::Array(tools);
        body["tool_choice"] = Value::String("auto".into());
    }
    cache::sorted(&body)
}

/// Anthropic's Messages body.
pub fn anthropic_body(model: &str, max_tokens: u32, system: &str, messages: &[Value], tools: &[Value], marks: Marks) -> Value {
    let system_blocks = if system.is_empty() { vec![] } else { vec![json!({ "type": "text", "text": system })] };
    let (system, messages, tools) = cache::messages(&system_blocks, &messages_from_chat(messages), &tools_from_chat(tools), marks);
    let mut body = json!({ "model": model, "max_tokens": max_tokens, "messages": messages });
    if !system.is_empty() {
        body["system"] = Value::Array(system);
    }
    if !tools.is_empty() {
        body["tools"] = Value::Array(tools);
        body["tool_choice"] = json!({ "type": "auto" });
    }
    cache::sorted(&body)
}

fn joined_text(content: Option<&Value>) -> String {
    match content {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Array(parts)) => parts.iter().filter_map(|p| p.get("text").and_then(Value::as_str)).collect(),
        _ => String::new(),
    }
}

/// A user message's parts in Messages blocks: text as text, `image_url` data URLs as images.
fn user_blocks(content: Option<&Value>) -> Value {
    let Some(parts) = content.and_then(Value::as_array) else {
        return Value::String(joined_text(content));
    };
    let mut blocks = vec![];
    for p in parts {
        match p.get("type").and_then(Value::as_str) {
            Some("text") => blocks.push(json!({ "type": "text", "text": p.get("text").and_then(Value::as_str).unwrap_or("") })),
            Some("image_url") => {
                let url = p.get("image_url").and_then(|u| u.get("url")).and_then(Value::as_str).unwrap_or("");
                if let Some((head, data)) = url.split_once(";base64,") {
                    let media = head.trim_start_matches("data:");
                    blocks.push(json!({ "type": "image", "source": { "type": "base64", "media_type": media, "data": data } }));
                }
            }
            _ => {}
        }
    }
    Value::Array(blocks)
}

fn push_message(out: &mut Vec<Value>, m: Value) {
    // Two user turns in a row (a tool result then a picture) merge into one.
    if let Some(last) = out.last_mut() {
        if last["role"] == m["role"] && m["role"] == "user" {
            let mut blocks = match last["content"].take() {
                Value::Array(a) => a,
                Value::String(s) => vec![json!({ "type": "text", "text": s })],
                _ => vec![],
            };
            match m["content"].clone() {
                Value::Array(a) => blocks.extend(a),
                Value::String(s) => blocks.push(json!({ "type": "text", "text": s })),
                _ => {}
            }
            last["content"] = Value::Array(blocks);
            return;
        }
    }
    out.push(m);
}

/// The chat transcript as Messages turns.
pub fn messages_from_chat(chat: &[Value]) -> Vec<Value> {
    let mut out: Vec<Value> = vec![];
    for m in chat {
        let role = m.get("role").and_then(Value::as_str).unwrap_or("");
        match role {
            "user" => push_message(&mut out, json!({ "role": "user", "content": user_blocks(m.get("content")) })),
            "assistant" => {
                let blocks = sanitised(m.get("_blocks"));
                if !blocks.is_empty() {
                    push_message(&mut out, json!({ "role": "assistant", "content": blocks }));
                    continue;
                }
                let mut blocks = vec![];
                let text = joined_text(m.get("content"));
                if !text.is_empty() {
                    blocks.push(json!({ "type": "text", "text": text }));
                }
                for call in m.get("tool_calls").and_then(Value::as_array).into_iter().flatten() {
                    let f = call.get("function").cloned().unwrap_or(Value::Null);
                    let args = f.get("arguments").and_then(Value::as_str).unwrap_or("{}");
                    let input: Value = serde_json::from_str(args).ok().filter(Value::is_object).unwrap_or(json!({}));
                    blocks.push(json!({ "type": "tool_use", "id": call.get("id").and_then(Value::as_str).unwrap_or(""), "name": f.get("name").and_then(Value::as_str).unwrap_or(""), "input": input }));
                }
                if !blocks.is_empty() {
                    push_message(&mut out, json!({ "role": "assistant", "content": blocks }));
                }
            }
            "tool" => push_message(
                &mut out,
                json!({ "role": "user", "content": [{ "type": "tool_result", "tool_use_id": m.get("tool_call_id").and_then(Value::as_str).unwrap_or(""), "content": joined_text(m.get("content")) }] }),
            ),
            _ => {}
        }
    }
    if out.first().map(|m| m["role"] != "user").unwrap_or(true) {
        out.insert(0, json!({ "role": "user", "content": "(continued)" }));
    }
    out
}

/// Chat tools (`{type:function, function:{name, description, parameters}}`) as Messages tools.
pub fn tools_from_chat(tools: &[Value]) -> Vec<Value> {
    tools
        .iter()
        .filter_map(|t| {
            let f = t.get("function")?;
            Some(json!({
                "name": f.get("name").and_then(Value::as_str).unwrap_or(""),
                "description": f.get("description").and_then(Value::as_str).unwrap_or(""),
                "input_schema": f.get("parameters").cloned().unwrap_or(json!({ "type": "object", "properties": {} })),
            }))
        })
        .collect()
}

/// The blocks the model wrote, kept exactly (text, tool_use, thinking with its signature).
fn sanitised(blocks: Option<&Value>) -> Vec<Value> {
    let mut out = vec![];
    for b in blocks.and_then(Value::as_array).into_iter().flatten() {
        match b.get("type").and_then(Value::as_str) {
            Some("text") => {
                if let Some(t) = b.get("text").and_then(Value::as_str) {
                    out.push(json!({ "type": "text", "text": t }));
                }
            }
            Some("tool_use") => {
                if let (Some(id), Some(name)) = (b.get("id").and_then(Value::as_str), b.get("name").and_then(Value::as_str)) {
                    out.push(json!({ "type": "tool_use", "id": id, "name": name, "input": b.get("input").cloned().filter(Value::is_object).unwrap_or(json!({})) }));
                }
            }
            Some("thinking") => {
                if let (Some(t), Some(s)) = (b.get("thinking").and_then(Value::as_str), b.get("signature").and_then(Value::as_str)) {
                    out.push(json!({ "type": "thinking", "thinking": t, "signature": s }));
                }
            }
            Some("redacted_thinking") => out.push(b.clone()),
            _ => {}
        }
    }
    out
}

/// A Messages answer as a chat reply.
pub fn chat_message_from_anthropic(payload: &Value) -> Reply {
    let blocks = sanitised(payload.get("content"));
    let mut m = Map::new();
    m.insert("role".into(), json!("assistant"));
    let text: String = blocks.iter().filter(|b| b["type"] == "text").filter_map(|b| b["text"].as_str()).collect();
    m.insert("content".into(), Value::String(text));
    m.insert("_blocks".into(), Value::Array(blocks.clone()));
    let calls: Vec<Value> = blocks
        .iter()
        .filter(|b| b["type"] == "tool_use")
        .map(|b| {
            let args = serde_json::to_string(&cache::sorted(&b["input"])).unwrap_or_else(|_| "{}".into());
            json!({ "id": b["id"], "type": "function", "function": { "name": b["name"], "arguments": args } })
        })
        .collect();
    if !calls.is_empty() {
        m.insert("tool_calls".into(), Value::Array(calls));
    }
    if let Some(stop) = payload.get("stop_reason").and_then(Value::as_str) {
        m.insert("_stop".into(), json!(stop));
    }
    if let Some(model) = payload.get("model").and_then(Value::as_str) {
        m.insert("_model".into(), json!(model));
    }
    if let Some(u) = cache::usage_messages(payload) {
        m.insert("_usage".into(), u);
    }
    m
}

/// A chat-completions answer's message, with `_stop`, `_model`, `_usage`.
pub fn chat_message_from_gateway(payload: &Value) -> Result<Reply, String> {
    let choice = payload.get("choices").and_then(Value::as_array).and_then(|c| c.first()).ok_or("router answered with no choices")?;
    let mut m = choice.get("message").and_then(Value::as_object).cloned().ok_or("router answered with no choices")?;
    if let Some(finish) = choice.get("finish_reason").and_then(Value::as_str) {
        m.insert("_stop".into(), json!(finish));
    }
    if let Some(model) = payload.get("model").and_then(Value::as_str) {
        m.insert("_model".into(), json!(model));
    }
    if let Some(u) = cache::usage_chat(payload) {
        m.insert("_usage".into(), u);
    }
    Ok(m)
}

/// Whether the reply stopped because it ran out of output tokens, in either lane's words.
pub fn cut_off(reply: &Reply) -> bool {
    matches!(reply.get("_stop").and_then(Value::as_str), Some("length") | Some("max_tokens"))
}

pub fn text_of(content: Option<&Value>) -> String {
    joined_text(content)
}

// MARK: - the request

/// One turn on the lane in force. Every turn re-sends the whole conversation, so the body is
/// marked for the prompt cache (`Marks::Rolling`); a gateway that turns the marks away is asked
/// again without them; a 400 naming `max_tokens` is asked again under the old ceiling.
pub async fn complete(net: &Net, eff: &Effective, system: &str, messages: &[Value], tools: &[Value], limit: u32, marks: Marks) -> Result<Reply, String> {
    match eff.lane {
        Lane::Anthropic => {
            let model = eff.model(None);
            let body = cache::sorted_json(&anthropic_body(&model, limit, system, messages, tools, marks));
            let headers = [("x-api-key", eff.anthropic_key.clone()), ("anthropic-version", ANTHROPIC_VERSION.to_string()), ("accept", "application/json".to_string())];
            let (status, data) = net.post(ANTHROPIC_URL, &headers, body, TIMEOUT).await?;
            if status != 200 {
                return Err(format!("Anthropic {status}: {}", snippet(&data, 300)));
            }
            let payload: Value = serde_json::from_slice(&data).map_err(|_| format!("Anthropic {status}: {}", snippet(&data, 300)))?;
            Ok(chat_message_from_anthropic(&payload))
        }
        Lane::Gateway => {
            let model = eff.model(None);
            let mut all = Vec::with_capacity(messages.len() + 1);
            all.push(json!({ "role": "system", "content": system }));
            all.extend(messages.iter().cloned());
            gateway_complete(net, eff, &model, &all, tools, limit, marks).await
        }
    }
}

/// The router refused Omegastar's key (rotated or revoked): time to ask Omegastar again.
pub fn key_refused(error: &str) -> bool {
    error.starts_with("router 401") || error.starts_with("router 403")
}

async fn gateway_complete(net: &Net, eff: &Effective, model: &str, messages: &[Value], tools: &[Value], limit: u32, marks: Marks) -> Result<Reply, String> {
    if !eff.gateway_ready() {
        return Err("No model key from Omegastar yet — Settings › Intelligence".into());
    }
    let url = format!("{}/v1/chat/completions", eff.gateway_url.trim_end_matches('/'));
    let headers = [("Authorization", format!("Bearer {}", eff.gateway_key))];
    let body = cache::sorted_json(&gateway_body(model, limit, messages, tools, marks));
    let (status, data) = net.post(&url, &headers, body, TIMEOUT).await?;
    if status != 200 && marks != Marks::None && cache::refused(&data) {
        return Box::pin(gateway_complete(net, eff, model, messages, tools, limit, Marks::None)).await;
    }
    if status == 400 && limit > FALLBACK_LIMIT && snippet(&data, 2000).contains("max_tokens") {
        return Box::pin(gateway_complete(net, eff, model, messages, tools, FALLBACK_LIMIT, marks)).await;
    }
    if status != 200 {
        return Err(format!("router {status}: {}", snippet(&data, 300)));
    }
    let payload: Value = serde_json::from_slice(&data).map_err(|_| "router answered with no choices".to_string())?;
    chat_message_from_gateway(&payload)
}

/// One-shot: a system prompt and one question, marks on the prefix only. Returns the text,
/// the first JSON object in it, the latency and the model that answered.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Ask {
    pub text: String,
    pub json: Map<String, Value>,
    pub latency_ms: f64,
    pub model: String,
}

pub async fn ask(net: &Net, eff: &Effective, system: &str, user: &str, max_tokens: u32, timeout: Duration) -> Result<Ask, String> {
    if !eff.model_ready() {
        return Err(format!("No model configured — {}", eff.setup_hint()));
    }
    let started = Instant::now();
    let messages = vec![json!({ "role": "user", "content": user })];
    let reply = match eff.lane {
        Lane::Anthropic => {
            let model = eff.model(None);
            let body = cache::sorted_json(&anthropic_body(&model, max_tokens.max(1024), system, &messages, &[], Marks::Prefix));
            let headers = [("x-api-key", eff.anthropic_key.clone()), ("anthropic-version", ANTHROPIC_VERSION.to_string())];
            let (status, data) = net.post(ANTHROPIC_URL, &headers, body, timeout).await?;
            if status != 200 {
                return Err(format!("Anthropic {status}: {}", snippet(&data, 300)));
            }
            let payload: Value = serde_json::from_slice(&data).map_err(|_| "Anthropic answered with no content".to_string())?;
            chat_message_from_anthropic(&payload)
        }
        Lane::Gateway => {
            let model = eff.model(None);
            let all = vec![json!({ "role": "system", "content": system }), messages[0].clone()];
            let url = format!("{}/v1/chat/completions", eff.gateway_url.trim_end_matches('/'));
            let headers = [("Authorization", format!("Bearer {}", eff.gateway_key))];
            let send = |marks: Marks| {
                let body = cache::sorted_json(&gateway_body(&model, max_tokens, &all, &[], marks));
                net.post(&url, &headers, body, timeout)
            };
            let (mut status, mut data) = send(Marks::Prefix).await?;
            if status != 200 && cache::refused(&data) {
                (status, data) = send(Marks::None).await?;
            }
            if status != 200 {
                return Err(format!("router {status}: {}", snippet(&data, 300)));
            }
            let payload: Value = serde_json::from_slice(&data).map_err(|_| "router answered with no choices".to_string())?;
            chat_message_from_gateway(&payload)?
        }
    };
    let text = text_of(reply.get("content"));
    Ok(Ask {
        json: json_in(&text),
        text,
        latency_ms: started.elapsed().as_secs_f64() * 1000.0,
        model: reply.get("_model").and_then(Value::as_str).unwrap_or(&eff.model(None)).to_string(),
    })
}

/// The first JSON object in a reply, fences and chatter ignored.
pub fn json_in(text: &str) -> Map<String, Value> {
    let (Some(open), Some(close)) = (text.find('{'), text.rfind('}')) else { return Map::new() };
    if open >= close {
        return Map::new();
    }
    match serde_json::from_str::<Value>(&text[open..=close]) {
        Ok(Value::Object(m)) => m,
        _ => Map::new(),
    }
}

pub fn snippet(data: &[u8], n: usize) -> String {
    let s = String::from_utf8_lossy(data);
    s.chars().take(n).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tools() -> Vec<Value> {
        vec![
            json!({ "type": "function", "function": { "name": "page_text", "description": "Read", "parameters": { "type": "object", "properties": {} } } }),
            json!({ "type": "function", "function": { "name": "orders_create", "description": "Make", "parameters": { "type": "object", "properties": { "title": { "type": "string" } }, "required": ["title"] } } }),
        ]
    }

    fn history() -> Vec<Value> {
        vec![
            json!({ "role": "user", "content": "<page>\nPurchase orders\n</page>\n\nmake a PR" }),
            json!({ "role": "assistant", "content": "Reading first.", "tool_calls": [{ "id": "c1", "type": "function", "function": { "name": "page_text", "arguments": "{}" } }] }),
            json!({ "role": "tool", "tool_call_id": "c1", "content": "12 requests" }),
            json!({ "role": "user", "content": [{ "type": "text", "text": "Screenshot from the tool call above:" }, { "type": "image_url", "image_url": { "url": "data:image/png;base64,AAAA" } }] }),
        ]
    }

    #[test]
    fn a_refused_router_key_asks_omegastar_again() {
        assert!(key_refused("router 401: {\"error\":\"invalid key\"}") && key_refused("router 403: no"));
        assert!(!key_refused("router 500: down") && !key_refused("Anthropic 401: bad"));
    }

    #[test]
    fn gateway_golden() {
        let mut all = vec![json!({ "role": "system", "content": "You are the agent." })];
        all.extend(history());
        let body = gateway_body("sonnet", 16000, &all, &tools(), Marks::Rolling);
        let golden = json!({
            "max_tokens": 16000,
            "messages": [
                { "content": [{ "cache_control": { "type": "ephemeral" }, "text": "You are the agent.", "type": "text" }], "role": "system" },
                { "content": [{ "cache_control": { "type": "ephemeral" }, "text": "<page>\nPurchase orders\n</page>\n\nmake a PR", "type": "text" }], "role": "user" },
                { "content": "Reading first.", "role": "assistant", "tool_calls": [{ "function": { "arguments": "{}", "name": "page_text" }, "id": "c1", "type": "function" }] },
                { "content": [{ "text": "12 requests", "type": "text" }], "role": "tool", "tool_call_id": "c1" },
                { "content": [{ "text": "Screenshot from the tool call above:", "type": "text" }, { "cache_control": { "type": "ephemeral" }, "image_url": { "url": "data:image/png;base64,AAAA" }, "type": "image_url" }], "role": "user" }
            ],
            "model": "sonnet",
            "tool_choice": "auto",
            "tools": [
                { "function": { "description": "Read", "name": "page_text", "parameters": { "properties": {}, "type": "object" } }, "type": "function" },
                { "cache_control": { "type": "ephemeral" }, "function": { "description": "Make", "name": "orders_create", "parameters": { "properties": { "title": { "type": "string" } }, "required": ["title"], "type": "object" } }, "type": "function" }
            ]
        });
        assert_eq!(serde_json::to_string(&body).unwrap(), serde_json::to_string(&cache::sorted(&golden)).unwrap());
        assert!(body.get("temperature").is_none() && body.get("thinking").is_none());
        assert_eq!(cache::count_marks(&body), 4);
        // A custom model gets no marks at all.
        assert_eq!(cache::count_marks(&gateway_body("kimi", 100, &all, &tools(), Marks::Rolling)), 0);
    }

    #[test]
    fn anthropic_golden() {
        let body = anthropic_body("claude-sonnet-5-5", 16000, "You are the agent.", &history(), &tools(), Marks::Rolling);
        let golden = json!({
            "max_tokens": 16000,
            "messages": [
                { "content": [{ "cache_control": { "type": "ephemeral" }, "text": "<page>\nPurchase orders\n</page>\n\nmake a PR", "type": "text" }], "role": "user" },
                { "content": [{ "text": "Reading first.", "type": "text" }, { "id": "c1", "input": {}, "name": "page_text", "type": "tool_use" }], "role": "assistant" },
                { "content": [
                    { "content": "12 requests", "tool_use_id": "c1", "type": "tool_result" },
                    { "text": "Screenshot from the tool call above:", "type": "text" },
                    { "cache_control": { "type": "ephemeral" }, "source": { "data": "AAAA", "media_type": "image/png", "type": "base64" }, "type": "image" }
                ], "role": "user" }
            ],
            "model": "claude-sonnet-5-5",
            "system": [{ "cache_control": { "type": "ephemeral" }, "text": "You are the agent.", "type": "text" }],
            "tool_choice": { "type": "auto" },
            "tools": [
                { "description": "Read", "input_schema": { "properties": {}, "type": "object" }, "name": "page_text" },
                { "cache_control": { "type": "ephemeral" }, "description": "Make", "input_schema": { "properties": { "title": { "type": "string" } }, "required": ["title"], "type": "object" }, "name": "orders_create" }
            ]
        });
        // The tool result and the picture merge into one user turn, so the marks sit on the
        // message before the last reply (the question) and on the last block (the picture).
        assert_eq!(serde_json::to_string(&body).unwrap(), serde_json::to_string(&cache::sorted(&golden)).unwrap());
        assert_eq!(cache::count_marks(&body), 4);
        assert!(body.get("temperature").is_none() && body.get("thinking").is_none());
    }

    #[test]
    fn anthropic_reply_becomes_chat() {
        let payload = json!({ "model": "claude-sonnet-5-5-20261001", "stop_reason": "tool_use", "content": [
            { "type": "text", "text": "On it." },
            { "type": "tool_use", "id": "toolu_1", "name": "orders_create", "input": { "title": "Lens panels", "qty": 10 } }
        ], "usage": { "input_tokens": 10, "cache_read_input_tokens": 90, "output_tokens": 20 } });
        let m = chat_message_from_anthropic(&payload);
        assert_eq!(m["content"], "On it.");
        assert_eq!(m["tool_calls"][0]["function"]["arguments"], "{\"qty\":10,\"title\":\"Lens panels\"}");
        assert_eq!(m["_stop"], "tool_use");
        assert_eq!(m["_usage"]["prompt"], 100);
        assert!(!cut_off(&m));
        let mut cut = m.clone();
        cut.insert("_stop".into(), json!("max_tokens"));
        assert!(cut_off(&cut));
        // Sent back next turn, the blocks go as they came.
        let again = messages_from_chat(&[json!({ "role": "user", "content": "q" }), Value::Object(m)]);
        assert_eq!(again[1]["content"][1]["type"], "tool_use");
    }

    #[test]
    fn gateway_reply_and_json_in() {
        let payload = json!({ "model": "claude-opus-5-5", "choices": [{ "finish_reason": "length", "message": { "role": "assistant", "content": "x" } }], "usage": { "prompt_tokens": 5, "completion_tokens": 1 } });
        let m = chat_message_from_gateway(&payload).unwrap();
        assert!(cut_off(&m));
        assert_eq!(m["_model"], "claude-opus-5-5");
        assert!(chat_message_from_gateway(&json!({})).is_err());
        assert_eq!(json_in("Sure: ```{\"text\": \"x\"}```")["text"], "x");
        assert!(json_in("nothing").is_empty());
        // A transcript that starts with a tool result gets a user turn in front.
        let m = messages_from_chat(&[json!({ "role": "assistant", "content": "hi" })]);
        assert_eq!(m[0]["content"], "(continued)");
    }
}

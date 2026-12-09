//! Provider-agnostic LLM client for Feynman explanation checks.
//! Supports OpenAI-compatible (/v1/chat/completions) and Anthropic-compatible (/v1/messages) endpoints.
//! Runs from Rust so WebView CSP/CORS never block localhost (Ollama/vLLM) or cloud APIs, and API keys
//! are piped via curl stdin config so they never appear in process arguments.

use std::io::Write;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::platform;

static SEQ: AtomicU64 = AtomicU64::new(0);

struct TempJson(PathBuf);
impl Drop for TempJson {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

fn curl_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    out.push('"');
    for ch in s.chars() {
        match ch {
            '\\' => out.push_str("\\\\"),
            '"' => out.push_str("\\\""),
            '\r' | '\n' => out.push(' '),
            _ => out.push(ch),
        }
    }
    out.push('"');
    out
}

fn build_endpoint(kind: &str, base_url: &str) -> Result<String, String> {
    let base = base_url.trim().trim_end_matches('/');
    if !(base.starts_with("http://") || base.starts_with("https://")) {
        return Err("Endpoint URL must start with http:// or https://".into());
    }
    if kind == "anthropic" {
        if base.ends_with("/messages") {
            Ok(base.to_string())
        } else if base.ends_with("/v1") {
            Ok(format!("{base}/messages"))
        } else {
            Ok(format!("{base}/v1/messages"))
        }
    } else if base.ends_with("/chat/completions") {
        Ok(base.to_string())
    } else {
        Ok(format!("{base}/chat/completions"))
    }
}

fn run_curl(url: &str, headers: Vec<String>, body_json: &str) -> Result<(u16, String), String> {
    let stamp = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos();
    let seq = SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp = TempJson(std::env::temp_dir().join(format!("sq_ai_{}_{}_{}.json", std::process::id(), stamp, seq)));
    std::fs::write(&tmp.0, body_json).map_err(|e| format!("temp write failed: {e}"))?;

    let mut cfg = format!(
        "silent\nshow-error\nmax-time = 60\nurl = {}\nrequest = \"POST\"\nwrite-out = \"\\n__SQ_STATUS:%{{http_code}}\"\n",
        curl_escape(url)
    );
    for h in headers {
        cfg.push_str(&format!("header = {}\n", curl_escape(&h)));
    }
    cfg.push_str(&format!("data-binary = {}\n", curl_escape(&format!("@{}", tmp.0.display()))));

    let mut cmd = Command::new("curl");
    platform::quiet(&mut cmd);
    cmd.args(["-K", "-"]).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());

    let mut child = cmd.spawn().map_err(|e| format!("Failed to start curl: {e}"))?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin.write_all(cfg.as_bytes()).map_err(|e| e.to_string())?;
    }
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    if !out.status.success() && out.stdout.is_empty() {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(if err.is_empty() { "Network request failed".into() } else { err });
    }

    let raw = String::from_utf8_lossy(&out.stdout).to_string();
    let (resp, status) = match raw.rsplit_once("\n__SQ_STATUS:") {
        Some((body, code)) => (body.to_string(), code.trim().parse::<u16>().unwrap_or(0)),
        None => (raw, 0),
    };
    Ok((status, resp))
}

fn extract_error(resp: &str, status: u16) -> String {
    if let Ok(v) = serde_json::from_str::<serde_json::Value>(resp) {
        if let Some(msg) = v.pointer("/error/message").and_then(|x| x.as_str()) {
            return format!("HTTP {status}: {msg}");
        }
        if let Some(msg) = v.get("message").and_then(|x| x.as_str()) {
            return format!("HTTP {status}: {msg}");
        }
    }
    let snippet: String = resp.chars().take(280).collect();
    format!("HTTP {status}: {snippet}")
}

#[tauri::command]
pub async fn ai_complete(
    kind: String,
    base_url: String,
    model: String,
    api_key: String,
    system: String,
    prompt: String,
) -> Result<String, String> {
    if model.trim().is_empty() {
        return Err("Model name is required (check Settings → AI Feedback)".into());
    }
    let url = build_endpoint(&kind, &base_url)?;
    let key = api_key.trim().to_string();
    let is_anthropic = kind == "anthropic";

    let (headers, payload) = if is_anthropic {
        let mut hdrs = vec![
            "Content-Type: application/json".to_string(),
            "anthropic-version: 2023-06-01".to_string(),
        ];
        if !key.is_empty() {
            hdrs.push(format!("x-api-key: {key}"));
        }
        let body = serde_json::json!({
            "model": model.trim(),
            "max_tokens": 900,
            "temperature": 0.2,
            "system": system,
            "messages": [{ "role": "user", "content": prompt }],
        });
        (hdrs, body)
    } else {
        let mut hdrs = vec!["Content-Type: application/json".to_string()];
        if !key.is_empty() {
            hdrs.push(format!("Authorization: Bearer {key}"));
        }
        let body = serde_json::json!({
            "model": model.trim(),
            "temperature": 0.2,
            "max_tokens": 900,
            "messages": [
                { "role": "system", "content": system },
                { "role": "user", "content": prompt },
            ],
        });
        (hdrs, body)
    };

    let body_json = serde_json::to_string(&payload).map_err(|e| e.to_string())?;
    let (status, resp) = tauri::async_runtime::spawn_blocking(move || run_curl(&url, headers, &body_json))
        .await
        .map_err(|e| e.to_string())??;

    if !(200..300).contains(&status) {
        return Err(extract_error(&resp, status));
    }

    let v: serde_json::Value = serde_json::from_str(&resp)
        .map_err(|e| format!("Invalid JSON response from provider: {e}"))?;

    if is_anthropic {
        if let Some(parts) = v.get("content").and_then(|c| c.as_array()) {
            let text: Vec<&str> = parts
                .iter()
                .filter(|p| p.get("type").and_then(|t| t.as_str()) == Some("text"))
                .filter_map(|p| p.get("text").and_then(|t| t.as_str()))
                .collect();
            if !text.is_empty() {
                return Ok(text.join("\n").trim().to_string());
            }
        }
    } else if let Some(txt) = v.pointer("/choices/0/message/content").and_then(|c| c.as_str()) {
        return Ok(txt.trim().to_string());
    } else if let Some(txt) = v.pointer("/message/content").and_then(|c| c.as_str()) {
        // Fallback for native Ollama /api/chat-like payloads
        return Ok(txt.trim().to_string());
    }

    Err("Provider returned an empty or unexpected response format".into())
}

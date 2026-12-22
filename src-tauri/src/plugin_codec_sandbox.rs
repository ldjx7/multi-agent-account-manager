use std::collections::HashMap;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use base64::engine::general_purpose::STANDARD;
use base64::Engine as _;
use boa_engine::object::ObjectInitializer;
use boa_engine::property::Attribute;
use boa_engine::{js_string, Context, JsArgs, JsNativeError, JsResult, JsValue, NativeFunction, Source};
use hmac::{Hmac, Mac};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};

pub const MAX_CODEC_SCRIPT_BYTES: usize = 128 * 1024;
const SANDBOX_LOOP_LIMIT: u64 = 50_000;
const SANDBOX_RECURSION_LIMIT: usize = 64;
const SANDBOX_STACK_SIZE_LIMIT: usize = 4096;
const SANDBOX_EXEC_TIMEOUT_MS: u64 = 3_000;

const KNOWN_HOOKS: &[&str] = &[
  "buildSendRequest",
  "parseStreamLine",
  "parseResponse",
  "buildCheckAuthRequest",
  "parseCheckAuthResponse",
  "buildQuotaRequest",
  "parseQuotaResponse",
];

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CodecHttpRequestPlan {
  #[serde(default)]
  pub method: Option<String>,
  #[serde(default)]
  pub url: String,
  #[serde(default)]
  pub headers: HashMap<String, String>,
  #[serde(default)]
  pub body: Option<Value>,
  #[serde(default)]
  pub stream: Option<bool>,
  #[serde(default)]
  pub done_marker: Option<String>,
  #[serde(default)]
  pub auth_status_codes: Vec<u16>,
  #[serde(default)]
  pub kv_set: HashMap<String, String>,
  #[serde(default)]
  pub refresh_auth: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CodecStreamLineResult {
  #[serde(default)]
  pub delta: Option<String>,
  #[serde(default)]
  pub text: Option<String>,
  #[serde(default)]
  pub thinking: Option<String>,
  #[serde(default)]
  pub thread_id: Option<String>,
  #[serde(default)]
  pub media_url: Option<String>,
  #[serde(default)]
  pub error: Option<String>,
  #[serde(default)]
  pub needs_auth: Option<String>,
  #[serde(default)]
  pub retry_after_refresh: bool,
  #[serde(default)]
  pub done: bool,
  #[serde(default)]
  pub kv_set: HashMap<String, String>,
  #[serde(default)]
  pub state: Option<Value>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CodecResponseResult {
  #[serde(default)]
  pub text: Option<String>,
  #[serde(default)]
  pub thinking: Option<String>,
  #[serde(default)]
  pub thread_id: Option<String>,
  #[serde(default)]
  pub media_url: Option<String>,
  #[serde(default)]
  pub media_urls: Vec<String>,
  #[serde(default)]
  pub error: Option<String>,
  #[serde(default)]
  pub needs_auth: Option<String>,
  #[serde(default)]
  pub retry_after_refresh: bool,
  #[serde(default)]
  pub kv_set: HashMap<String, String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CodecCheckAuthResult {
  #[serde(default)]
  pub authenticated: Option<bool>,
  #[serde(default)]
  pub needs_auth: Option<String>,
  #[serde(default)]
  pub display_name: Option<String>,
  #[serde(default)]
  pub avatar_url: Option<String>,
  #[serde(default)]
  pub error: Option<String>,
  #[serde(default)]
  pub kv_set: HashMap<String, String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CodecQuotaResult {
  #[serde(default)]
  pub summary: Option<String>,
  #[serde(default)]
  pub percent: Option<f64>,
  #[serde(default)]
  pub error: Option<String>,
  #[serde(default)]
  pub kv_set: HashMap<String, String>,
}

#[derive(Debug, Clone, Default)]
pub struct CodecAvailableHooks {
  pub build_send_request: bool,
  pub parse_stream_line: bool,
  pub parse_response: bool,
  pub build_check_auth_request: bool,
  pub parse_check_auth_response: bool,
  pub build_quota_request: bool,
  pub parse_quota_response: bool,
}

fn hex_encode(bytes: &[u8]) -> String {
  let mut out = String::with_capacity(bytes.len() * 2);
  for b in bytes {
    use std::fmt::Write as _;
    let _ = write!(&mut out, "{b:02x}");
  }
  out
}

fn js_sha256_hex(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
  let input = args
    .get_or_undefined(0)
    .to_string(ctx)?
    .to_std_string_escaped();
  let digest = Sha256::digest(input.as_bytes());
  Ok(JsValue::from(js_string!(hex_encode(&digest))))
}

fn js_hmac_sha256_hex(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
  let key = args
    .get_or_undefined(0)
    .to_string(ctx)?
    .to_std_string_escaped();
  let data = args
    .get_or_undefined(1)
    .to_string(ctx)?
    .to_std_string_escaped();
  let mut mac = Hmac::<Sha256>::new_from_slice(key.as_bytes())
    .map_err(|e| JsNativeError::error().with_message(e.to_string()))?;
  mac.update(data.as_bytes());
  let bytes = mac.finalize().into_bytes();
  Ok(JsValue::from(js_string!(hex_encode(&bytes))))
}

fn js_hmac_sha256_base64(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
  let key = args
    .get_or_undefined(0)
    .to_string(ctx)?
    .to_std_string_escaped();
  let data = args
    .get_or_undefined(1)
    .to_string(ctx)?
    .to_std_string_escaped();
  let mut mac = Hmac::<Sha256>::new_from_slice(key.as_bytes())
    .map_err(|e| JsNativeError::error().with_message(e.to_string()))?;
  mac.update(data.as_bytes());
  let bytes = mac.finalize().into_bytes();
  Ok(JsValue::from(js_string!(STANDARD.encode(bytes))))
}

fn js_base64_encode(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
  let input = args
    .get_or_undefined(0)
    .to_string(ctx)?
    .to_std_string_escaped();
  Ok(JsValue::from(js_string!(STANDARD.encode(input.as_bytes()))))
}

fn js_base64_decode(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
  let input = args
    .get_or_undefined(0)
    .to_string(ctx)?
    .to_std_string_escaped();
  let bytes = STANDARD
    .decode(input.trim())
    .map_err(|e| JsNativeError::error().with_message(format!("base64Decode failed: {e}")))?;
  let decoded = String::from_utf8_lossy(&bytes).to_string();
  Ok(JsValue::from(js_string!(decoded)))
}

fn js_uuid(_: &JsValue, _args: &[JsValue], _ctx: &mut Context) -> JsResult<JsValue> {
  Ok(JsValue::from(js_string!(uuid::Uuid::new_v4().to_string())))
}

fn js_now_ms(_: &JsValue, _args: &[JsValue], _ctx: &mut Context) -> JsResult<JsValue> {
  let ms = SystemTime::now()
    .duration_since(UNIX_EPOCH)
    .map(|d| d.as_millis() as f64)
    .unwrap_or(0.0);
  Ok(JsValue::new(ms))
}

fn build_sandbox_context(script: &str) -> Result<Context, String> {
  let mut ctx = Context::default();
  ctx.runtime_limits_mut().set_loop_iteration_limit(SANDBOX_LOOP_LIMIT);
  ctx.runtime_limits_mut().set_recursion_limit(SANDBOX_RECURSION_LIMIT);
  ctx.runtime_limits_mut().set_stack_size_limit(SANDBOX_STACK_SIZE_LIMIT);

  let codec_obj = ObjectInitializer::new(&mut ctx)
    .function(NativeFunction::from_fn_ptr(js_sha256_hex), js_string!("sha256Hex"), 1)
    .function(NativeFunction::from_fn_ptr(js_hmac_sha256_hex), js_string!("hmacSha256Hex"), 2)
    .function(
      NativeFunction::from_fn_ptr(js_hmac_sha256_base64),
      js_string!("hmacSha256Base64"),
      2,
    )
    .function(NativeFunction::from_fn_ptr(js_base64_encode), js_string!("base64Encode"), 1)
    .function(NativeFunction::from_fn_ptr(js_base64_decode), js_string!("base64Decode"), 1)
    .function(NativeFunction::from_fn_ptr(js_uuid), js_string!("uuid"), 0)
    .function(NativeFunction::from_fn_ptr(js_now_ms), js_string!("nowMs"), 0)
    .build();

  ctx
    .register_global_property(js_string!("codec"), codec_obj, Attribute::READONLY)
    .map_err(|e| format!("初始化协议沙箱 codec 对象失败: {e}"))?;

  let preamble = r#"
    var exports = {};
    var module = { exports: exports };
    var eval = function() { throw new Error("eval is disabled in protocol sandbox"); };
    var Function = function() { throw new Error("Function constructor is disabled in protocol sandbox"); };
  "#;
  ctx
    .eval(Source::from_bytes(preamble.as_bytes()))
    .map_err(|e| format!("初始化协议沙箱前缀失败: {e}"))?;

  ctx
    .eval(Source::from_bytes(script.as_bytes()))
    .map_err(|e| format!("执行 protocol.js 初始化失败: {e}"))?;

  Ok(ctx)
}

fn find_hook_callable(ctx: &mut Context, hook_name: &str) -> Result<Option<boa_engine::JsObject>, String> {
  let global = ctx.global_object();
  if let Ok(val) = global.get(js_string!(hook_name), ctx) {
    if let Some(obj) = val.as_object() {
      if obj.is_callable() {
        return Ok(Some(obj.clone()));
      }
    }
  }
  if let Ok(mod_val) = global.get(js_string!("module"), ctx) {
    if let Some(mod_obj) = mod_val.as_object() {
      if let Ok(exp_val) = mod_obj.get(js_string!("exports"), ctx) {
        if let Some(exp_obj) = exp_val.as_object() {
          if let Ok(fn_val) = exp_obj.get(js_string!(hook_name), ctx) {
            if let Some(fn_obj) = fn_val.as_object() {
              if fn_obj.is_callable() {
                return Ok(Some(fn_obj.clone()));
              }
            }
          }
        }
      }
    }
  }
  Ok(None)
}

pub fn validate_codec_script(script: &str) -> Result<CodecAvailableHooks, String> {
  if script.trim().is_empty() {
    return Err("protocol.js 内容不能为空".to_string());
  }
  if script.len() > MAX_CODEC_SCRIPT_BYTES {
    return Err(format!(
      "protocol.js 大小超过 {}KB 上限",
      MAX_CODEC_SCRIPT_BYTES / 1024
    ));
  }
  for forbidden in [
    "eval(",
    "new Function",
    "import(",
    "__proto__",
    "constructor.constructor",
  ] {
    if script.contains(forbidden) {
      return Err(format!("protocol.js 禁止使用动态求值或原型链越权语法: {forbidden}"));
    }
  }
  let mut ctx = build_sandbox_context(script)?;
  let mut hooks = CodecAvailableHooks::default();
  let mut found_any = false;
  for name in KNOWN_HOOKS {
    let exists = find_hook_callable(&mut ctx, name)?.is_some();
    if exists {
      found_any = true;
      match *name {
        "buildSendRequest" => hooks.build_send_request = true,
        "parseStreamLine" => hooks.parse_stream_line = true,
        "parseResponse" => hooks.parse_response = true,
        "buildCheckAuthRequest" => hooks.build_check_auth_request = true,
        "parseCheckAuthResponse" => hooks.parse_check_auth_response = true,
        "buildQuotaRequest" => hooks.build_quota_request = true,
        "parseQuotaResponse" => hooks.parse_quota_response = true,
        _ => {}
      }
    }
  }
  if !found_any {
    return Err(
      "protocol.js 至少需要导出一个协议编解码钩子（如 buildSendRequest / parseResponse / parseStreamLine）"
        .to_string(),
    );
  }
  Ok(hooks)
}

fn invoke_hook_sync(script: &str, hook_name: &str, args: Vec<Value>) -> Result<Option<Value>, String> {
  let mut ctx = build_sandbox_context(script)?;
  let Some(func) = find_hook_callable(&mut ctx, hook_name)? else {
    return Ok(None);
  };
  let mut js_args = Vec::with_capacity(args.len());
  for arg in &args {
    let val = JsValue::from_json(arg, &mut ctx)
      .map_err(|e| format!("序列化 {hook_name} 参数失败: {e}"))?;
    js_args.push(val);
  }
  let res = func
    .call(&JsValue::undefined(), &js_args, &mut ctx)
    .map_err(|e| format!("协议沙箱 {hook_name} 执行失败: {e}"))?;
  if res.is_undefined() || res.is_null() {
    return Ok(None);
  }
  let json = res
    .to_json(&mut ctx)
    .map_err(|e| format!("协议沙箱 {hook_name} 返回值无法序列化为 JSON: {e}"))?;
  Ok(Some(json))
}

pub async fn invoke_hook_json(
  script: String,
  hook_name: &'static str,
  args: Vec<Value>,
) -> Result<Option<Value>, String> {
  let handle = tokio::task::spawn_blocking(move || invoke_hook_sync(&script, hook_name, args));
  match tokio::time::timeout(Duration::from_millis(SANDBOX_EXEC_TIMEOUT_MS), handle).await {
    Ok(Ok(res)) => res,
    Ok(Err(e)) => Err(format!("协议沙箱任务异常: {e}")),
    Err(_) => Err(format!("协议沙箱 {hook_name} 执行超时")),
  }
}

struct StreamLineTask {
  line: String,
  state: Value,
  ctx_val: Value,
  reply_tx: tokio::sync::oneshot::Sender<Result<Option<CodecStreamLineResult>, String>>,
}

pub struct AsyncStreamCodecSession {
  tx: tokio::sync::mpsc::Sender<StreamLineTask>,
}

impl AsyncStreamCodecSession {
  pub async fn start(script: String) -> Result<Option<Self>, String> {
    let (init_tx, init_rx) = tokio::sync::oneshot::channel::<Result<bool, String>>();
    let (tx, mut rx) = tokio::sync::mpsc::channel::<StreamLineTask>(16);
    tokio::task::spawn_blocking(move || {
      let mut session = match StreamCodecSession::new(&script) {
        Ok(Some(s)) => {
          let _ = init_tx.send(Ok(true));
          s
        }
        Ok(None) => {
          let _ = init_tx.send(Ok(false));
          return;
        }
        Err(e) => {
          let _ = init_tx.send(Err(e));
          return;
        }
      };
      while let Some(task) = rx.blocking_recv() {
        let out = session.parse_line(&task.line, &task.state, &task.ctx_val);
        let _ = task.reply_tx.send(out);
      }
    });
    match tokio::time::timeout(Duration::from_millis(SANDBOX_EXEC_TIMEOUT_MS), init_rx).await {
      Ok(Ok(Ok(true))) => Ok(Some(Self { tx })),
      Ok(Ok(Ok(false))) => Ok(None),
      Ok(Ok(Err(e))) => Err(e),
      Ok(Err(_)) => Err("初始化流式协议沙箱失败".to_string()),
      Err(_) => Err("初始化流式协议沙箱超时".to_string()),
    }
  }

  pub async fn parse_line(
    &self,
    line: String,
    state: Value,
    ctx_val: Value,
  ) -> Result<Option<CodecStreamLineResult>, String> {
    let (reply_tx, reply_rx) = tokio::sync::oneshot::channel();
    self
      .tx
      .send(StreamLineTask {
        line,
        state,
        ctx_val,
        reply_tx,
      })
      .await
      .map_err(|_| "流式协议沙箱通道已关闭".to_string())?;
    match tokio::time::timeout(Duration::from_millis(SANDBOX_EXEC_TIMEOUT_MS), reply_rx).await {
      Ok(Ok(res)) => res,
      Ok(Err(_)) => Err("流式协议沙箱意外退出".to_string()),
      Err(_) => Err("流式协议沙箱 parseStreamLine 执行超时".to_string()),
    }
  }
}

struct StreamCodecSession {
  ctx: Context,
  hook: boa_engine::JsObject,
}

impl StreamCodecSession {
  pub fn new(script: &str) -> Result<Option<Self>, String> {
    let mut ctx = build_sandbox_context(script)?;
    let Some(hook) = find_hook_callable(&mut ctx, "parseStreamLine")? else {
      return Ok(None);
    };
    Ok(Some(Self { ctx, hook }))
  }

  pub fn parse_line(
    &mut self,
    line: &str,
    state: &Value,
    ctx_val: &Value,
  ) -> Result<Option<CodecStreamLineResult>, String> {
    let js_line = JsValue::from(js_string!(line));
    let js_state = JsValue::from_json(state, &mut self.ctx)
      .map_err(|e| format!("序列化流式 state 失败: {e}"))?;
    let js_ctx = JsValue::from_json(ctx_val, &mut self.ctx)
      .map_err(|e| format!("序列化流式 ctx 失败: {e}"))?;
    let res = self
      .hook
      .call(&JsValue::undefined(), &[js_line, js_state, js_ctx], &mut self.ctx)
      .map_err(|e| format!("协议沙箱 parseStreamLine 执行失败: {e}"))?;
    if res.is_undefined() || res.is_null() {
      return Ok(None);
    }
    let json = res
      .to_json(&mut self.ctx)
      .map_err(|e| format!("parseStreamLine 返回值无法转为 JSON: {e}"))?;
    let parsed: CodecStreamLineResult = serde_json::from_value(json)
      .map_err(|e| format!("parseStreamLine 返回结构无效: {e}"))?;
    Ok(Some(parsed))
  }
}

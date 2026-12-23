use std::collections::HashMap;
use std::ffi::CString;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, OnceLock, RwLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use base64::engine::general_purpose::STANDARD;
use base64::Engine as _;
use hmac::{Hmac, Mac};
use rquickjs::context::intrinsic;
use rquickjs::function::Args;
use rquickjs::{qjs, CaughtError, Coerced, Context, Ctx, Exception, Function, Object, Runtime, Value};
use serde::{Deserialize, Serialize};
use serde_json::Value as JsonValue;
use sha2::{Digest, Sha256};
use tokio::sync::{OwnedSemaphorePermit, Semaphore};

pub const MAX_CODEC_SCRIPT_BYTES: usize = 128 * 1024;
const SANDBOX_MEMORY_LIMIT_BYTES: usize = 32 * 1024 * 1024;
const SANDBOX_GC_THRESHOLD_BYTES: usize = 4 * 1024 * 1024;
const SANDBOX_MAX_STACK_SIZE_BYTES: usize = 512 * 1024;
const SANDBOX_EXEC_TIMEOUT_MS: u64 = 3_000;
const SANDBOX_MAX_CONCURRENCY: usize = 8;
const BYTECODE_CACHE_CAPACITY: usize = 64;

const KNOWN_HOOKS: &[&str] = &[
  "sendMessage",
  "checkAuth",
  "fetchQuota",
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
  pub body: Option<JsonValue>,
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
  pub state: Option<JsonValue>,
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

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum CodecStepAction {
  Request {
    request: CodecHttpRequestPlan,
    #[serde(default)]
    state: JsonValue,
    #[serde(default, rename = "kvSet")]
    kv_set: HashMap<String, String>,
  },
  Stream {
    request: CodecHttpRequestPlan,
    #[serde(default)]
    state: JsonValue,
    #[serde(default, rename = "kvSet")]
    kv_set: HashMap<String, String>,
  },
  Done {
    #[serde(default)]
    result: CodecResponseResult,
    #[serde(default, rename = "kvSet")]
    kv_set: HashMap<String, String>,
  },
  Error {
    #[serde(default)]
    code: String,
    message: String,
    #[serde(default)]
    retryable: bool,
    #[serde(default, rename = "needsAuth")]
    needs_auth: bool,
  },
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
  pub send_message: bool,
  pub check_auth: bool,
  pub fetch_quota: bool,
  pub build_send_request: bool,
  pub parse_stream_line: bool,
  pub parse_response: bool,
  pub build_check_auth_request: bool,
  pub parse_check_auth_response: bool,
  pub build_quota_request: bool,
  pub parse_quota_response: bool,
}

static SANDBOX_SEMAPHORE: OnceLock<Arc<Semaphore>> = OnceLock::new();
static BYTECODE_CACHE: OnceLock<RwLock<HashMap<String, Vec<u8>>>> = OnceLock::new();

fn sandbox_semaphore() -> Arc<Semaphore> {
  SANDBOX_SEMAPHORE
    .get_or_init(|| Arc::new(Semaphore::new(SANDBOX_MAX_CONCURRENCY)))
    .clone()
}

fn bytecode_cache() -> &'static RwLock<HashMap<String, Vec<u8>>> {
  BYTECODE_CACHE.get_or_init(|| RwLock::new(HashMap::new()))
}

fn now_epoch_ms() -> u64 {
  SystemTime::now()
    .duration_since(UNIX_EPOCH)
    .map(|d| d.as_millis() as u64)
    .unwrap_or(0)
}

fn hex_encode(bytes: &[u8]) -> String {
  let mut out = String::with_capacity(bytes.len() * 2);
  for b in bytes {
    use std::fmt::Write as _;
    let _ = write!(&mut out, "{b:02x}");
  }
  out
}

fn sha256_hex(bytes: &[u8]) -> String {
  hex_encode(&Sha256::digest(bytes))
}

fn format_qjs_error(ctx: &Ctx<'_>, label: &str) -> String {
  let caught = CaughtError::from_error(ctx, rquickjs::Error::Exception);
  match caught {
    CaughtError::Exception(ex) => {
      let msg = ex
        .message()
        .unwrap_or_else(|| "QuickJS exception".to_string());
      if msg.contains("interrupted") {
        format!("协议沙箱 {label} 执行超时或被中断")
      } else {
        format!("协议沙箱 {label} 执行失败: {msg}")
      }
    }
    CaughtError::Value(val) => {
      let text = ctx
        .json_stringify(val)
        .ok()
        .flatten()
        .and_then(|s| s.to_string().ok())
        .unwrap_or_else(|| "unknown JS error".to_string());
      format!("协议沙箱 {label} 执行失败: {text}")
    }
    CaughtError::Error(err) => format!("协议沙箱 {label} 执行失败: {err}"),
  }
}

fn install_codec_object(ctx: &Ctx<'_>) -> Result<(), String> {
  let codec = Object::new(ctx.clone()).map_err(|e| format!("初始化 codec 对象失败: {e}"))?;

  codec
    .set(
      "sha256Hex",
      Function::new(ctx.clone(), |input: Coerced<String>| {
        hex_encode(&Sha256::digest(input.0.as_bytes()))
      })
      .map_err(|e| format!("注册 codec.sha256Hex 失败: {e}"))?,
    )
    .map_err(|e| format!("绑定 codec.sha256Hex 失败: {e}"))?;

  codec
    .set(
      "hmacSha256Hex",
      Function::new(
        ctx.clone(),
        |ctx: Ctx<'_>, key: Coerced<String>, data: Coerced<String>| -> rquickjs::Result<String> {
          let mut mac = Hmac::<Sha256>::new_from_slice(key.0.as_bytes())
            .map_err(|e| Exception::throw_message(&ctx, &e.to_string()))?;
          mac.update(data.0.as_bytes());
          Ok(hex_encode(&mac.finalize().into_bytes()))
        },
      )
      .map_err(|e| format!("注册 codec.hmacSha256Hex 失败: {e}"))?,
    )
    .map_err(|e| format!("绑定 codec.hmacSha256Hex 失败: {e}"))?;

  codec
    .set(
      "hmacSha256Base64",
      Function::new(
        ctx.clone(),
        |ctx: Ctx<'_>, key: Coerced<String>, data: Coerced<String>| -> rquickjs::Result<String> {
          let mut mac = Hmac::<Sha256>::new_from_slice(key.0.as_bytes())
            .map_err(|e| Exception::throw_message(&ctx, &e.to_string()))?;
          mac.update(data.0.as_bytes());
          Ok(STANDARD.encode(mac.finalize().into_bytes()))
        },
      )
      .map_err(|e| format!("注册 codec.hmacSha256Base64 失败: {e}"))?,
    )
    .map_err(|e| format!("绑定 codec.hmacSha256Base64 失败: {e}"))?;

  codec
    .set(
      "base64Encode",
      Function::new(ctx.clone(), |input: Coerced<String>| {
        STANDARD.encode(input.0.as_bytes())
      })
      .map_err(|e| format!("注册 codec.base64Encode 失败: {e}"))?,
    )
    .map_err(|e| format!("绑定 codec.base64Encode 失败: {e}"))?;

  codec
    .set(
      "base64Decode",
      Function::new(
        ctx.clone(),
        |ctx: Ctx<'_>, input: Coerced<String>| -> rquickjs::Result<String> {
          let bytes = STANDARD
            .decode(input.0.trim())
            .map_err(|e| Exception::throw_message(&ctx, &format!("base64Decode failed: {e}")))?;
          Ok(String::from_utf8_lossy(&bytes).to_string())
        },
      )
      .map_err(|e| format!("注册 codec.base64Decode 失败: {e}"))?,
    )
    .map_err(|e| format!("绑定 codec.base64Decode 失败: {e}"))?;

  codec
    .set(
      "uuid",
      Function::new(ctx.clone(), || uuid::Uuid::new_v4().to_string())
        .map_err(|e| format!("注册 codec.uuid 失败: {e}"))?,
    )
    .map_err(|e| format!("绑定 codec.uuid 失败: {e}"))?;

  codec
    .set(
      "nowMs",
      Function::new(ctx.clone(), || now_epoch_ms() as f64)
        .map_err(|e| format!("注册 codec.nowMs 失败: {e}"))?,
    )
    .map_err(|e| format!("绑定 codec.nowMs 失败: {e}"))?;

  let exports = Object::new(ctx.clone()).map_err(|e| format!("初始化 exports 失败: {e}"))?;
  let module = Object::new(ctx.clone()).map_err(|e| format!("初始化 module 失败: {e}"))?;
  module
    .set("exports", exports.clone())
    .map_err(|e| format!("绑定 module.exports 失败: {e}"))?;

  let globals = ctx.globals();
  globals
    .set("codec", codec)
    .map_err(|e| format!("注入全局 codec 失败: {e}"))?;
  globals
    .set("exports", exports)
    .map_err(|e| format!("注入全局 exports 失败: {e}"))?;
  globals
    .set("module", module)
    .map_err(|e| format!("注入全局 module 失败: {e}"))?;

  Ok(())
}

fn configure_runtime_limits(rt: &Runtime, deadline_epoch_ms: Arc<AtomicU64>) {
  rt.set_memory_limit(SANDBOX_MEMORY_LIMIT_BYTES);
  rt.set_gc_threshold(SANDBOX_GC_THRESHOLD_BYTES);
  rt.set_max_stack_size(SANDBOX_MAX_STACK_SIZE_BYTES);
  rt.set_interrupt_handler(Some(Box::new(move || {
    let deadline = deadline_epoch_ms.load(Ordering::Relaxed);
    deadline != 0 && now_epoch_ms() >= deadline
  })));
}

fn compile_or_get_bytecode(script: &str) -> Result<Vec<u8>, String> {
  if script.len() > MAX_CODEC_SCRIPT_BYTES {
    return Err(format!(
      "protocol.js 大小超过 {}KB 上限",
      MAX_CODEC_SCRIPT_BYTES / 1024
    ));
  }
  if script.as_bytes().contains(&0) {
    return Err("protocol.js 不能包含 NUL 字节".to_string());
  }

  let cache_key = sha256_hex(script.as_bytes());
  if let Ok(guard) = bytecode_cache().read() {
    if let Some(bytes) = guard.get(&cache_key) {
      return Ok(bytes.clone());
    }
  }

  let rt = Runtime::new().map_err(|e| format!("创建协议编译运行时失败: {e}"))?;
  let deadline = Arc::new(AtomicU64::new(now_epoch_ms() + SANDBOX_EXEC_TIMEOUT_MS));
  configure_runtime_limits(&rt, deadline.clone());

  let ctx = Context::builder()
    .with::<intrinsic::Eval>()
    .with::<intrinsic::RegExpCompiler>()
    .with::<intrinsic::RegExp>()
    .build(&rt)
    .map_err(|e| format!("创建协议编译上下文失败: {e}"))?;

  let src = CString::new(script.as_bytes()).map_err(|_| "protocol.js 包含非法字节".to_string())?;
  let bytecode = ctx.with(|ctx| -> Result<Vec<u8>, String> {
    let raw_ctx = ctx.as_raw().as_ptr();
    let flags = (qjs::JS_EVAL_TYPE_GLOBAL | qjs::JS_EVAL_FLAG_COMPILE_ONLY) as i32;
    let compiled = unsafe {
      qjs::JS_Eval(
        raw_ctx,
        src.as_ptr(),
        script.len() as _,
        c"protocol.js".as_ptr(),
        flags,
      )
    };
    if unsafe { qjs::JS_IsException(compiled) } {
      return Err(format_qjs_error(&ctx, "compile"));
    }
    let mut out_len = std::mem::MaybeUninit::uninit();
    let buf = unsafe {
      qjs::JS_WriteObject(
        raw_ctx,
        out_len.as_mut_ptr(),
        compiled,
        qjs::JS_WRITE_OBJ_BYTECODE as i32,
      )
    };
    unsafe { qjs::JS_FreeValue(raw_ctx, compiled) };
    if buf.is_null() {
      return Err(format_qjs_error(&ctx, "writeBytecode"));
    }
    let out_len = unsafe { out_len.assume_init() } as usize;
    if out_len == 0 {
      unsafe { qjs::js_free(raw_ctx, buf as *mut _) };
      return Err("writeBytecode produced empty buffer".to_string());
    }
    let bytes = unsafe { std::slice::from_raw_parts(buf, out_len) }.to_vec();
    unsafe { qjs::js_free(raw_ctx, buf as *mut _) };
    Ok(bytes)
  })?;
  deadline.store(0, Ordering::Relaxed);

  if let Ok(mut guard) = bytecode_cache().write() {
    if guard.len() >= BYTECODE_CACHE_CAPACITY {
      guard.clear();
    }
    guard.insert(cache_key, bytecode.clone());
  }

  Ok(bytecode)
}

struct SandboxRuntime {
  _rt: Runtime,
  ctx: Context,
  deadline_epoch_ms: Arc<AtomicU64>,
}

impl SandboxRuntime {
  fn new(script: &str) -> Result<Self, String> {
    let bytecode = compile_or_get_bytecode(script)?;
    let rt = Runtime::new().map_err(|e| format!("初始化协议沙箱运行时失败: {e}"))?;
    let deadline_epoch_ms = Arc::new(AtomicU64::new(0));
    configure_runtime_limits(&rt, deadline_epoch_ms.clone());

    let ctx = Context::builder()
      .with::<intrinsic::Date>()
      .with::<intrinsic::RegExpCompiler>()
      .with::<intrinsic::RegExp>()
      .with::<intrinsic::Json>()
      .with::<intrinsic::MapSet>()
      .with::<intrinsic::TypedArrays>()
      .with::<intrinsic::Promise>()
      .with::<intrinsic::Proxy>()
      .with::<intrinsic::WeakRef>()
      .build(&rt)
      .map_err(|e| format!("初始化协议沙箱上下文失败: {e}"))?;

    let this = Self {
      _rt: rt,
      ctx,
      deadline_epoch_ms,
    };

    this.with_deadline("init", |ctx| {
      install_codec_object(&ctx)?;
      let raw_ctx = ctx.as_raw().as_ptr();
      let obj = unsafe {
        qjs::JS_ReadObject(
          raw_ctx,
          bytecode.as_ptr(),
          bytecode.len() as _,
          qjs::JS_READ_OBJ_BYTECODE as i32,
        )
      };
      if unsafe { qjs::JS_IsException(obj) } {
        return Err(format_qjs_error(&ctx, "readBytecode"));
      }
      let res = unsafe { qjs::JS_EvalFunction(raw_ctx, obj) };
      if unsafe { qjs::JS_IsException(res) } {
        return Err(format_qjs_error(&ctx, "init"));
      }
      unsafe { qjs::JS_FreeValue(raw_ctx, res) };
      Ok(())
    })?;

    Ok(this)
  }

  fn with_deadline<F, R>(&self, label: &str, f: F) -> Result<R, String>
  where
    F: FnOnce(Ctx<'_>) -> Result<R, String>,
  {
    let _ = label;
    self
      .deadline_epoch_ms
      .store(now_epoch_ms() + SANDBOX_EXEC_TIMEOUT_MS, Ordering::Relaxed);
    let out = self.ctx.with(f);
    self.deadline_epoch_ms.store(0, Ordering::Relaxed);
    out
  }

  fn call_hook(&self, hook_name: &str, args: &[JsonValue]) -> Result<Option<JsonValue>, String> {
    self.with_deadline(hook_name, |ctx| {
      let Some(func) = find_hook_callable(&ctx, hook_name)? else {
        return Ok(None);
      };
      let mut call_args = Args::new(ctx.clone(), args.len());
      for arg in args {
        let encoded = serde_json::to_string(arg)
          .map_err(|e| format!("序列化 {hook_name} 参数失败: {e}"))?;
        let val = ctx
          .json_parse(encoded)
          .map_err(|e| format!("解析 {hook_name} 参数为 JS 值失败: {e}"))?;
        call_args
          .push_arg(val)
          .map_err(|e| format!("压入 {hook_name} 参数失败: {e}"))?;
      }
      let res: Value<'_> = match func.call_arg(call_args) {
        Ok(v) => v,
        Err(rquickjs::Error::Exception) => return Err(format_qjs_error(&ctx, hook_name)),
        Err(e) => return Err(format!("协议沙箱 {hook_name} 执行失败: {e}")),
      };
      if res.is_undefined() || res.is_null() {
        return Ok(None);
      }
      let json_str = match ctx.json_stringify(res) {
        Ok(Some(s)) => s
          .to_string()
          .map_err(|e| format!("{hook_name} 返回字符串编码失败: {e}"))?,
        Ok(None) => return Ok(None),
        Err(rquickjs::Error::Exception) => return Err(format_qjs_error(&ctx, hook_name)),
        Err(e) => return Err(format!("{hook_name} 返回值无法转为 JSON: {e}")),
      };
      let parsed: JsonValue = serde_json::from_str(&json_str)
        .map_err(|e| format!("{hook_name} 返回 JSON 解析失败: {e}"))?;
      Ok(Some(parsed))
    })
  }
}

fn find_hook_callable<'js>(ctx: &Ctx<'js>, hook_name: &str) -> Result<Option<Function<'js>>, String> {
  let globals = ctx.globals();
  if let Ok(val) = globals.get::<_, Value<'js>>(hook_name) {
    if val.is_function() {
      if let Ok(func) = val.get::<Function<'js>>() {
        return Ok(Some(func));
      }
    }
  }
  if let Ok(mod_val) = globals.get::<_, Value<'js>>("module") {
    if mod_val.is_object() {
      if let Ok(mod_obj) = mod_val.get::<Object<'js>>() {
        if let Ok(exp_val) = mod_obj.get::<_, Value<'js>>("exports") {
          if exp_val.is_object() {
            if let Ok(exp_obj) = exp_val.get::<Object<'js>>() {
              if let Ok(fn_val) = exp_obj.get::<_, Value<'js>>(hook_name) {
                if fn_val.is_function() {
                  if let Ok(func) = fn_val.get::<Function<'js>>() {
                    return Ok(Some(func));
                  }
                }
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
      return Err(format!(
        "protocol.js 禁止使用动态求值或原型链越权语法: {forbidden}"
      ));
    }
  }
  let sandbox = SandboxRuntime::new(script)?;
  let mut hooks = CodecAvailableHooks::default();
  let mut found_any = false;
  sandbox.with_deadline("validate", |ctx| {
    for name in KNOWN_HOOKS {
      if find_hook_callable(&ctx, name)?.is_some() {
        found_any = true;
        match *name {
          "sendMessage" => hooks.send_message = true,
          "checkAuth" => hooks.check_auth = true,
          "fetchQuota" => hooks.fetch_quota = true,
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
    Ok(())
  })?;
  if !found_any {
    return Err(
      "protocol.js 至少需要导出一个协议编解码钩子（如 sendMessage / buildSendRequest / parseResponse / parseStreamLine）"
        .to_string(),
    );
  }
  Ok(hooks)
}

pub fn script_has_hook(script: &str, hook_name: &str) -> Result<bool, String> {
  let sandbox = SandboxRuntime::new(script)?;
  sandbox.with_deadline("hasHook", |ctx| Ok(find_hook_callable(&ctx, hook_name)?.is_some()))
}

fn invoke_hook_sync(
  script: &str,
  hook_name: &str,
  args: Vec<JsonValue>,
) -> Result<Option<JsonValue>, String> {
  let sandbox = SandboxRuntime::new(script)?;
  sandbox.call_hook(hook_name, &args)
}

pub async fn invoke_hook_json(
  script: String,
  hook_name: &'static str,
  args: Vec<JsonValue>,
) -> Result<Option<JsonValue>, String> {
  let permit = tokio::time::timeout(
    Duration::from_millis(SANDBOX_EXEC_TIMEOUT_MS),
    sandbox_semaphore().acquire_owned(),
  )
  .await
  .map_err(|_| format!("协议沙箱 {hook_name} 等待并发槽位超时"))?
  .map_err(|_| "协议沙箱信号量已关闭".to_string())?;

  let handle = tokio::task::spawn_blocking(move || {
    let _permit = permit;
    invoke_hook_sync(&script, hook_name, args)
  });

  match tokio::time::timeout(Duration::from_millis(SANDBOX_EXEC_TIMEOUT_MS + 1_000), handle).await {
    Ok(Ok(res)) => res,
    Ok(Err(e)) => Err(format!("协议沙箱任务异常: {e}")),
    Err(_) => Err(format!("协议沙箱 {hook_name} 执行超时")),
  }
}

struct StreamLineTask {
  line: String,
  state: JsonValue,
  ctx_val: JsonValue,
  reply_tx: tokio::sync::oneshot::Sender<Result<Option<CodecStreamLineResult>, String>>,
}

pub struct AsyncStreamCodecSession {
  tx: tokio::sync::mpsc::Sender<StreamLineTask>,
  _permit: OwnedSemaphorePermit,
}

impl AsyncStreamCodecSession {
  pub async fn start(script: String) -> Result<Option<Self>, String> {
    let permit = tokio::time::timeout(
      Duration::from_millis(SANDBOX_EXEC_TIMEOUT_MS),
      sandbox_semaphore().acquire_owned(),
    )
    .await
    .map_err(|_| "流式协议沙箱等待并发槽位超时".to_string())?
    .map_err(|_| "协议沙箱信号量已关闭".to_string())?;

    let (init_tx, init_rx) = tokio::sync::oneshot::channel::<Result<bool, String>>();
    let (tx, mut rx) = tokio::sync::mpsc::channel::<StreamLineTask>(16);

    tokio::task::spawn_blocking(move || {
      let sandbox = match SandboxRuntime::new(&script) {
        Ok(s) => s,
        Err(e) => {
          let _ = init_tx.send(Err(e));
          return;
        }
      };
      let has_hook = sandbox
        .with_deadline("hasParseStreamLine", |ctx| {
          Ok(find_hook_callable(&ctx, "parseStreamLine")?.is_some())
        })
        .unwrap_or(false);
      if !has_hook {
        let _ = init_tx.send(Ok(false));
        return;
      }
      let _ = init_tx.send(Ok(true));

      while let Some(task) = rx.blocking_recv() {
        let args = [JsonValue::String(task.line), task.state, task.ctx_val];
        let out = sandbox.call_hook("parseStreamLine", &args).and_then(|opt| match opt {
          Some(json) => serde_json::from_value::<CodecStreamLineResult>(json)
            .map(Some)
            .map_err(|e| format!("parseStreamLine 返回结构无效: {e}")),
          None => Ok(None),
        });
        let _ = task.reply_tx.send(out);
      }
    });

    match tokio::time::timeout(Duration::from_millis(SANDBOX_EXEC_TIMEOUT_MS + 1_000), init_rx).await
    {
      Ok(Ok(Ok(true))) => Ok(Some(Self {
        tx,
        _permit: permit,
      })),
      Ok(Ok(Ok(false))) => Ok(None),
      Ok(Ok(Err(e))) => Err(e),
      Ok(Err(_)) => Err("初始化流式协议沙箱失败".to_string()),
      Err(_) => Err("初始化流式协议沙箱超时".to_string()),
    }
  }

  pub async fn parse_line(
    &self,
    line: String,
    state: JsonValue,
    ctx_val: JsonValue,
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
    match tokio::time::timeout(Duration::from_millis(SANDBOX_EXEC_TIMEOUT_MS + 1_000), reply_rx).await
    {
      Ok(Ok(res)) => res,
      Ok(Err(_)) => Err("流式协议沙箱意外退出".to_string()),
      Err(_) => Err("流式协议沙箱 parseStreamLine 执行超时".to_string()),
    }
  }
}

#[cfg(test)]
mod tests {
  use super::*;
  use std::time::Instant;

  #[tokio::test]
  async fn codec_helpers_work() {
    let script = r#"
      function testCodec(input) {
        return {
          sha: codec.sha256Hex(input.text),
          hmacHex: codec.hmacSha256Hex(input.key, input.text),
          hmacB64: codec.hmacSha256Base64(input.key, input.text),
          b64: codec.base64Encode(input.text),
          dec: codec.base64Decode(codec.base64Encode(input.text)),
          uuidLen: codec.uuid().length,
          nowPositive: codec.nowMs() > 0
        };
      }
      module.exports = { testCodec: testCodec };
    "#;
    let out = invoke_hook_json(
      script.to_string(),
      "testCodec",
      vec![serde_json::json!({ "key": "secret", "text": "hello" })],
    )
    .await
    .unwrap()
    .unwrap();
    assert_eq!(
      out["sha"].as_str().unwrap(),
      "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824"
    );
    assert_eq!(out["b64"].as_str().unwrap(), "aGVsbG8=");
    assert_eq!(out["dec"].as_str().unwrap(), "hello");
    assert_eq!(out["hmacHex"].as_str().unwrap().len(), 64);
    assert!(!out["hmacB64"].as_str().unwrap().is_empty());
    assert_eq!(out["uuidLen"].as_u64().unwrap(), 36);
    assert_eq!(out["nowPositive"].as_bool().unwrap(), true);
  }

  #[tokio::test]
  async fn infinite_loop_is_interrupted() {
    let script = r#"
      function buildSendRequest() {
        while (true) {}
      }
      module.exports = { buildSendRequest: buildSendRequest };
    "#;
    let start = Instant::now();
    let res = invoke_hook_json(script.to_string(), "buildSendRequest", vec![]).await;
    assert!(res.is_err(), "expected interrupt error, got {:?}", res);
    assert!(
      start.elapsed() < Duration::from_millis(4_500),
      "interrupt took too long: {:?}",
      start.elapsed()
    );
  }

  #[tokio::test]
  async fn memory_bomb_is_rejected() {
    let script = r#"
      function buildSendRequest() {
        var s = "x".repeat(64 * 1024 * 1024);
        return { url: s };
      }
      module.exports = { buildSendRequest: buildSendRequest };
    "#;
    let res = invoke_hook_json(script.to_string(), "buildSendRequest", vec![]).await;
    assert!(res.is_err(), "expected memory limit error, got {:?}", res);
  }

  #[tokio::test]
  async fn deep_recursion_is_rejected() {
    let script = r#"
      function f() { return f(); }
      function buildSendRequest() { return f(); }
      module.exports = { buildSendRequest: buildSendRequest };
    "#;
    let res = invoke_hook_json(script.to_string(), "buildSendRequest", vec![]).await;
    assert!(res.is_err(), "expected stack overflow error, got {:?}", res);
  }

  #[tokio::test]
  async fn eval_and_function_constructor_disabled_at_engine_level() {
    let script_fn = r#"
      function buildSendRequest() {
        var k = "constr" + "uctor";
        var fn = (() => {})[k]("return 1");
        return { url: String(fn()) };
      }
      module.exports = { buildSendRequest: buildSendRequest };
    "#;
    let res_fn = invoke_hook_json(script_fn.to_string(), "buildSendRequest", vec![]).await;
    assert!(
      res_fn.is_err(),
      "expected Function constructor disabled, got {:?}",
      res_fn
    );

    let script_eval = r#"
      function buildSendRequest() {
        var e = "ev" + "al";
        return { url: String(globalThis[e]("1+1")) };
      }
      module.exports = { buildSendRequest: buildSendRequest };
    "#;
    let res_eval = invoke_hook_json(script_eval.to_string(), "buildSendRequest", vec![]).await;
    assert!(
      res_eval.is_err(),
      "expected eval disabled, got {:?}",
      res_eval
    );
  }
}

use super::*;
use crate::observability::log_event;
use crate::protocol_client::{ProtocolOutcome, SubmissionCheckpoint};
use crate::protocol_muse::{self as muse, MuseStudioOutcome};
use crate::sync_bundle::sha256_hex_bytes;
use rusqlite::{params, OptionalExtension};
use serde_json::{json, Value};
use std::io::Seek;
use std::sync::LazyLock;

// Leave room for the JSON and SSE envelopes after Base64 expansion under a 16 MiB event limit.
pub(crate) const MCP_MAX_BYTES: u64 = 11 * 1024 * 1024;
static PROCESS: LazyLock<String> = LazyLock::new(|| Uuid::new_v4().to_string());
type Result<T> = std::result::Result<T, &'static str>;

#[derive(Default)]
pub(crate) struct Access {
  pub models: HashMap<String, Vec<AccountKey>>,
  routed: HashSet<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Prompt {
  pub model: String,
  pub prompt: String,
  pub kind: String,
  pub idempotency_key: String,
}

#[derive(Serialize, Deserialize)]
struct Receipt {
  id: String,
  account: AccountKey,
  fingerprint: String,
  process: String,
  started: u64,
  status: String,
  error: Option<String>,
  files: Vec<Output>,
}

#[derive(Serialize, Deserialize)]
struct Output {
  id: String,
  cache_name: String,
  mime: String,
  size: u64,
  sha256: String,
}

pub(crate) struct Original {
  pub file: tokio::fs::File,
  pub size: u64,
  pub mime: String,
  pub name: String,
  pub sha256: String,
}

#[derive(Clone)]
pub(crate) struct Media {
  pub manager: Arc<SessionManager>,
  pub app: Option<AppHandle>,
}

impl Receipt {
  fn decode(raw: &str, access: &Access) -> Result<Self> {
    let mut job: Self = serde_json::from_str(raw).map_err(|_| "storage_unavailable")?;
    if !access.models.values().any(|keys| keys.contains(&job.account)) {
      return Err("not_found");
    }
    if job.process != *PROCESS && matches!(job.status.as_str(), "pending" | "processing" | "retrieving") {
      job.status = "failed".into();
      job.error = Some("interrupted".into());
    }
    Ok(job)
  }

  fn log(&self, level: &str, event: &str) {
    log_event(
      level,
      "media",
      &format!(
        "request={} provider={} event={event} status={} files={} elapsed_ms={} version={}",
        self.id,
        self.account.provider_id.as_str(),
        self.status,
        self.files.len(),
        now_ms().saturating_sub(self.started),
        env!("CARGO_PKG_VERSION"),
      ),
    );
  }

  async fn update(&mut self, manager: &SessionManager, status: &str, error: Option<&str>) -> Result<()> {
    self.status = status.into();
    self.error = error.map(str::to_owned);
    let payload = serde_json::to_string(self).map_err(|_| "storage_unavailable")?;
    manager.inner.lock().await.storage.media_receipts(|db| {
      let count = db.execute("UPDATE media_requests SET payload=?1 WHERE id=?2", params![payload, self.id])?;
      if count != 1 {
        return Err(rusqlite::Error::QueryReturnedNoRows);
      }
      Ok(())
    })?;
    self.log(if error.is_some() { "ERROR" } else { "INFO" }, error.unwrap_or(status));
    Ok(())
  }
}

impl Access {
  fn from_store(store: &AccountsStoreFile) -> Self {
    let gateway = &store.settings.local_gateway;
    // Profiles can retain private pools even when this build has no gateway controls.
    if cfg!(has_local_extensions) && gateway.enabled && !gateway.pools.is_empty() {
      return Self::from_gateway(store);
    }
    let mut access = Self::default();
    for raw in &store.settings.computer_use.local_brain_agent_keys {
      access.add_account(store, raw, None);
    }
    access
  }

  fn from_gateway(store: &AccountsStoreFile) -> Self {
    let mut access = Self::default();
    let mut seen = HashSet::new();
    for pool in store.settings.local_gateway.pools.iter().filter(|p| p.enabled) {
      let alias = &pool.model_alias;
      // Only the gateway extension can apply a multi-account pool's routing policy.
      if !seen.insert(alias) || pool.account_keys.len() != 1 {
        access.models.remove(alias);
        access.routed.insert(alias.clone());
        continue;
      }
      access.add_account(store, &pool.account_keys[0], Some(alias));
    }
    access
  }

  fn add_account(&mut self, store: &AccountsStoreFile, raw: &str, alias: Option<&str>) {
    let Some((provider, uuid)) = raw.split_once(':') else { return };
    let Some(account) = SessionManager::protocol_brain_account(store, provider, uuid) else { return };
    if account.auth_state == AuthState::Authenticated
      && (account.provider_id.is_muse() || account.provider_id.is_hark())
    {
      let model = alias.unwrap_or(account.provider_id.as_str());
      self
        .models
        .entry(model.into())
        .or_default()
        .push(AccountKey { provider_id: account.provider_id.clone(), uuid: account.uuid.clone() });
    }
  }
}

impl Media {
  pub async fn authorize(&self, token: &str, expected_token: &str) -> Option<Access> {
    use crate::browser_bridge::constant_time_eq;
    if token.is_empty() || !constant_time_eq(token, expected_token) {
      return None;
    }
    let locked = self.manager.inner.lock().await;
    let server = &locked.store.settings.local_mcp;
    // An already accepted connection can finish reading its headers after a token reset.
    if !server.enabled || (!server.token.is_empty() && !constant_time_eq(token, &server.token)) {
      return None;
    }
    Some(Access::from_store(&locked.store))
  }

  async fn check_permission(&self, name: &str) -> Result<()> {
    let settings = self.manager.get_computer_use_settings().await;
    if crate::mcp_bridge::tool_denial(&settings, name, &Value::Null).is_some() {
      return Err("permission_denied");
    }
    Ok(())
  }

  async fn reserve(&self, access: &Access, input: &Prompt) -> Result<(Receipt, bool)> {
    if access.routed.contains(&input.model) {
      return Err("gateway_routing_required");
    }
    if access.models.is_empty() {
      return Err("account_unavailable");
    }
    let accounts = access.models.get(&input.model).ok_or("not_found")?;
    let account = accounts.first().ok_or("not_found")?.clone();
    if input.prompt.trim().is_empty()
      || input.prompt.len() > 64 * 1024
      || !matches!(input.kind.as_str(), "image" | "video")
    {
      return Err("invalid_request");
    }
    let retry = Uuid::parse_str(&input.idempotency_key).map_err(|_| "invalid_request")?.to_string();
    let job = Receipt {
      id: format!("req_{}", Uuid::new_v4().simple()),
      account,
      fingerprint: sha256_hex_bytes(json!([input.model, input.kind, input.prompt]).to_string().as_bytes()),
      process: PROCESS.clone(),
      started: now_ms(),
      status: "pending".into(),
      error: None,
      files: Vec::new(),
    };
    let payload = serde_json::to_string(&job).map_err(|_| "storage_unavailable")?;
    // Reserve before the first provider write. A lost response must never cause another submission.
    let existing = self.manager.inner.lock().await.storage.media_receipts(|db| {
      if db.execute(
        "INSERT INTO media_requests(id,retry_id,payload) VALUES(?1,?2,?3)
         ON CONFLICT(retry_id) DO NOTHING",
        params![job.id, retry, payload],
      )? == 1
      {
        return Ok(None);
      }
      db.query_row("SELECT payload FROM media_requests WHERE retry_id=?1", params![retry], |row| {
        row.get::<_, String>(0)
      })
      .map(Some)
    })?;
    if let Some(raw) = existing {
      let prior = Receipt::decode(&raw, access)?;
      if prior.fingerprint != job.fingerprint || !accounts.contains(&prior.account) {
        return Err("idempotency_conflict");
      }
      prior.log("DEBUG", "replay");
      return Ok((prior, false));
    }
    job.log("INFO", "accepted");
    Ok((job, true))
  }

  pub async fn submit(&self, access: &Access, input: Prompt) -> Result<Value> {
    self.check_permission("send_prompt").await?;
    let (mut job, fresh) = self.reserve(access, &input).await?;
    if !fresh {
      return self.describe(&job).await;
    }
    let response = json!({"request_id":job.id, "status":"pending", "files":[]});
    let candidates = access.models[&input.model].clone();
    let media = self.clone();
    tokio::spawn(async move {
      let result = media.generate(&mut job, &input, &candidates).await;
      let (status, error) = match result {
        Ok(()) if !job.files.is_empty() => ("completed", None),
        Ok(()) => ("completed", Some("original_missing")),
        Err(cause) if job.status == "retrieving" => ("completed", Some(cause)),
        Err(cause) => ("failed", Some(cause)),
      };
      if let Err(cause) = job.update(&media.manager, status, error).await {
        job.log("ERROR", cause);
      }
    });
    Ok(response)
  }

  async fn lookup(&self, access: &Access, id: &str) -> Result<Receipt> {
    let raw = self
      .manager
      .inner
      .lock()
      .await
      .storage
      .media_receipts(|db| {
        db.query_row("SELECT payload FROM media_requests WHERE id=?1", params![id], |row| row.get::<_, String>(0))
          .optional()
      })?
      .ok_or("not_found")?;
    Receipt::decode(&raw, access)
  }

  pub async fn status(&self, access: &Access, id: &str) -> Result<Value> {
    self.check_permission("get_request_status").await?;
    self.describe(&self.lookup(access, id).await?).await
  }

  async fn describe(&self, job: &Receipt) -> Result<Value> {
    let mut files = Vec::new();
    for file in &job.files {
      files.push(file.metadata(&job.id, self.open(file).await));
    }
    let mut result = json!({"request_id":job.id, "status":job.status, "files":files});
    if let Some(error) = &job.error {
      result["error"] = json!(error);
    }
    Ok(result)
  }

  async fn registered(&self, access: &Access, id: &str) -> Result<(String, Output)> {
    let (request, _) = id.strip_prefix("file_").and_then(|s| s.split_once('_')).ok_or("not_found")?;
    let job = self.lookup(access, &format!("req_{request}")).await?;
    let output = job.files.into_iter().find(|f| f.id == id).ok_or("not_found")?;
    Ok((job.id, output))
  }

  pub async fn metadata(&self, access: &Access, id: &str) -> Result<Value> {
    self.check_permission("get_attachment").await?;
    let (request, file) = self.registered(access, id).await?;
    Ok(file.metadata(&request, self.open(&file).await))
  }

  pub async fn original(&self, access: &Access, id: &str) -> Result<Original> {
    self.check_permission("get_attachment").await?;
    let (request, file) = self.registered(access, id).await?;
    let result = self.open(&file).await;
    if let Err(cause) = result.as_ref() {
      log_event("WARN", "media", &format!("request={request} event={cause} expected_bytes={}", file.size));
    }
    result
  }

  async fn open(&self, output: &Output) -> Result<Original> {
    let path = self
      .manager
      .resolve_media_cache_file(self.app.as_ref(), &output.cache_name)
      .await
      .map_err(|_| "unavailable")?
      .ok_or("evicted")?;
    let size = output.size;
    let sha256 = output.sha256.clone();
    let file = tokio::task::spawn_blocking(move || {
      let meta = path.symlink_metadata().map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
          "evicted"
        } else {
          "unavailable"
        }
      })?;
      if !meta.is_file() || meta.len() != size {
        return Err("unavailable");
      }
      let mut file = std::fs::File::open(path).map_err(|_| "unavailable")?;
      use sha2::{Digest, Sha256};
      let mut hash = Sha256::new();
      if std::io::copy(&mut file, &mut hash).map_err(|_| "unavailable")? != size
        || format!("{:x}", hash.finalize()) != sha256
      {
        return Err("unavailable");
      }
      file.rewind().map_err(|_| "unavailable")?;
      Ok(file)
    })
    .await
    .map_err(|_| "unavailable")??;
    Ok(Original {
      file: tokio::fs::File::from_std(file),
      size,
      mime: output.mime.clone(),
      name: output.filename(),
      sha256: output.sha256.clone(),
    })
  }
}

impl Output {
  fn filename(&self) -> String {
    format!("{}.{}", self.id, SessionManager::safe_media_cache_ext(Some(&self.mime), None, ""))
  }

  fn metadata(&self, request: &str, opened: Result<Original>) -> Value {
    let mut value = json!({
      "id":self.id, "request_id":request, "filename":self.filename(),
      "mime_type":self.mime, "size_bytes":self.size, "sha256":self.sha256,
      "status":opened.as_ref().err().copied().unwrap_or("available"),
    });
    if opened.is_ok() {
      if self.size <= MCP_MAX_BYTES {
        value["resource_uri"] = json!(format!("diehao://media/{}", self.id));
      } else {
        value["mcp_error"] = json!("too_large");
        value["mcp_max_bytes"] = json!(MCP_MAX_BYTES);
      }
      value["download_path"] = json!(format!("/v1/files/{}/content", self.id));
    }
    value
  }

  fn cache(root: &Path, request: &str, kind: &str, bytes: &[u8], sha256: String) -> Result<Self> {
    if bytes.len() as u64 > muse::MUSE_MAX_LOCAL_STREAM_BYTES {
      return Err("too_large");
    }
    let mime = muse::detect_mime_from_magic(bytes).ok_or("unsupported_original")?;
    if !mime.starts_with(&format!("{kind}/")) {
      return Err("unsupported_original");
    }
    let ext = SessionManager::safe_media_cache_ext(Some(mime), None, "");
    let dir = root.join("media_cache");
    std::fs::create_dir_all(&dir).map_err(|_| "cache_write_failed")?;
    let cache_name = SessionManager::write_media_cache_file(&dir, ext, bytes).map_err(|_| "cache_write_failed")?;
    SessionManager::prune_media_cache_dir(&dir);
    Ok(Self {
      id: format!("file_{}_{}", request.trim_start_matches("req_"), Uuid::new_v4().simple()),
      cache_name,
      mime: mime.into(),
      size: bytes.len() as u64,
      sha256,
    })
  }
}

async fn media_checkpoint(started: &AtomicBool, sending: bool) -> std::result::Result<(), String> {
  started.store(sending, Ordering::Relaxed);
  Ok(())
}

impl Media {
  async fn generate(&self, job: &mut Receipt, input: &Prompt, candidates: &[AccountKey]) -> Result<()> {
    let mut failure = "account_unavailable";
    for key in candidates {
      let _guard = self.manager.acquire_account_protocol_channel(key).await;
      {
        let locked = self.manager.inner.lock().await;
        let settings = &locked.store.settings;
        if !settings.local_mcp.enabled
          || crate::mcp_bridge::tool_denial(&settings.computer_use, "send_prompt", &Value::Null).is_some()
        {
          return Err("permission_denied");
        }
        if !Access::from_store(&locked.store).models.get(&input.model).is_some_and(|keys| keys.contains(key)) {
          continue;
        }
      }
      job.account = key.clone();
      job.update(&self.manager, "processing", None).await?;
      let started = AtomicBool::new(false);
      let checkpoint: SubmissionCheckpoint<'_, bool> = &|sending| Box::pin(media_checkpoint(&started, sending));
      match self.generate_on_account(job, input, key, checkpoint).await {
        Err(cause @ ("proxy_unavailable" | "provider_auth_required" | "provider_failed"))
          if !started.load(Ordering::Relaxed) => failure = cause,
        result => return result,
      }
    }
    Err(failure)
  }

  async fn generate_on_account(
    &self,
    job: &mut Receipt,
    input: &Prompt,
    key: &AccountKey,
    checkpoint: SubmissionCheckpoint<'_, bool>,
  ) -> Result<()> {
    let (proxy, timezone, root) = {
      let locked = self.manager.inner.lock().await;
      let account = locked
        .store
        .accounts
        .iter()
        .find(|a| a.provider_id == key.provider_id && a.uuid == key.uuid)
        .filter(|a| a.auth_state == AuthState::Authenticated)
        .ok_or("account_unavailable")?;
      let proxy =
        SessionManager::resolve_account_effective_proxy(&locked.store, account).map_err(|_| "proxy_unavailable")?;
      let timezone = account.timezone.clone().or_else(|| {
        let pool = account.proxy_pool_id.as_ref()?;
        locked.store.proxy_pools.iter().find(|p| &p.id == pool)?.timezone.clone()
      });
      (proxy, timezone, locked.app_data_dir.clone())
    };
    let app = self.app.as_ref().ok_or("account_unavailable")?;
    let cookie =
      self.manager.read_protocol_cookie_header_for_key(app, key).await.map_err(|_| "provider_auth_required")?;
    if key.provider_id.is_muse() {
      return self.muse_originals(job, input, proxy.as_ref(), &cookie, checkpoint, &root).await;
    }
    let originals = if key.provider_id.is_hark() {
      let reply =
        match crate::protocol_hark::send_media_request(proxy.as_ref(), &cookie, timezone.as_deref(), &input.prompt, checkpoint)
          .await
        {
          ProtocolOutcome::Ok(reply) => reply,
          ProtocolOutcome::NeedsApproval { .. } => return Err("approval_required"),
          ProtocolOutcome::NeedsAuth(_) => return Err("provider_auth_required"),
          ProtocolOutcome::FallbackWebView(_) => return Err("provider_failed"),
        };
      job.update(&self.manager, "retrieving", None).await?;
      let mut outputs = Vec::new();
      for item in reply.media.into_iter().filter(|m| m.kind == input.kind).take(10) {
        outputs.push(provider_original(&item, &key.provider_id, proxy.as_ref(), &cookie).await);
      }
      outputs
    } else {
      return Err("unsupported_provider");
    };
    self.cache_originals(job, root, input.kind.clone(), originals).await
  }

  async fn cache_originals(
    &self,
    job: &mut Receipt,
    root: PathBuf,
    kind: String,
    originals: Vec<Result<Vec<u8>>>,
  ) -> Result<()> {
    let request = job.id.clone();
    let remaining = 10usize.saturating_sub(job.files.len());
    let (files, failure) = tokio::task::spawn_blocking(move || {
      let mut files = Vec::new();
      let mut failure = None;
      for original in originals {
        let bytes = match original {
          Ok(bytes) => bytes,
          Err(cause) => {
            if cause == "original_missing" || failure.is_none() {
              failure = Some(cause);
            }
            continue;
          }
        };
        if files.len() == remaining {
          break;
        }
        match Output::cache(&root, &request, &kind, &bytes, sha256_hex_bytes(&bytes)) {
          Ok(file) => files.push(file),
          Err(cause) => failure = Some(cause),
        }
      }
      (files, failure)
    })
    .await
    .map_err(|_| "cache_write_failed")?;
    let partial = job.account.provider_id.is_muse() && !files.is_empty() && failure == Some("original_missing");
    job.files.extend(files);
    if partial {
      job.update(&self.manager, "retrieving", None).await?;
    }
    failure.map_or(Ok(()), Err)
  }

  async fn finish_muse_poll(
    &self,
    job: &mut Receipt,
    root: &Path,
    kind: &str,
    poll: &mut muse::MuseMediaPoll,
    outcome: std::result::Result<MuseStudioOutcome, tokio::time::error::Elapsed>,
  ) -> Result<MuseStudioOutcome> {
    if let Ok(outcome) = outcome {
      return Ok(outcome);
    }
    let outputs: Vec<_> = poll.partial.drain(..).filter_map(|item| item.bytes.map(Ok)).collect();
    if !outputs.is_empty() {
      job.update(&self.manager, "retrieving", None).await?;
      self.cache_originals(job, root.into(), kind.into(), outputs).await?;
    }
    Err("original_timeout")
  }

  async fn cache_muse_snapshot(
    &self,
    job: &mut Receipt,
    root: &Path,
    kind: &str,
    outputs: Vec<Result<Vec<u8>>>,
    confirmed: bool,
  ) -> Result<bool> {
    let previous = job.files.len();
    self.cache_originals(job, root.into(), kind.into(), outputs).await?;
    if !confirmed && job.files.len() > previous {
      job.update(&self.manager, "retrieving", None).await?;
    }
    Ok(confirmed)
  }

  async fn resume_muse_approval(
    &self,
    account: &AccountKey,
    proxy: Option<&Url>,
    cookie: &str,
    session: &str,
    mut approval: DirectApprovalRequest,
    (node, poll): muse::MuseMediaResume<'_>,
    seen: &mut HashSet<String>,
  ) -> Result<()> {
    loop {
      let id = approval.approval_id.trim();
      if !self.manager.auto_approve.load(Ordering::SeqCst)
        || approval.conversation_id.as_deref().map(str::trim) != Some(session)
        || id.is_empty()
        || seen.len() >= MAX_PROTOCOL_AUTO_APPROVALS
        || !seen.insert(id.to_owned())
      {
        return Err("approval_required");
      }
      let decision = pick_muse_auto_approve_decision(&approval).ok_or("approval_required")?;
      // Keep one approval budget across stream resumes and delayed history polls.
      match Box::pin(self.manager.resolve_muse_approval_with_tracking(
        account, proxy, cookie, Some(session), id, &decision, approval.message_revision,
        approval.allow_always_scope.as_deref(), None, false, Some((node, poll)),
      )).await {
        ProtocolOutcome::NeedsApproval { approval: next, .. } => approval = next,
        ProtocolOutcome::NeedsAuth(_) => return Err("provider_auth_required"),
        ProtocolOutcome::Ok(_) | ProtocolOutcome::FallbackWebView(_) => return Ok(()),
      }
    }
  }

  async fn muse_originals(
    &self,
    job: &mut Receipt,
    input: &Prompt,
    proxy: Option<&Url>,
    cookie: &str,
    checkpoint: SubmissionCheckpoint<'_, bool>,
    root: &Path,
  ) -> Result<()> {
    let _in_flight = MuseInFlightGuard::enter(&self.manager.in_flight_protocol_muse, base_account_key(&job.account));
    let node = Uuid::new_v4().to_string();
    let params = muse::MuseStudioSendParams {
      account_uuid: job.account.uuid.clone(),
      proxy_url: proxy.cloned(),
      cookie_header: cookie.into(),
      session_id: None,
      session_title: "Diehao Media".into(),
      request_node_id: node.clone(),
      prompt: input.prompt.clone(),
      attachments: Vec::new(),
      hard_timeout_secs: 600,
      allow_thumbnail_fallback: false,
      max_media_bytes: muse::MUSE_MAX_LOCAL_STREAM_BYTES as usize,
      // Studio has a separate picker. Both media approval paths use the live protocol policy below.
      auto_approve: false,
      expected_media_kind: Some(input.kind.clone()),
    };
    let mut poll = muse::MuseMediaPoll::default();
    let outcome = muse::submit_media_turn(params, checkpoint, &mut poll).await;
    let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(600);
    let mut seen = HashSet::new();
    let session = match outcome {
      MuseStudioOutcome::Completed { session_id, .. } => {
        job.update(&self.manager, "retrieving", None).await?;
        session_id
      }
      MuseStudioOutcome::NeedsVerify { session_id, .. } => {
        job.log("WARN", "submission_unconfirmed");
        session_id
      }
      MuseStudioOutcome::NeedsAuth(_) => return Err("provider_auth_required"),
      MuseStudioOutcome::NeedsApproval { session_id, approval, .. } => {
        tokio::time::timeout_at(deadline, self.resume_muse_approval(
          &job.account, proxy, cookie, &session_id, approval, (&node, &mut poll), &mut seen,
        )).await.map_err(|_| "original_timeout")??;
        session_id
      }
      MuseStudioOutcome::FailedBeforeSubmit(_) => return Err("provider_failed"),
    };
    for attempt in 1..=120 {
      let outcome =
        tokio::time::timeout_at(deadline, muse::read_media_turn(proxy, cookie, &session, &node, &input.kind, &mut poll))
          .await;
      match self.finish_muse_poll(job, root, &input.kind, &mut poll, outcome).await? {
        MuseStudioOutcome::Completed { media, .. } => {
          if job.status != "retrieving" {
            job.update(&self.manager, "retrieving", None).await?;
          }
          let outputs: Vec<_> = media
            .into_iter()
            .map(|m| {
              let reason =
                if m.download_error.as_deref() == Some("too_large") { "too_large" } else { "original_missing" };
              m.bytes.ok_or(reason)
            })
            .collect();
          match self.cache_muse_snapshot(job, root, &input.kind, outputs, poll.confirmed()).await {
            Ok(true) => return Ok(()),
            Ok(false) => {}
            Err("original_missing") if attempt < 120 && job.files.len() < 10 => {}
            Err(cause) => return Err(cause),
          }
        }
        MuseStudioOutcome::NeedsAuth(_) => return Err("provider_auth_required"),
        MuseStudioOutcome::NeedsApproval { approval, .. } => {
          poll.root_message_complete = false;
          tokio::time::timeout_at(deadline, self.resume_muse_approval(
            &job.account, proxy, cookie, &session, approval, (&node, &mut poll), &mut seen,
          )).await.map_err(|_| "original_timeout")??;
        }
        MuseStudioOutcome::FailedBeforeSubmit(_) => return Err("provider_failed"),
        MuseStudioOutcome::NeedsVerify { .. } => {}
      }
      if attempt == 1 || attempt % 12 == 0 {
        job.log("DEBUG", &format!("awaiting_original attempt={attempt}"));
      }
      tokio::time::sleep(std::time::Duration::from_secs(5)).await;
    }
    Err("original_timeout")
  }
}

async fn provider_original(
  item: &GroupMediaAttachment,
  provider: &ProviderId,
  proxy: Option<&Url>,
  cookie: &str,
) -> Result<Vec<u8>> {
  if item.url.starts_with("data:") {
    if item
      .url
      .split_once(',')
      .is_some_and(|(_, payload)| payload.trim().len() > media_cache::INLINE_LIMIT.div_ceil(3) * 4)
    {
      return Err("too_large");
    }
    let (_, bytes) = SessionManager::decode_data_url_bytes(&item.url).ok_or("original_missing")?;
    return if bytes.len() <= media_cache::INLINE_LIMIT { Ok(bytes) } else { Err("too_large") };
  }
  if !item.url.starts_with("https://") {
    return Err("original_missing");
  }
  let mut response =
    crate::protocol_client::fetch_media_response(proxy, provider, cookie, &item.url).await.ok_or("original_missing")?;
  read_provider_response(&mut response, &item.kind).await
}

async fn read_provider_response(response: &mut reqwest::Response, kind: &str) -> Result<Vec<u8>> {
  crate::protocol_client::read_original_response(response, media_cache::http_media_limit(kind)).await
}

#[cfg(test)]
mod tests;

use super::*;

pub(crate) fn build_plugin_no_redirect_client(
  proxy_url: Option<&Url>,
  timeout_secs: u64,
  is_local_bridge: bool,
) -> Result<reqwest::Client, String> {
  let effective_proxy = if is_local_bridge { None } else { proxy_url };
  let is_dynamic = effective_proxy.is_some_and(crate::proxy_bridge::is_dynamic_rotating_proxy);
  let mut builder = crate::platform::new_reqwest_client_builder()
    .user_agent(crate::protocol_client::CHROME_UA)
    .redirect(reqwest::redirect::Policy::none())
    .connect_timeout(Duration::from_secs(10))
    .timeout(Duration::from_secs(timeout_secs));
  if is_dynamic {
    builder = builder.pool_max_idle_per_host(0);
  } else {
    builder = builder
      .pool_idle_timeout(Duration::from_secs(30))
      .pool_max_idle_per_host(4);
  }
  if is_local_bridge {
    builder = builder.no_proxy();
  } else if let Some(upstream) = effective_proxy {
    let effective = crate::proxy_bridge::resolve_local_http_proxy(upstream)?;
    let proxy = reqwest::Proxy::all(effective.as_str())
      .map_err(|e| format!("构造插件代理失败: {e}"))?;
    builder = builder.proxy(proxy);
  } else {
    builder = builder.dns_resolver(crate::protocol_client::public_dns_resolver());
  }
  builder
    .build()
    .map_err(|e| format!("初始化插件网络客户端失败: {e}"))
}

pub(crate) fn should_attach_cookie_for_host(manifest: &AgentPluginManifest, host: &str) -> bool {
  if manifest.permissions.cookie_hosts.is_empty() {
    return false;
  }
  manifest
    .permissions
    .cookie_hosts
    .iter()
    .any(|ch| host_matches(host, ch))
}

pub(crate) fn validate_hop_url(manifest: &AgentPluginManifest, raw: &str, is_local_bridge: bool) -> Result<Url, String> {
  let parsed = Url::parse(raw).map_err(|_| format!("插件请求 URL 无效: {raw}"))?;
  if is_local_bridge {
    let is_loopback = parsed.scheme() == "http"
      && parsed
        .host_str()
        .is_some_and(|h| h.eq_ignore_ascii_case("127.0.0.1") || h.eq_ignore_ascii_case("localhost"));
    if is_loopback && parsed.port().is_some() {
      return Ok(parsed);
    }
    return Err("local_bridge 模式仅允许请求 127.0.0.1 或 localhost 指定端口".to_string());
  }
  validate_https_public_url(raw, &manifest.permissions.allowed_hosts)
}

pub(crate) async fn send_with_verified_redirects(
  client: &reqwest::Client,
  manifest: &AgentPluginManifest,
  method: reqwest::Method,
  initial_url: Url,
  headers: &HashMap<String, String>,
  body: Option<&Value>,
  cookie_header: &str,
  is_local_bridge: bool,
) -> Result<reqwest::Response, String> {
  let mut cur_url = initial_url;
  let mut cur_method = method;

  for _hop in 0..=MAX_REDIRECT_HOPS {
    let host = cur_url.host_str().unwrap_or("");
    let mut req = client.request(cur_method.clone(), cur_url.clone());
    for (k, v) in headers {
      if k.eq_ignore_ascii_case("cookie") || k.eq_ignore_ascii_case("host") {
        continue;
      }
      req = req.header(k, v);
    }
    if !cookie_header.trim().is_empty() && should_attach_cookie_for_host(manifest, host) {
      req = req.header(reqwest::header::COOKIE, cookie_header);
    }
    if let Some(b) = body {
      if cur_method != reqwest::Method::GET && cur_method != reqwest::Method::HEAD {
        if let Value::String(s) = b {
          req = req.body(s.clone());
        } else {
          req = req.json(b);
        }
      }
    }

    let resp = req.send().await.map_err(|e| format_reqwest_err(&e))?;
    if resp.status().is_redirection() {
      let loc = resp
        .headers()
        .get(reqwest::header::LOCATION)
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| "重定向缺少 Location 头".to_string())?;
      let next_url = cur_url
        .join(loc)
        .map_err(|_| "重定向 URL 解析失败".to_string())?;
      validate_hop_url(manifest, next_url.as_str(), is_local_bridge)?;
      if resp.status() == reqwest::StatusCode::SEE_OTHER
        || ((resp.status() == reqwest::StatusCode::MOVED_PERMANENTLY
          || resp.status() == reqwest::StatusCode::FOUND)
          && cur_method == reqwest::Method::POST)
      {
        cur_method = reqwest::Method::GET;
      }
      cur_url = next_url;
      continue;
    }
    return Ok(resp);
  }
  Err("插件请求重定向次数过多".to_string())
}

pub(crate) fn format_reqwest_err(err: &reqwest::Error) -> String {
  crate::protocol_client::format_reqwest_error(err)
}

pub(crate) fn missing_required_cookies(
  manifest: &AgentPluginManifest,
  all_cookies: &HashMap<String, String>,
) -> Vec<String> {
  manifest
    .auth
    .required_cookie_names
    .iter()
    .map(|s| s.trim())
    .filter(|name| {
      !name.is_empty()
        && all_cookies
          .get(*name)
          .map(|v| v.trim().is_empty())
          .unwrap_or(true)
    })
    .map(ToString::to_string)
    .collect()
}

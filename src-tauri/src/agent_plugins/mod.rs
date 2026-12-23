pub(crate) mod sandbox;
use self::sandbox::{
  AsyncStreamCodecSession, CodecCheckAuthResult, CodecHttpRequestPlan, CodecQuotaResult,
  CodecResponseResult,
};
use crate::protocol_client::{DirectUploadAttachment, ProtocolOutcome, ProtocolReply};
use crate::providers::{
  builtin_provider_specs, host_matches, is_valid_plugin_id, sync_plugin_providers,
  PluginSettingField, ProviderId, ProviderInfo, ProviderSpec,
};
use crate::site_adapters::{sync_plugin_site_adapters, SiteAdapterConfig};
use crate::storage::now_ms;
use base64::engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD};
use base64::Engine as _;
use ed25519_dalek::{Signature, Verifier, VerifyingKey};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{Cursor, Read, Write};
use std::net::IpAddr;
use std::path::{Path, PathBuf};
use std::sync::{OnceLock, RwLock};
use std::time::Duration;
use tokio::sync::mpsc::UnboundedSender;
use url::Url;
use uuid::Uuid;
use zip::ZipArchive;

const RAW_SERVER_URL: &str = match option_env!("DIEHAO_SERVER_URL") {
  Some(v) => v,
  None => "",
};

const PRO_PUBLIC_KEY_B64: &str = match option_env!("DIEHAO_PRO_PUBLIC_KEY_B64") {
  Some(v) => v,
  None => "",
};

const BUILD_IOS_APP_STORE: Option<&str> = option_env!("DIEHAO_IOS_APP_STORE");
const PLUGIN_SIGN_PREFIX: &str = "DHPLG1";
const MAX_DHPKG_COMPRESSED_BYTES: usize = 2 * 1024 * 1024;
const MAX_DHPKG_UNCOMPRESSED_BYTES: usize = 4 * 1024 * 1024;
const MAX_DHPKG_FILES: usize = 32;
const MAX_ICON_BYTES: usize = 64 * 1024;
const MAX_KV_TOTAL_BYTES: usize = 256 * 1024;
const MAX_REDIRECT_HOPS: usize = 5;

mod types;
mod store;
mod manifest;
mod package;
mod market;
mod settings;
mod template;
mod http;
mod stream;
mod auth_quota;
mod send;

pub use types::*;
pub use store::*;
pub use manifest::*;
pub use package::*;
pub use market::*;
pub use settings::*;
pub(crate) use template::*;
pub(crate) use http::*;
pub(crate) use stream::*;
pub use auth_quota::*;
pub use send::*;

#[cfg(test)]
mod tests;

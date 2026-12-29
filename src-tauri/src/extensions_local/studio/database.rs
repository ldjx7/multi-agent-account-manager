use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudioNode {
  pub id: String,
  pub kind: String,
  pub title: String,
  #[serde(default)]
  pub prompt: String,
  #[serde(default)]
  pub x: f64,
  #[serde(default)]
  pub y: f64,
  #[serde(default)]
  pub account_key: Option<String>,
  #[serde(default)]
  pub status: String,
  #[serde(default)]
  pub output_text: String,
  #[serde(default)]
  pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudioEdge {
  pub id: String,
  pub source: String,
  pub target: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudioProject {
  pub id: String,
  pub name: String,
  #[serde(default)]
  pub nodes: Vec<StudioNode>,
  #[serde(default)]
  pub edges: Vec<StudioEdge>,
  #[serde(default)]
  pub created_at_ms: u64,
  #[serde(default)]
  pub updated_at_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudioRunInfo {
  pub run_id: String,
  pub project_id: String,
  pub status: String,
  pub started_at_ms: u64,
  pub finished_at_ms: Option<u64>,
  pub error: Option<String>,
}

fn db_path(app: &AppHandle) -> Result<PathBuf, String> {
  let dir = app
    .path()
    .app_data_dir()
    .map_err(|e| format!("获取应用数据目录失败: {e}"))?;
  std::fs::create_dir_all(&dir).map_err(|e| format!("创建数据目录失败: {e}"))?;
  Ok(dir.join("studio.db"))
}

pub fn open_db(app: &AppHandle) -> Result<Connection, String> {
  let path = db_path(app)?;
  let conn = Connection::open(&path).map_err(|e| format!("打开 studio.db 失败: {e}"))?;
  let _ = conn.busy_timeout(std::time::Duration::from_millis(5000));
  let _ = conn.execute_batch("PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;");
  conn
    .execute_batch(
      "CREATE TABLE IF NOT EXISTS studio_projects (
         id TEXT PRIMARY KEY,
         name TEXT NOT NULL,
         nodes_json TEXT NOT NULL,
         edges_json TEXT NOT NULL,
         created_at_ms INTEGER NOT NULL,
         updated_at_ms INTEGER NOT NULL
       );
       CREATE TABLE IF NOT EXISTS studio_runs (
         run_id TEXT PRIMARY KEY,
         project_id TEXT NOT NULL,
         status TEXT NOT NULL,
         started_at_ms INTEGER NOT NULL,
         finished_at_ms INTEGER,
         error TEXT
       );",
    )
    .map_err(|e| format!("初始化 studio.db 表失败: {e}"))?;
  Ok(conn)
}

pub fn list_projects(app: &AppHandle) -> Result<Vec<StudioProject>, String> {
  let conn = open_db(app)?;
  let mut stmt = conn
    .prepare("SELECT id, name, nodes_json, edges_json, created_at_ms, updated_at_ms FROM studio_projects ORDER BY updated_at_ms DESC")
    .map_err(|e| format!("查询工程失败: {e}"))?;
  let rows = stmt
    .query_map([], |row| {
      let nodes_json: String = row.get(2)?;
      let edges_json: String = row.get(3)?;
      Ok(StudioProject {
        id: row.get(0)?,
        name: row.get(1)?,
        nodes: serde_json::from_str(&nodes_json).unwrap_or_default(),
        edges: serde_json::from_str(&edges_json).unwrap_or_default(),
        created_at_ms: row.get::<_, i64>(4)? as u64,
        updated_at_ms: row.get::<_, i64>(5)? as u64,
      })
    })
    .map_err(|e| format!("读取工程行失败: {e}"))?;
  let mut out = Vec::new();
  for r in rows {
    if let Ok(p) = r {
      out.push(p);
    }
  }
  Ok(out)
}

pub fn get_project(app: &AppHandle, project_id: &str) -> Result<Option<StudioProject>, String> {
  let projects = list_projects(app)?;
  Ok(projects.into_iter().find(|p| p.id == project_id))
}

pub fn save_project(app: &AppHandle, project: &StudioProject) -> Result<(), String> {
  let conn = open_db(app)?;
  let nodes_json = serde_json::to_string(&project.nodes).unwrap_or_else(|_| "[]".to_string());
  let edges_json = serde_json::to_string(&project.edges).unwrap_or_else(|_| "[]".to_string());
  conn
    .execute(
      "INSERT INTO studio_projects (id, name, nodes_json, edges_json, created_at_ms, updated_at_ms)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6)
       ON CONFLICT(id) DO UPDATE SET
         name=excluded.name,
         nodes_json=excluded.nodes_json,
         edges_json=excluded.edges_json,
         updated_at_ms=excluded.updated_at_ms",
      params![
        project.id,
        project.name,
        nodes_json,
        edges_json,
        project.created_at_ms as i64,
        project.updated_at_ms as i64
      ],
    )
    .map_err(|e| format!("保存工程失败: {e}"))?;
  Ok(())
}

pub fn delete_project(app: &AppHandle, project_id: &str) -> Result<(), String> {
  let conn = open_db(app)?;
  conn
    .execute("DELETE FROM studio_projects WHERE id = ?1", params![project_id])
    .map_err(|e| format!("删除工程失败: {e}"))?;
  conn
    .execute("DELETE FROM studio_runs WHERE project_id = ?1", params![project_id])
    .map_err(|e| format!("删除工程运行记录失败: {e}"))?;
  Ok(())
}

pub fn upsert_run(app: &AppHandle, run: &StudioRunInfo) -> Result<(), String> {
  let conn = open_db(app)?;
  conn
    .execute(
      "INSERT INTO studio_runs (run_id, project_id, status, started_at_ms, finished_at_ms, error)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6)
       ON CONFLICT(run_id) DO UPDATE SET
         status=excluded.status,
         finished_at_ms=excluded.finished_at_ms,
         error=excluded.error",
      params![
        run.run_id,
        run.project_id,
        run.status,
        run.started_at_ms as i64,
        run.finished_at_ms.map(|v| v as i64),
        run.error
      ],
    )
    .map_err(|e| format!("保存运行状态失败: {e}"))?;
  Ok(())
}

pub fn list_runs(app: &AppHandle, project_id: &str) -> Result<Vec<StudioRunInfo>, String> {
  let conn = open_db(app)?;
  let mut stmt = conn
    .prepare("SELECT run_id, project_id, status, started_at_ms, finished_at_ms, error FROM studio_runs WHERE project_id = ?1 ORDER BY started_at_ms DESC LIMIT 20")
    .map_err(|e| format!("查询运行记录失败: {e}"))?;
  let rows = stmt
    .query_map(params![project_id], |row| {
      Ok(StudioRunInfo {
        run_id: row.get(0)?,
        project_id: row.get(1)?,
        status: row.get(2)?,
        started_at_ms: row.get::<_, i64>(3)? as u64,
        finished_at_ms: row.get::<_, Option<i64>>(4)?.map(|v| v as u64),
        error: row.get(5)?,
      })
    })
    .map_err(|e| format!("读取运行记录失败: {e}"))?;
  let mut out = Vec::new();
  for r in rows {
    if let Ok(item) = r {
      out.push(item);
    }
  }
  Ok(out)
}

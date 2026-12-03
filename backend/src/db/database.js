import Database from 'better-sqlite3';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const dbPath = path.join(__dirname, '..', '..', 'agentops.db');

const db = new Database(dbPath, { timeout: 30000 });
db.pragma('journal_mode = WAL');
db.pragma('busy_timeout = 30000');

function ensureColumn(table, column, typeDef) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some(c => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${typeDef}`);
  }
}

export const initDb = () => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      plan TEXT DEFAULT 'free',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS pipeline_runs (
      id TEXT PRIMARY KEY,
      pipeline_id TEXT,
      user_id TEXT,
      repo_url TEXT,
      branch TEXT,
      status TEXT,
      current_step TEXT,
      started_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      completed_at DATETIME,
      result_json TEXT
    );
    
    CREATE TABLE IF NOT EXISTS agent_logs (
      id TEXT PRIMARY KEY,
      pipeline_id TEXT,
      user_id TEXT,
      agent_name TEXT,
      level TEXT,
      message TEXT,
      timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    
    CREATE TABLE IF NOT EXISTS deployments (
      id TEXT PRIMARY KEY,
      pipeline_id TEXT,
      user_id TEXT,
      image_name TEXT,
      image_tag TEXT,
      status TEXT,
      deployment_name TEXT,
      endpoint TEXT,
      deployed_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    
    CREATE TABLE IF NOT EXISTS alerts (
      id TEXT PRIMARY KEY,
      pipeline_id TEXT,
      user_id TEXT,
      severity TEXT,
      message TEXT,
      suggestion TEXT,
      is_resolved INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // Non-destructive migrations for existing databases (preserves existing data)
  ensureColumn('pipeline_runs', 'user_id', 'TEXT');
  ensureColumn('pipeline_runs', 'pipeline_number', 'INTEGER');
  ensureColumn('pipeline_runs', 'repo_name', 'TEXT');
  ensureColumn('pipeline_runs', 'deploy_target', 'TEXT');
  ensureColumn('pipeline_runs', 'steps_json', 'TEXT');
  ensureColumn('pipeline_runs', 'logs_json', 'TEXT');
  ensureColumn('agent_logs', 'user_id', 'TEXT');
  ensureColumn('deployments', 'user_id', 'TEXT');
  ensureColumn('alerts', 'user_id', 'TEXT');
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_pipeline_user_num ON pipeline_runs(user_id, pipeline_number) WHERE user_id IS NOT NULL AND pipeline_number IS NOT NULL`);
};

// ─── Users ───────────────────────────────────────────────────────────────────
export const createUser = (id, name, email, password_hash, plan = 'free') => {
  return db
    .prepare('INSERT INTO users (id, name, email, password_hash, plan) VALUES (?, ?, ?, ?, ?)')
    .run(id, name, email, password_hash, plan);
};

export const getUserByEmail = (email) => {
  return db.prepare('SELECT * FROM users WHERE email = ?').get(email);
};

export const getUserById = (id) => {
  return db.prepare('SELECT id, name, email, plan, created_at FROM users WHERE id = ?').get(id);
};

function extractRepoName(repoUrl = '') {
  const cleaned = String(repoUrl).trim().replace(/\/+$/, '').replace(/\.git$/, '');
  const m = cleaned.match(/github\.com[:/]([^/]+)\/([^/]+)/);
  if (m) return `${m[1]}/${m[2]}`;
  return cleaned || 'unknown/repo';
}

// ─── Pipelines (User-scoped, atomic sequential numbering) ────────────────────
const insertPipelineTx = db.transaction((id, pipeline_id, repo_url, branch, user_id, deploy_target = 'kubernetes') => {
  let pipelineNumber = null;
  if (user_id) {
    const row = db
      .prepare('SELECT COALESCE(MAX(pipeline_number), 0) + 1 AS next_num FROM pipeline_runs WHERE user_id = ?')
      .get(user_id);
    pipelineNumber = row.next_num;
  }
  const repoName = extractRepoName(repo_url);
  const stepsInit = JSON.stringify({ code_analysis: 'idle', cicd: 'idle', deployment: 'idle', monitoring: 'idle' });
  const stmt = db.prepare(
    'INSERT INTO pipeline_runs (id, pipeline_id, user_id, pipeline_number, repo_url, repo_name, branch, deploy_target, status, current_step, steps_json, logs_json, result_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  stmt.run(id, pipeline_id, user_id, pipelineNumber, repo_url, repoName, branch, deploy_target, 'running', 'code_analysis', stepsInit, '[]', '{}');
  return pipelineNumber;
});

export const insertPipeline = (id, pipeline_id, repo_url, branch, user_id = null, deploy_target = 'kubernetes') => {
  return insertPipelineTx(id, pipeline_id, repo_url, branch, user_id, deploy_target);
};

export const updatePipeline = (pipeline_id, status, current_step, result_json, steps_json = null, logs_json = null) => {
  const completedAt = (status === 'completed' || status === 'failed') ? new Date().toISOString() : null;
  const sets = ['status = ?', 'current_step = ?', 'result_json = ?'];
  const params = [status, current_step, result_json];
  if (steps_json !== null) {
    sets.push('steps_json = ?');
    params.push(steps_json);
  }
  if (logs_json !== null) {
    sets.push('logs_json = ?');
    params.push(logs_json);
  }
  if (completedAt) {
    sets.push('completed_at = ?');
    params.push(completedAt);
  }
  params.push(pipeline_id);
  const stmt = db.prepare(`UPDATE pipeline_runs SET ${sets.join(', ')} WHERE pipeline_id = ?`);
  return stmt.run(...params);
};

export const getPipelineHistory = (user_id, limit = 50, offset = 0) => {
  return db
    .prepare('SELECT * FROM pipeline_runs WHERE user_id = ? ORDER BY pipeline_number DESC, started_at DESC LIMIT ? OFFSET ?')
    .all(user_id, limit, offset);
};

export const getPipelineById = (id, user_id) => {
  return db.prepare('SELECT * FROM pipeline_runs WHERE pipeline_id = ? AND user_id = ?').get(id, user_id);
};

export const getCurrentPipeline = (user_id) => {
  return db.prepare('SELECT * FROM pipeline_runs WHERE user_id = ? ORDER BY started_at DESC LIMIT 1').get(user_id);
};

export const deletePipeline = (id, user_id) => {
  return db.prepare('DELETE FROM pipeline_runs WHERE pipeline_id = ? AND user_id = ?').run(id, user_id);
};

// ─── Logs (User-scoped) ──────────────────────────────────────────────────────
export const insertLog = (id, pipeline_id, agent_name, level, message, user_id = null) => {
  const stmt = db.prepare(
    'INSERT INTO agent_logs (id, pipeline_id, user_id, agent_name, level, message) VALUES (?, ?, ?, ?, ?, ?)'
  );
  return stmt.run(id, pipeline_id, user_id, agent_name, level, message);
};

export const getLogsByPipeline = (pipeline_id, user_id) => {
  return db
    .prepare('SELECT * FROM agent_logs WHERE pipeline_id = ? AND user_id = ? ORDER BY timestamp ASC')
    .all(pipeline_id, user_id);
};

export const getRecentLogs = (user_id, limit = 100) => {
  return db
    .prepare('SELECT * FROM agent_logs WHERE user_id = ? ORDER BY timestamp DESC LIMIT ?')
    .all(user_id, limit);
};

// ─── Deployments (User-scoped) ───────────────────────────────────────────────
export const insertDeployment = (id, pipeline_id, image_name, image_tag, status, deployment_name, endpoint, user_id = null) => {
  const stmt = db.prepare(
    'INSERT INTO deployments (id, pipeline_id, user_id, image_name, image_tag, status, deployment_name, endpoint) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  );
  return stmt.run(id, pipeline_id, user_id, image_name, image_tag, status, deployment_name, endpoint);
};

export const getDeployments = (user_id) => {
  return db.prepare('SELECT * FROM deployments WHERE user_id = ? ORDER BY deployed_at DESC').all(user_id);
};

export const getDeploymentById = (id, user_id) => {
  return db.prepare('SELECT * FROM deployments WHERE id = ? AND user_id = ?').get(id, user_id);
};

export const getCurrentDeployment = (user_id) => {
  return db.prepare('SELECT * FROM deployments WHERE user_id = ? ORDER BY deployed_at DESC LIMIT 1').get(user_id);
};

// ─── Alerts (User-scoped) ────────────────────────────────────────────────────
export const insertAlert = (id, pipeline_id, severity, message, suggestion, user_id = null) => {
  const stmt = db.prepare(
    'INSERT INTO alerts (id, pipeline_id, user_id, severity, message, suggestion) VALUES (?, ?, ?, ?, ?, ?)'
  );
  return stmt.run(id, pipeline_id, user_id, severity, message, suggestion);
};

export const getActiveAlerts = (user_id) => {
  return db
    .prepare('SELECT * FROM alerts WHERE user_id = ? AND is_resolved = 0 ORDER BY created_at DESC')
    .all(user_id);
};

export const resolveAlert = (id, user_id) => {
  return db.prepare('UPDATE alerts SET is_resolved = 1 WHERE id = ? AND user_id = ?').run(id, user_id);
};

export default db;

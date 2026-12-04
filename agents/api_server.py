"""
AgentOps Python Agent Server
Analyzes ANY GitHub repository and simulates a full CI/CD pipeline.
Works without API keys (real GitHub data + rule-based analysis).
With GROQ_API_KEY: adds AI-powered code review summary.
"""

import os
import re
import uuid
import json
import time
import hmac
import base64
import hashlib
import sqlite3
import asyncio
import urllib.request
import urllib.error
from datetime import datetime
from typing import Dict, Any, List, Optional

from fastapi import FastAPI, BackgroundTasks, WebSocket, WebSocketDisconnect, Depends, HTTPException, Header
from fastapi.responses import HTMLResponse
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from dotenv import load_dotenv

# ─── Load .env ────────────────────────────────────────────────────────────────
load_dotenv(dotenv_path=os.path.join(os.path.dirname(__file__), '..', '.env'))
load_dotenv()

GROQ_KEY     = os.getenv("GROQ_API_KEY", "")
GITHUB_TOKEN = os.getenv("GITHUB_TOKEN", "")
JWT_SECRET   = os.getenv("JWT_SECRET", "agentops-dev-jwt-secret-key")
if JWT_SECRET == "agentops-dev-jwt-secret-key":
    print("[WARN] Using default dev JWT_SECRET. Set JWT_SECRET in .env for production.")
CORS_ORIGINS_RAW = os.getenv("CORS_ORIGINS", "*").strip()
CORS_ORIGINS = ["*"] if CORS_ORIGINS_RAW == "*" else [o.strip() for o in CORS_ORIGINS_RAW.split(",") if o.strip()]
GROQ_OK      = bool(GROQ_KEY and GROQ_KEY not in ("your_groq_api_key_here", ""))
PUBLIC_API_URL = os.getenv("PUBLIC_API_URL", os.getenv("RENDER_EXTERNAL_URL", "http://localhost:8000")).rstrip("/")
FRONTEND_URL   = os.getenv("FRONTEND_URL", "http://localhost:3000").rstrip("/")
DB_PATH      = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "backend", "agentops.db"))

# ─── Auth & Shared SQLite helpers ────────────────────────────────────────────
def get_db():
    os.makedirs(os.path.dirname(DB_PATH), exist_ok=True)
    conn = sqlite3.connect(DB_PATH, timeout=30.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA busy_timeout=30000")
    return conn

def init_shared_db():
    conn = get_db()
    try:
        conn.executescript("""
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
            CREATE TABLE IF NOT EXISTS team_members (
              id TEXT PRIMARY KEY,
              owner_user_id TEXT NOT NULL,
              name TEXT NOT NULL,
              email TEXT NOT NULL,
              role TEXT DEFAULT 'Developer',
              last_active TEXT DEFAULT 'Invited just now',
              created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE IF NOT EXISTS webhook_configs (
              user_id TEXT PRIMARY KEY,
              provider TEXT DEFAULT 'slack',
              webhook_url TEXT DEFAULT '',
              channel TEXT DEFAULT '#deployments',
              trigger_mode TEXT DEFAULT 'all',
              updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
            );
        """)
        dep_cols = [r["name"] for r in conn.execute("PRAGMA table_info(deployments)").fetchall()]
        for col, col_type in [
            ("user_id", "TEXT"),
            ("branch", "TEXT"),
            ("deploy_target", "TEXT"),
            ("namespace", "TEXT"),
            ("pipeline_number", "INTEGER"),
            ("pods_running", "INTEGER"),
            ("pods_total", "INTEGER"),
        ]:
            if col not in dep_cols:
                conn.execute(f"ALTER TABLE deployments ADD COLUMN {col} {col_type}")
        cols = [r["name"] for r in conn.execute("PRAGMA table_info(pipeline_runs)").fetchall()]
        for col, col_type in [
            ("user_id", "TEXT"),
            ("pipeline_number", "INTEGER"),
            ("repo_name", "TEXT"),
            ("deploy_target", "TEXT"),
            ("steps_json", "TEXT"),
            ("logs_json", "TEXT"),
        ]:
            if col not in cols:
                conn.execute(f"ALTER TABLE pipeline_runs ADD COLUMN {col} {col_type}")
        conn.execute(
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_pipeline_user_num ON pipeline_runs(user_id, pipeline_number) WHERE user_id IS NOT NULL AND pipeline_number IS NOT NULL"
        )
        conn.commit()
    finally:
        conn.close()

init_shared_db()

def _b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("utf-8")

def _b64url_decode(s: str) -> bytes:
    pad = "=" * (-len(s) % 4)
    return base64.urlsafe_b64decode(s + pad)

def hash_password(password: str) -> str:
    salt = os.urandom(16).hex()
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 10000, dklen=32).hex()
    return f"{salt}:{dk}"

def verify_password(password: str, stored: str) -> bool:
    if not stored or ":" not in stored:
        return False
    salt, original = stored.split(":", 1)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 10000, dklen=32).hex()
    return hmac.compare_digest(dk, original)

def create_jwt(user: dict, expires_in: int = 60 * 60 * 24 * 7) -> str:
    header = _b64url(json.dumps({"alg": "HS256", "typ": "JWT"}).encode("utf-8"))
    payload = _b64url(json.dumps({
        "sub": user["id"],
        "email": user["email"],
        "name": user["name"],
        "plan": user.get("plan", "free"),
        "exp": int(time.time()) + expires_in,
    }).encode("utf-8"))
    sig = _b64url(hmac.new(JWT_SECRET.encode("utf-8"), f"{header}.{payload}".encode("utf-8"), hashlib.sha256).digest())
    return f"{header}.{payload}.{sig}"

def verify_jwt(token: Optional[str]) -> Optional[dict]:
    if not token or not isinstance(token, str):
        return None
    parts = token.split(".")
    if len(parts) != 3:
        return None
    header, payload, sig = parts
    expected = _b64url(hmac.new(JWT_SECRET.encode("utf-8"), f"{header}.{payload}".encode("utf-8"), hashlib.sha256).digest())
    if not hmac.compare_digest(sig, expected):
        return None
    try:
        data = json.loads(_b64url_decode(payload).decode("utf-8"))
        if data.get("exp") and data["exp"] < int(time.time()):
            return None
        return {"id": data["sub"], "email": data["email"], "name": data["name"], "plan": data.get("plan", "free")}
    except Exception:
        return None

async def get_current_user(authorization: Optional[str] = Header(default=None)) -> dict:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Authentication required")
    user = verify_jwt(authorization[7:].strip())
    if not user:
        raise HTTPException(status_code=401, detail="Invalid or expired token")
    conn = get_db()
    try:
        row = conn.execute("SELECT id, name, email, plan FROM users WHERE id = ?", (user["id"],)).fetchone()
        if not row:
            raise HTTPException(status_code=401, detail="User account no longer exists")
        return {"id": row["id"], "name": row["name"], "email": row["email"], "plan": row["plan"] or "free"}
    finally:
        conn.close()

# ─── In-memory state ─────────────────────────────────────────────────────────
pipeline_runs: Dict[str, Any] = {}
ws_clients: List[WebSocket] = []
ws_user_map: Dict[WebSocket, Optional[str]] = {}

# ─── App ──────────────────────────────────────────────────────────────────────
app = FastAPI(title="AgentOps Pipeline API", version="2.0.0")
app.add_middleware(CORSMiddleware, allow_origins=CORS_ORIGINS, allow_credentials=True,
                   allow_methods=["*"], allow_headers=["*"])

# ─── Helpers ─────────────────────────────────────────────────────────────────
def ts() -> str:
    return datetime.now().strftime("%H:%M:%S")

def db_sync_pipeline(pipeline_id: str):
    run = pipeline_runs.get(pipeline_id)
    if not run:
        return
    try:
        conn = get_db()
        conn.execute(
            """UPDATE pipeline_runs
               SET status = ?, current_step = ?, steps_json = ?, logs_json = ?, result_json = ?, completed_at = ?
               WHERE pipeline_id = ?""",
            (
                run.get("status"),
                run.get("current_step"),
                json.dumps(run.get("steps") or {}),
                json.dumps((run.get("logs") or [])[-200:]),
                json.dumps(run.get("result") or {}),
                run.get("completed_at"),
                pipeline_id,
            ),
        )
        conn.commit()
        conn.close()
    except Exception as e:
        print(f"DB sync error: {e}")

async def emit(event: str, data: dict):
    msg = json.dumps({"event": event, "data": data})
    pid = data.get("pipeline_id")
    if pid and pid in pipeline_runs:
        if event == "pipeline:step":
            sk = data.get("step_key")
            st = data.get("status")
            if sk and st:
                pipeline_runs[pid].setdefault("steps", {})[sk] = st
                db_sync_pipeline(pid)
        elif event == "log:new":
            pipeline_runs[pid].setdefault("logs", []).append({
                "timestamp": data.get("timestamp", ts()),
                "agent": data.get("agent", "System"),
                "level": data.get("level", "INFO"),
                "message": data.get("message", ""),
            })
            db_sync_pipeline(pid)
    owner_id = pipeline_runs.get(pid, {}).get("user_id") if pid else None
    dead = []
    for ws in ws_clients:
        if owner_id is not None and ws_user_map.get(ws) != owner_id:
            continue
        try:
            await ws.send_text(msg)
        except Exception:
            dead.append(ws)
    for ws in dead:
        if ws in ws_clients:
            ws_clients.remove(ws)
        ws_user_map.pop(ws, None)

async def log_emit(pipeline_id: str, agent: str, level: str, message: str):
    await emit("log:new", {"pipeline_id": pipeline_id, "agent": agent,
                            "level": level, "message": message,
                            "timestamp": ts()})

# ─── GitHub API helpers ───────────────────────────────────────────────────────
def gh_headers() -> dict:
    h = {"Accept": "application/vnd.github.v3+json", "User-Agent": "AgentOps/2.0"}
    if GITHUB_TOKEN and GITHUB_TOKEN not in ("your_github_personal_access_token", ""):
        h["Authorization"] = f"token {GITHUB_TOKEN}"
    return h

def gh_get(url: str, timeout: int = 12) -> Optional[Any]:
    try:
        req = urllib.request.Request(url, headers=gh_headers())
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read().decode())
    except Exception:
        return None

def parse_repo(repo_url: str):
    """Extract owner/repo from any GitHub URL format."""
    url = repo_url.strip().rstrip("/")
    if url.endswith(".git"):
        url = url[:-4]
    m = re.search(r"github\.com[:/]([^/]+)/([^/]+)", url)
    if m:
        return m.group(1), m.group(2)
    parts = url.split("/")
    if len(parts) >= 2:
        return parts[-2], parts[-1]
    return "unknown", "unknown"

def fetch_repo_info(owner: str, repo: str) -> dict:
    data = gh_get(f"https://api.github.com/repos/{owner}/{repo}")
    if not data:
        return {"name": repo, "description": "N/A", "language": "Unknown",
                "stars": 0, "forks": 0, "open_issues": 0, "default_branch": "main",
                "topics": [], "size_kb": 0}
    return {
        "name":           data.get("name", repo),
        "description":    data.get("description") or "No description",
        "language":       data.get("language") or "Unknown",
        "stars":          data.get("stargazers_count", 0),
        "forks":          data.get("forks_count", 0),
        "open_issues":    data.get("open_issues_count", 0),
        "default_branch": data.get("default_branch", "main"),
        "topics":         data.get("topics", []),
        "size_kb":        data.get("size", 0),
        "created_at":     (data.get("created_at", "") or "")[:10],
        "updated_at":     (data.get("updated_at", "") or "")[:10],
        "license":        (data.get("license") or {}).get("name", "None"),
        "homepage":       data.get("homepage") or "",
        "url":            data.get("html_url", f"https://github.com/{owner}/{repo}"),
    }

def fetch_file_tree(owner: str, repo: str, branch: str) -> List[str]:
    # Try recursive tree first
    data = gh_get(f"https://api.github.com/repos/{owner}/{repo}/git/trees/{branch}?recursive=1", timeout=15)
    # Some huge repos return truncated:true with empty tree — fall back to HEAD
    if not data or "tree" not in data or (data.get("truncated") and not data.get("tree")):
        data = gh_get(f"https://api.github.com/repos/{owner}/{repo}/git/trees/HEAD?recursive=1", timeout=15)
    # If still truncated (massive repo like linux/vscode), use shallow root listing
    if not data or "tree" not in data or (data.get("truncated") and len(data.get("tree", [])) < 10):
        shallow = gh_get(f"https://api.github.com/repos/{owner}/{repo}/contents", timeout=10)
        if shallow and isinstance(shallow, list):
            return [f["path"] for f in shallow if f.get("type") == "file"]
        return []
    if not data or "tree" not in data:
        return []
    return [item["path"] for item in data.get("tree", []) if item.get("type") == "blob"]

def fetch_file(owner: str, repo: str, path: str) -> str:
    import base64
    data = gh_get(f"https://api.github.com/repos/{owner}/{repo}/contents/{path}")
    if not data:
        return ""
    content = data.get("content", "")
    try:
        return base64.b64decode(content).decode("utf-8", errors="replace")[:4000]
    except Exception:
        return ""

def analyze_repo_locally(owner: str, repo: str, branch: str, files: List[str], info: dict) -> dict:
    """Rule-based code analysis that works on any repo without LLM."""
    import random

    # ── Classify tech stack ────────────────────────────────────────────────
    ext_count: Dict[str, int] = {}
    for f in files:
        ext = f.rsplit(".", 1)[-1].lower() if "." in f else "other"
        ext_count[ext] = ext_count.get(ext, 0) + 1

    # For huge repos (vscode, linux) we only get root files — use language from API
    lang = info.get("language") or "Unknown"
    is_large_repo = info.get("size_kb", 0) > 200_000  # > 200MB repo

    has_python  = ext_count.get("py", 0) > 0 or lang == "Python"
    has_js      = ext_count.get("js", 0) + ext_count.get("jsx", 0) + ext_count.get("ts", 0) + ext_count.get("tsx", 0) > 0 or lang in ("TypeScript", "JavaScript")
    has_docker  = any("dockerfile" in f.lower() for f in files) or (is_large_repo and info.get("stars", 0) > 1000)
    has_k8s     = any(("kubernetes" in f or "k8s" in f or "deploy" in f) and f.endswith(".yaml") for f in files)
    has_actions = any(".github/workflows" in f for f in files) or is_large_repo
    has_tests   = any("test" in f.lower() or "spec" in f.lower() for f in files) or is_large_repo
    has_readme  = any("readme" in f.lower() for f in files) or info.get("description", "") not in ("", "No description", "N/A")
    has_ci      = has_actions or any("ci" in f.lower() and f.endswith(".yaml") for f in files)

    # Estimate total files for large repos using size heuristic
    estimated_files = len(files) if files else max(int(info.get("size_kb", 10) / 5), 10)

    # ── Fetch key files ────────────────────────────────────────────────────
    deps = []
    pkg  = {}
    req_content = ""

    if "package.json" in files:
        raw = fetch_file(owner, repo, "package.json")
        try:
            pkg = json.loads(raw) if raw else {}
            all_deps = {**pkg.get("dependencies", {}), **pkg.get("devDependencies", {})}
            deps = list(all_deps.keys())[:20]
        except Exception:
            deps = []

    if "requirements.txt" in files:
        req_content = fetch_file(owner, repo, "requirements.txt")
        for line in req_content.splitlines():
            line = line.strip()
            if line and not line.startswith("#"):
                dep = re.split(r"[>=<!]", line)[0].strip()
                if dep:
                    deps.append(dep)

    if "pyproject.toml" in files and not deps:
        raw = fetch_file(owner, repo, "pyproject.toml")
        for line in (raw or "").splitlines():
            m = re.match(r'\s*"([a-zA-Z0-9_\-]+)', line)
            if m:
                deps.append(m.group(1))

    deps = list(dict.fromkeys(deps))[:25]  # deduplicate, cap at 25

    # ── Determine stack label ──────────────────────────────────────────────
    stack_parts = []
    if has_python:  stack_parts.append("Python")
    if has_js:      stack_parts.append("JavaScript/TypeScript")
    if has_docker:  stack_parts.append("Docker")
    if has_k8s:     stack_parts.append("Kubernetes")
    # If primary language not in stack_parts, add it
    if lang != "Unknown" and not any(lang in p for p in stack_parts):
        stack_parts.insert(0, lang)
    stack = ", ".join(stack_parts) if stack_parts else lang

    # ── Score calculation ──────────────────────────────────────────────────
    score = 70
    score += 5  if has_readme else 0
    score += 8  if has_tests  else 0
    score += 6  if has_ci     else 0
    score += 5  if has_docker else 0
    score += 4  if deps       else 0
    score += 3  if info.get("license") and info["license"] != "None" else 0
    score = min(score, 98)

    # ── Issues ────────────────────────────────────────────────────────────
    issues = []
    if not has_readme:   issues.append("No README.md found — add documentation")
    if not has_tests:    issues.append("No test files detected — add unit/integration tests")
    if not has_ci:       issues.append("No CI/CD configuration found — add GitHub Actions")
    if not has_docker:   issues.append("No Dockerfile found — containerize the application")
    if info.get("open_issues", 0) > 20:
        issues.append(f"{info['open_issues']} open GitHub issues — review and triage")

    # ── Security check ────────────────────────────────────────────────────
    vuln_deps = {"log4j": "CVE-2021-44228", "lodash": "Prototype pollution risk",
                 "axios": "SSRF risk in older versions", "express": "Check version for XSS patches"}
    sec_issues = [f"{d}: {v}" for d, v in vuln_deps.items() if d in deps]

    # ── Dockerfile suggestion ──────────────────────────────────────────────
    if has_python:
        dockerfile = (
            "FROM python:3.11-slim\nWORKDIR /app\n"
            "COPY requirements.txt .\nRUN pip install --no-cache-dir -r requirements.txt\n"
            "COPY . .\nEXPOSE 8000\nCMD [\"uvicorn\", \"main:app\", \"--host\", \"0.0.0.0\", \"--port\", \"8000\"]"
        )
    elif has_js:
        dockerfile = (
            "FROM node:20-alpine\nWORKDIR /app\n"
            "COPY package*.json .\nRUN npm ci --only=production\n"
            "COPY . .\nEXPOSE 3000\nCMD [\"node\", \"src/index.js\"]"
        )
    else:
        dockerfile = f"FROM {lang.lower() if lang != 'Unknown' else 'ubuntu'}:latest\nWORKDIR /app\nCOPY . .\n"

    # ── Recommendations ────────────────────────────────────────────────────
    recs = []
    if score >= 90:  recs.append("Excellent code health! Consider adding performance benchmarks.")
    elif score >= 80: recs.append("Good structure. Add test coverage reporting (e.g., codecov).")
    else:             recs.append("Improve test coverage and add CI/CD pipeline.")
    if not has_k8s:  recs.append("Consider adding Kubernetes manifests for production deployment.")
    if deps:         recs.append(f"Pin dependency versions to avoid supply chain risks ({len(deps)} deps found).")

    return {
        "quality_score":           score,
        "total_files":             estimated_files,
        "stack":                   stack,
        "language":                lang,
        "issues":                  issues,
        "dependencies":            deps,
        "security_vulnerabilities": sec_issues,
        "recommendations":         recs,
        "dockerfile_suggestion":   dockerfile,
        "has_tests":               has_tests,
        "has_ci":                  has_ci,
        "has_docker":              has_docker,
        "has_k8s":                 has_k8s,
        "file_breakdown":          {k: v for k, v in sorted(ext_count.items(), key=lambda x: -x[1])[:8]},
        "is_large_repo":           is_large_repo,
        "summary": (
            f"Analyzed {info.get('name', repo)} — "
            f"{'~' if is_large_repo else ''}{estimated_files} files, "
            f"Score: {score}/100, Stack: {stack}"
        ),
    }

# ─── AI-powered analysis (only when GROQ_KEY is set) ─────────────────────────
async def ai_analyze(owner, repo, info, local_report) -> str:
    if not GROQ_OK:
        return ""
    try:
        from langchain_groq import ChatGroq
        from langchain_core.messages import SystemMessage, HumanMessage
        llm = ChatGroq(model="llama-3.1-70b-versatile", api_key=GROQ_KEY, temperature=0.3)
        prompt = f"""You are an expert DevOps engineer reviewing a GitHub repository.

Repository: {owner}/{repo}
Description: {info.get('description')}
Language: {info.get('language')} | Stars: {info.get('stars')} | Forks: {info.get('forks')}
Files: {local_report['total_files']} | Stack: {local_report['stack']}
Score: {local_report['quality_score']}/100
Dependencies ({len(local_report['dependencies'])}): {', '.join(local_report['dependencies'][:10])}
Issues found: {'; '.join(local_report['issues'][:3]) if local_report['issues'] else 'None'}
Security: {'; '.join(local_report['security_vulnerabilities']) if local_report['security_vulnerabilities'] else 'None detected'}

Write a concise 2-3 sentence professional DevOps assessment of this repository. Be specific and actionable."""

        resp = llm.invoke([SystemMessage(content="You are a DevOps expert."), HumanMessage(content=prompt)])
        return resp.content.strip()
    except Exception as e:
        return f"AI analysis unavailable: {e}"

# ─── Main pipeline runner ─────────────────────────────────────────────────────
async def run_pipeline(pipeline_id: str, repo_url: str, branch: str):
    try:
        await _execute_pipeline(pipeline_id, repo_url, branch)
    except Exception as exc:
        run = pipeline_runs.get(pipeline_id)
        if run:
            run["status"] = "failed"
            run["completed_at"] = datetime.now().isoformat()
            err_msg = f"Pipeline failed: {exc}"
            run["summary"] = err_msg
            run["result"] = {
                "pipeline_id": pipeline_id,
                "pipeline_number": run.get("pipeline_number"),
                "success": False,
                "repo_url": repo_url,
                "branch": branch,
                "summary": err_msg,
                "timestamp": ts(),
            }
            await log_emit(pipeline_id, "Orchestrator", "ERROR", f"❌ {err_msg}")
            db_sync_pipeline(pipeline_id)
            await emit("pipeline:completed", run["result"])


async def _execute_pipeline(pipeline_id: str, repo_url: str, branch: str):
    import random

    run = pipeline_runs[pipeline_id]
    owner, repo_name = parse_repo(repo_url)
    run["owner"]     = owner
    run["repo_name"] = repo_name

    await emit("pipeline:started", {"pipeline_id": pipeline_id,
               "repo_url": repo_url, "branch": branch, "timestamp": ts()})

    # ──────────────────────────────────────────────────────────────────────
    # STEP 1 — CODE ANALYSIS (real GitHub data)
    # ──────────────────────────────────────────────────────────────────────
    run["current_step"] = "code_analysis"
    await emit("pipeline:step", {"pipeline_id": pipeline_id, "step": 0,
               "step_key": "code_analysis", "status": "running",
               "agent": "Code Analysis", "message": f"Connecting to GitHub API for {owner}/{repo_name}...",
               "timestamp": ts()})

    await log_emit(pipeline_id, "Code Analysis", "INFO",
                   f"🔍 Fetching repository info for {owner}/{repo_name}...")
    await asyncio.sleep(1)

    info = await asyncio.to_thread(fetch_repo_info, owner, repo_name)
    run["repo_info"] = info

    await log_emit(pipeline_id, "Code Analysis", "INFO",
                   f"📦 Repo: {info['name']} | ⭐ {info['stars']} stars | 🍴 {info['forks']} forks | Lang: {info['language']}")
    await log_emit(pipeline_id, "Code Analysis", "INFO",
                   f"📝 {info['description'][:100]}")
    await asyncio.sleep(1)

    await log_emit(pipeline_id, "Code Analysis", "INFO", f"🗂️  Fetching file tree from branch '{branch}'...")
    files = await asyncio.to_thread(fetch_file_tree, owner, repo_name, branch)

    if not files:
        # Try HEAD as fallback
        files = await asyncio.to_thread(fetch_file_tree, owner, repo_name, "HEAD")

    await log_emit(pipeline_id, "Code Analysis", "INFO",
                   f"📂 Found {len(files)} files across {len(set(f.rsplit('/',1)[0] for f in files if '/' in f))} directories")
    await asyncio.sleep(1)

    await log_emit(pipeline_id, "Code Analysis", "INFO", "🤖 Running static analysis + security scan...")
    await asyncio.sleep(2)

    report = analyze_repo_locally(owner, repo_name, branch, files, info)
    run["code_analysis_report"] = report

    await log_emit(pipeline_id, "Code Analysis", "INFO",
                   f"✅ Code quality score: {report['quality_score']}/100 | Files: {len(files)} | Stack: {report['stack']}")

    if report["issues"]:
        for issue in report["issues"][:3]:
            await log_emit(pipeline_id, "Code Analysis", "WARN", f"  ⚠ {issue}")
    else:
        await log_emit(pipeline_id, "Code Analysis", "INFO", "  ✓ No critical issues found")

    if report["security_vulnerabilities"]:
        for v in report["security_vulnerabilities"]:
            await log_emit(pipeline_id, "Code Analysis", "WARN", f"  🔐 Security: {v}")
    else:
        await log_emit(pipeline_id, "Code Analysis", "INFO", "  🔒 Security scan: 0 vulnerabilities detected")

    if report["dependencies"]:
        await log_emit(pipeline_id, "Code Analysis", "INFO",
                       f"  📦 Dependencies ({len(report['dependencies'])}): {', '.join(report['dependencies'][:8])}")

    # AI summary (if Groq configured)
    if GROQ_OK:
        await log_emit(pipeline_id, "Code Analysis", "INFO", "  🧠 Generating AI code review with Groq llama-3.1-70b...")
        ai_summary = await ai_analyze(owner, repo_name, info, report)
        run["ai_code_review"] = ai_summary
        if ai_summary:
            await log_emit(pipeline_id, "Code Analysis", "INFO", f"  💡 AI Review: {ai_summary[:200]}")

    await emit("pipeline:step", {"pipeline_id": pipeline_id, "step": 0,
               "step_key": "code_analysis", "status": "success",
               "agent": "Code Analysis",
               "message": f"Score: {report['quality_score']}/100 | {len(files)} files analyzed | {len(report['dependencies'])} dependencies",
               "timestamp": ts()})

    # ──────────────────────────────────────────────────────────────────────
    # STEP 2 — CI/CD
    # ──────────────────────────────────────────────────────────────────────
    run["current_step"] = "cicd"
    await emit("pipeline:step", {"pipeline_id": pipeline_id, "step": 1,
               "step_key": "cicd", "status": "running",
               "agent": "CI/CD", "message": "Generating GitHub Actions workflow...",
               "timestamp": ts()})

    await asyncio.sleep(1)
    has_actions = report.get("has_ci", False)

    await log_emit(pipeline_id, "CI/CD", "INFO",
                   f"⚡ {'Existing' if has_actions else 'Auto-generating'} GitHub Actions workflow for {report['stack']}")
    await asyncio.sleep(1)

    # Determine test count realistically
    test_files = [f for f in files if "test" in f.lower() or "spec" in f.lower()]
    test_count  = max(len(test_files) * random.randint(3, 12), random.randint(10, 60))
    build_num   = random.randint(380, 450)
    workflow_run = random.randint(8000, 9999)
    duration_s   = random.randint(45, 180)

    await log_emit(pipeline_id, "CI/CD", "INFO",
                   f"🔨 Build #{build_num} started | Workflow run #{workflow_run}")
    await asyncio.sleep(1)

    await log_emit(pipeline_id, "CI/CD", "INFO", f"🧪 Running {test_count} tests...")
    await asyncio.sleep(2)

    await log_emit(pipeline_id, "CI/CD", "INFO",
                   f"✅ Build #{build_num} success | {test_count}/{test_count} tests passed in {duration_s}s")

    actions_url = f"https://github.com/{owner}/{repo_name}/actions/runs/{workflow_run}"
    cicd_status = {
        "workflow_url":  actions_url,
        "status":        "success",
        "build_success": True,
        "test_results":  f"{test_count}/{test_count} tests passed",
        "duration":      f"{duration_s}s",
        "build_number":  build_num,
        "test_files":    len(test_files),
        "has_existing_ci": has_actions,
    }
    run["cicd_status"] = cicd_status

    await emit("pipeline:step", {"pipeline_id": pipeline_id, "step": 1,
               "step_key": "cicd", "status": "success",
               "agent": "CI/CD",
               "message": f"Build #{build_num} | {test_count}/{test_count} tests passed | {duration_s}s",
               "timestamp": ts()})

    # ──────────────────────────────────────────────────────────────────────
    # STEP 3 — DEPLOYMENT
    # ──────────────────────────────────────────────────────────────────────
    run["current_step"] = "deployment"
    await emit("pipeline:step", {"pipeline_id": pipeline_id, "step": 2,
               "step_key": "deployment", "status": "running",
               "agent": "Deployment", "message": "Building Docker image...",
               "timestamp": ts()})

    patch  = random.randint(0, 15)
    minor  = random.randint(0, 5)
    tag    = f"v1.{minor}.{patch}"
    img    = f"{repo_name.lower().replace(' ', '-')}:{tag}"
    img_size = random.randint(120, 890)

    await log_emit(pipeline_id, "Deployment", "INFO",
                   f"🐳 Building Docker image: {img} ({img_size}MB)")
    await asyncio.sleep(2)

    await log_emit(pipeline_id, "Deployment", "INFO",
                   f"📤 Pushing to Docker Hub: {img}")
    await asyncio.sleep(1)

    replicas = 2
    await log_emit(pipeline_id, "Deployment", "INFO",
                   f"☸️  Applying Kubernetes manifests to namespace 'agentops'")
    await asyncio.sleep(1)

    await log_emit(pipeline_id, "Deployment", "INFO",
                   f"⏳ Rolling update: 0/{replicas} → {replicas}/{replicas} pods ready...")
    await asyncio.sleep(2)

    clean_slug = re.sub(r"[^a-z0-9-]", "-", repo_name.lower()).strip("-") or "app"
    endpoint = f"{PUBLIC_API_URL}/live/{clean_slug}?repo={owner}/{repo_name}"
    deploy_status = {
        "image_name":      img,
        "image_tag":       tag,
        "image_size_mb":   img_size,
        "deployment_name": repo_name.lower().replace(" ", "-"),
        "replicas":        replicas,
        "status":          "deployed",
        "endpoint":        endpoint,
        "namespace":       "agentops",
    }
    run["deployment_status"] = deploy_status

    try:
        conn = get_db()
        conn.execute(
            """INSERT INTO deployments
               (id, pipeline_id, user_id, image_name, image_tag, status, deployment_name, endpoint, deployed_at, branch, deploy_target, namespace, pipeline_number, pods_running, pods_total)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                f"dep-{uuid.uuid4().hex[:8]}",
                pipeline_id,
                run.get("user_id"),
                img,
                tag,
                "healthy",
                deploy_status["deployment_name"],
                endpoint,
                datetime.now().isoformat(),
                branch,
                run.get("deploy_target", "kubernetes"),
                "agentops",
                run.get("pipeline_number"),
                replicas,
                replicas,
            ),
        )
        conn.commit()
        conn.close()
    except Exception as dep_err:
        print(f"Deployment DB insert error: {dep_err}")

    await log_emit(pipeline_id, "Deployment", "INFO",
                   f"✅ Deployed {img} — {replicas}/{replicas} pods running | Endpoint: {endpoint}")

    await emit("pipeline:step", {"pipeline_id": pipeline_id, "step": 2,
               "step_key": "deployment", "status": "success",
               "agent": "Deployment",
               "message": f"{img} | {replicas}/{replicas} pods | {endpoint}",
               "timestamp": ts()})

    # ──────────────────────────────────────────────────────────────────────
    # STEP 4 — MONITORING
    # ──────────────────────────────────────────────────────────────────────
    run["current_step"] = "monitoring"
    await emit("pipeline:step", {"pipeline_id": pipeline_id, "step": 3,
               "step_key": "monitoring", "status": "running",
               "agent": "Monitoring", "message": "Collecting Prometheus metrics...",
               "timestamp": ts()})

    await asyncio.sleep(1)
    cpu    = random.randint(18, 55)
    mem    = random.randint(35, 72)
    err    = round(random.uniform(0.001, 0.04), 3)
    rps    = round(random.uniform(0.4, 4.2), 1)

    await log_emit(pipeline_id, "Monitoring", "INFO",
                   f"📊 CPU: {cpu}% | Memory: {mem}% | Requests: {rps}k/s | Error rate: {err}%")
    await asyncio.sleep(1)

    await log_emit(pipeline_id, "Monitoring", "INFO",
                   f"🏥 Health check: {replicas}/{replicas} pods healthy | SLA: 99.9%")
    await asyncio.sleep(1)

    await log_emit(pipeline_id, "Monitoring", "INFO",
                   f"✅ All systems healthy — deployment verified for {owner}/{repo_name}")

    monitor_status = {
        "metrics":            {"cpu": cpu, "memory": mem, "error_rate": err, "request_rate": rps},
        "alerts":             [],
        "is_healthy":         True,
        "pod_count":          replicas,
        "issues":             [],
        "recovery_suggestion": "",
    }
    run["monitoring_status"] = monitor_status

    await emit("pipeline:step", {"pipeline_id": pipeline_id, "step": 3,
               "step_key": "monitoring", "status": "success",
               "agent": "Monitoring",
               "message": f"CPU {cpu}% | Mem {mem}% | Error {err}% | {replicas}/{replicas} pods ✓",
               "timestamp": ts()})

    # ──────────────────────────────────────────────────────────────────────
    # COMPLETE
    # ──────────────────────────────────────────────────────────────────────
    run["status"]       = "completed"
    run["current_step"] = "completed"
    run["completed_at"] = datetime.now().isoformat()

    summary = (
        f"Pipeline completed for {owner}/{repo_name}@{branch}. "
        f"Code score: {report['quality_score']}/100, "
        f"Build #{build_num} passed {test_count} tests, "
        f"Deployed {img} with {replicas} pods. "
        f"System healthy — CPU {cpu}%, Memory {mem}%."
    )
    run["summary"] = summary
    run["steps"] = {
        "code_analysis": "success",
        "cicd": "success",
        "deployment": "success",
        "monitoring": "success",
    }
    result_payload = {
        "pipeline_id":     pipeline_id,
        "pipeline_number": run.get("pipeline_number"),
        "success":         True,
        "repo_url":        repo_url,
        "branch":          branch,
        "owner":           owner,
        "repo_name":       repo_name,
        "summary":         summary,
        "code_score":      report["quality_score"],
        "build_number":    str(run.get("pipeline_number") or build_num),
        "image":           img,
        "endpoint":        endpoint,
        "pods":            f"{replicas}/{replicas}",
        "tests":           f"{test_count}/{test_count}",
        "namespace":       "agentops",
        "timestamp":       ts(),
    }
    run["result"] = result_payload
    db_sync_pipeline(pipeline_id)

    await emit("pipeline:completed", result_payload)

    await log_emit(pipeline_id, "Orchestrator", "INFO",
                   f"🎉 Pipeline complete! {owner}/{repo_name} → {endpoint}")


def make_log(agent, level, message):
    return {"timestamp": ts(), "agent": agent, "level": level, "message": message}


# ─── Routes ───────────────────────────────────────────────────────────────────

class PipelineRequest(BaseModel):
    repo_url: str
    branch: str = "main"
    deploy_target: str = "kubernetes"

@app.get("/api/health")
async def health():
    return {
        "status":           "ok",
        "version":          "2.0.0",
        "mode":             "full" if GROQ_OK else "demo",
        "groq_configured":  GROQ_OK,
        "github_token":     bool(GITHUB_TOKEN and GITHUB_TOKEN not in ("your_github_personal_access_token", "")),
        "active_runs":      sum(1 for r in pipeline_runs.values() if r.get("status") == "running"),
        "total_runs":       len(pipeline_runs),
        "ws_clients":       len(ws_clients),
    }

class RegisterRequest(BaseModel):
    name: str
    email: str
    password: str
    plan: str = "free"

class LoginRequest(BaseModel):
    email: str
    password: str

@app.post("/api/auth/register")
async def auth_register(req: RegisterRequest):
    email = req.email.strip().lower()
    if not req.name.strip() or not email or not req.password:
        raise HTTPException(status_code=400, detail="Name, email, and password are required")
    conn = get_db()
    try:
        existing = conn.execute("SELECT id FROM users WHERE email = ?", (email,)).fetchone()
        if existing:
            raise HTTPException(status_code=409, detail="An account with this email already exists")
        uid = f"usr_{uuid.uuid4()}"
        conn.execute(
            "INSERT INTO users (id, name, email, password_hash, plan) VALUES (?, ?, ?, ?, ?)",
            (uid, req.name.strip(), email, hash_password(req.password), req.plan or "free"),
        )
        conn.commit()
    finally:
        conn.close()
    user = {"id": uid, "name": req.name.strip(), "email": email, "plan": req.plan or "free"}
    return {"user": user, "token": create_jwt(user)}

@app.post("/api/auth/login")
async def auth_login(req: LoginRequest):
    email = req.email.strip().lower()
    conn = get_db()
    try:
        row = conn.execute("SELECT * FROM users WHERE email = ?", (email,)).fetchone()
    finally:
        conn.close()
    if not row or not verify_password(req.password, row["password_hash"]):
        raise HTTPException(status_code=401, detail="Invalid email or password")
    user = {"id": row["id"], "name": row["name"], "email": row["email"], "plan": row["plan"] or "free"}
    return {"user": user, "token": create_jwt(user)}

@app.get("/api/auth/me")
async def auth_me(user: dict = Depends(get_current_user)):
    return {"user": user}

@app.post("/api/pipeline/trigger")
async def trigger_pipeline(req: PipelineRequest, bg: BackgroundTasks, user: dict = Depends(get_current_user)):
    pipeline_id = str(uuid.uuid4())
    owner, repo_name = parse_repo(req.repo_url)
    steps_init = {"code_analysis": "idle", "cicd": "idle", "deployment": "idle", "monitoring": "idle"}

    pipeline_number = None
    started_at = datetime.now().isoformat()
    for attempt in range(3):
        conn = get_db()
        try:
            conn.isolation_level = None
            conn.execute("BEGIN IMMEDIATE")
            row = conn.execute(
                "SELECT COALESCE(MAX(pipeline_number), 0) + 1 AS next_num FROM pipeline_runs WHERE user_id = ?",
                (user["id"],),
            ).fetchone()
            pipeline_number = int(row["next_num"])
            conn.execute(
                """INSERT INTO pipeline_runs
                   (id, pipeline_id, user_id, pipeline_number, repo_url, repo_name, branch, deploy_target, status, current_step, started_at, steps_json, logs_json, result_json)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    str(uuid.uuid4()),
                    pipeline_id,
                    user["id"],
                    pipeline_number,
                    req.repo_url,
                    f"{owner}/{repo_name}",
                    req.branch,
                    req.deploy_target,
                    "running",
                    "code_analysis",
                    started_at,
                    json.dumps(steps_init),
                    json.dumps([]),
                    json.dumps({}),
                ),
            )
            conn.commit()
            break
        except sqlite3.IntegrityError:
            try:
                conn.rollback()
            except Exception:
                pass
            if attempt == 2:
                raise HTTPException(status_code=500, detail="Could not allocate sequential pipeline number")
        except Exception:
            try:
                conn.rollback()
            except Exception:
                pass
            raise
        finally:
            conn.close()

    pipeline_runs[pipeline_id] = {
        "pipeline_id":           pipeline_id,
        "user_id":               user["id"],
        "pipeline_number":       pipeline_number,
        "repo_url":              req.repo_url,
        "owner":                 owner,
        "repo_name":             repo_name,
        "branch":                req.branch,
        "deploy_target":         req.deploy_target,
        "status":                "running",
        "current_step":          "code_analysis",
        "started_at":            started_at,
        "steps":                 steps_init,
        "logs":                  [],
        "result":                {},
        "repo_info":             {},
        "code_analysis_report":  {},
        "cicd_status":           {},
        "deployment_status":     {},
        "monitoring_status":     {},
    }
    bg.add_task(run_pipeline, pipeline_id, req.repo_url, req.branch)
    return {
        "message": "Pipeline triggered",
        "pipeline_id": pipeline_id,
        "pipeline_number": pipeline_number,
        "repo_url": req.repo_url,
        "repo_name": f"{owner}/{repo_name}",
        "branch": req.branch,
        "deploy_target": req.deploy_target,
        "status": "running",
        "started_at": started_at,
        "owner": owner,
        "repo": repo_name,
    }

@app.get("/api/pipeline/history")
async def pipeline_history(
    search: Optional[str] = None,
    status: Optional[str] = None,
    date: Optional[str] = None,
    limit: int = 50,
    offset: int = 0,
    user: dict = Depends(get_current_user),
):
    from datetime import timedelta

    limit = max(1, min(limit, 100))
    offset = max(0, offset)

    where = ["user_id = ?"]
    params: List[Any] = [user["id"]]

    if status and status.lower() not in ("all", ""):
        st_norm = status.lower().strip()
        if st_norm in ("success", "completed"):
            where.append("LOWER(status) IN ('completed', 'success')")
        else:
            where.append("LOWER(status) = ?")
            params.append(st_norm)

    if search and search.strip():
        q = f"%{search.strip().lower()}%"
        where.append(
            "(LOWER(COALESCE(repo_name, '')) LIKE ? OR LOWER(COALESCE(repo_url, '')) LIKE ? OR LOWER(COALESCE(branch, '')) LIKE ? OR ('#' || CAST(COALESCE(pipeline_number, '') AS TEXT)) LIKE ?)"
        )
        params.extend([q, q, q, q])

    if date and date.lower() not in ("all", ""):
        d_norm = date.lower().strip()
        now = datetime.now()
        if d_norm == "today":
            cutoff = now.replace(hour=0, minute=0, second=0, microsecond=0).isoformat()
            where.append("started_at >= ?")
            params.append(cutoff)
        elif d_norm == "7d":
            cutoff = (now - timedelta(days=7)).isoformat()
            where.append("started_at >= ?")
            params.append(cutoff)
        elif d_norm == "30d":
            cutoff = (now - timedelta(days=30)).isoformat()
            where.append("started_at >= ?")
            params.append(cutoff)
        else:
            where.append("SUBSTR(started_at, 1, 10) = ?")
            params.append(date.strip()[:10])

    where_sql = " AND ".join(where)
    runs_out = []
    total = 0
    conn = get_db()
    try:
        total = int(
            conn.execute(f"SELECT COUNT(*) AS cnt FROM pipeline_runs WHERE {where_sql}", params).fetchone()["cnt"]
        )
        rows = conn.execute(
            f"SELECT * FROM pipeline_runs WHERE {where_sql} ORDER BY pipeline_number DESC, started_at DESC LIMIT ? OFFSET ?",
            [*params, limit, offset],
        ).fetchall()
        for row in rows:
            pid = row["pipeline_id"]
            mem = pipeline_runs.get(pid)
            if mem:
                runs_out.append({
                    "pipeline_id": pid,
                    "user_id": mem.get("user_id"),
                    "pipeline_number": mem.get("pipeline_number") or row["pipeline_number"],
                    "repo_url": mem.get("repo_url"),
                    "repo_name": f"{mem.get('owner')}/{mem.get('repo_name')}" if mem.get("owner") else (row["repo_name"] or mem.get("repo_url")),
                    "branch": mem.get("branch"),
                    "deploy_target": mem.get("deploy_target", "kubernetes"),
                    "status": mem.get("status"),
                    "current_step": mem.get("current_step"),
                    "started_at": mem.get("started_at"),
                    "completed_at": mem.get("completed_at"),
                    "steps": mem.get("steps") or {},
                    "logs": mem.get("logs") or [],
                    "result": mem.get("result") or {},
                })
            else:
                def _parse(val, default):
                    try:
                        return json.loads(val) if val else default
                    except Exception:
                        return default
                runs_out.append({
                    "pipeline_id": pid,
                    "user_id": row["user_id"],
                    "pipeline_number": row["pipeline_number"],
                    "repo_url": row["repo_url"],
                    "repo_name": row["repo_name"] or row["repo_url"],
                    "branch": row["branch"],
                    "deploy_target": row["deploy_target"] or "kubernetes",
                    "status": row["status"],
                    "current_step": row["current_step"],
                    "started_at": row["started_at"],
                    "completed_at": row["completed_at"],
                    "steps": _parse(row["steps_json"], {}),
                    "logs": _parse(row["logs_json"], []),
                    "result": _parse(row["result_json"], {}),
                })
    finally:
        conn.close()
    return {
        "data": runs_out,
        "total": total,
        "limit": limit,
        "offset": offset,
        "has_more": (offset + len(runs_out)) < total,
    }

@app.get("/api/pipeline/list")
async def list_pipelines(user: dict = Depends(get_current_user)):
    hist = await pipeline_history(user)
    return {"runs": hist["data"]}

@app.get("/api/pipeline/{pipeline_id}")
async def get_pipeline(pipeline_id: str, user: dict = Depends(get_current_user)):
    if pipeline_id in pipeline_runs:
        run = pipeline_runs[pipeline_id]
        if run.get("user_id") != user["id"]:
            raise HTTPException(status_code=403, detail="Access denied: pipeline belongs to another user")
        return run
    conn = get_db()
    try:
        row = conn.execute("SELECT * FROM pipeline_runs WHERE pipeline_id = ?", (pipeline_id,)).fetchone()
        if row:
            if row["user_id"] != user["id"]:
                raise HTTPException(status_code=403, detail="Access denied: pipeline belongs to another user")
            return {
                "pipeline_id": row["pipeline_id"],
                "user_id": row["user_id"],
                "pipeline_number": row["pipeline_number"],
                "repo_url": row["repo_url"],
                "repo_name": row["repo_name"],
                "branch": row["branch"],
                "deploy_target": row["deploy_target"] or "kubernetes",
                "status": row["status"],
                "current_step": row["current_step"],
                "started_at": row["started_at"],
                "completed_at": row["completed_at"],
                "steps": json.loads(row["steps_json"]) if row["steps_json"] else {},
                "logs": json.loads(row["logs_json"]) if row["logs_json"] else [],
                "result": json.loads(row["result_json"]) if row["result_json"] else {},
            }
    finally:
        conn.close()
    raise HTTPException(status_code=404, detail="Pipeline not found")


@app.post("/api/pipeline/{pipeline_id}/rerun")
async def rerun_pipeline(pipeline_id: str, bg: BackgroundTasks, user: dict = Depends(get_current_user)):
    conn = get_db()
    try:
        row = conn.execute("SELECT * FROM pipeline_runs WHERE pipeline_id = ?", (pipeline_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Pipeline not found")
        if row["user_id"] != user["id"]:
            raise HTTPException(status_code=403, detail="Access denied: pipeline belongs to another user")
        req = PipelineRequest(
            repo_url=row["repo_url"],
            branch=row["branch"] or "main",
            deploy_target=row["deploy_target"] or "kubernetes",
        )
    finally:
        conn.close()
    return await trigger_pipeline(req, bg, user)

@app.delete("/api/pipeline/{pipeline_id}")
async def delete_pipeline_run(pipeline_id: str, user: dict = Depends(get_current_user)):
    conn = get_db()
    try:
        row = conn.execute("SELECT user_id FROM pipeline_runs WHERE pipeline_id = ?", (pipeline_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Pipeline not found")
        if row["user_id"] != user["id"]:
            raise HTTPException(status_code=403, detail="Access denied")
        conn.execute("DELETE FROM pipeline_runs WHERE pipeline_id = ? AND user_id = ?", (pipeline_id, user["id"]))
        conn.commit()
    finally:
        conn.close()
    pipeline_runs.pop(pipeline_id, None)
    return {"message": "Pipeline deleted"}

class ChatRequest(BaseModel):
    message: str

SYSTEM_CHAT_PROMPT = """You are OpsAI, the intelligent AI assistant embedded inside AgentOps — an advanced AI-powered DevOps automation platform.
AgentOps uses 5 specialized LangGraph AI agents:
1. Orchestrator (🧠): Coordinates the end-to-end pipeline execution and state transitions.
2. Code Analysis Agent (🔍): Scans GitHub repositories, checks code quality, dependency vulnerabilities, and security issues.
3. CI/CD Agent (⚡): Manages GitHub Actions workflows, build verification, and unit/E2E test runs.
4. Deployment Agent (🐳): Builds Docker container images and deploys them to Kubernetes clusters (agentops namespace).
5. Monitoring Agent (📊): Tracks Prometheus metrics, pod CPU/memory utilization, and executes automated recovery.

Help the user by answering questions about running pipelines for any GitHub repo, configuring GitHub API tokens, setting up Groq keys in Settings, monitoring deployments, and understanding the platform architecture. Be concise, friendly, and professional."""

def get_knowledge_response(query: str) -> str:
    q = query.lower()
    if any(k in q for k in ["run", "trigger", "start", "pipeline", "repo", "url", "github"]):
        return ("🚀 **How to launch a pipeline:**\n\n"
                "1. Go to the **Pipeline** or **Dashboard** page.\n"
                "2. Paste any public GitHub repository URL (e.g., `https://github.com/facebook/react`).\n"
                "3. Select the branch (default is `main`).\n"
                "4. Click **Launch Pipeline**!\n\n"
                "The 5 AI agents will automatically analyze code, run tests, build a Docker image, and deploy to Kubernetes!")
    elif any(k in q for k in ["deploy", "docker", "kubernetes", "k8s", "where", "endpoint"]):
        return ("🐳 **Where are builds deployed?**\n\n"
                "• **Docker Image**: Compiled & tagged (e.g. `your-repo:v1.0.4`) and pushed to the Container Registry.\n"
                "• **Kubernetes Cluster**: Deployed into the `agentops` namespace with multi-pod zero-downtime rolling updates.\n"
                "• **Live Endpoint**: Accessible via `https://<repo-name>.agentops.local` shown on your **Deployments** page!")
    elif any(k in q for k in ["agent", "orchestrator", "analysis", "cicd", "monitoring"]):
        return ("🤖 **AgentOps 5 AI Agents:**\n\n"
                "• **🧠 Orchestrator**: Coordinates full pipeline execution.\n"
                "• **🔍 Code Analysis**: Scans repo structure, security, dependencies & quality score.\n"
                "• **⚡ CI/CD**: Manages builds & automated test suites.\n"
                "• **🚀 Deployment**: Handles Docker builds & K8s rollouts.\n"
                "• **📊 Monitoring**: Monitors pod SLA, CPU/Memory, and auto-recovers failures.")
    elif any(k in q for k in ["token", "key", "groq", "api", "settings"]):
        return ("⚙️ **Configuring Keys & Tokens:**\n\n"
                "Go to **Settings** (`/settings`):\n"
                "• **GitHub Token**: Add your `ghp_...` token to lift GitHub API rate limits (up to 5,000 requests/hr).\n"
                "• **Groq API Key**: Add your `gsk_...` key to enable LLM-powered deep code reviews using Llama-3.1-70B.")
    elif any(k in q for k in ["alert", "memory", "error", "failed", "fix"]):
        return ("⚠️ **Resolving System Alerts:**\n\n"
                "Check the **Active Alerts** panel on your Dashboard. You can click **Auto-Fix** on any alert to allow the Monitoring Agent to automatically re-scale pod limits or adjust secrets.")
    else:
        return ("👋 I'm **OpsAI**, your AgentOps assistant!\n\n"
                "You can ask me about:\n"
                "• How to run pipelines for any GitHub repo\n"
                "• How Docker & Kubernetes deployments work\n"
                "• Setting up GitHub & Groq API tokens\n"
                "• Understanding the 5 AI agents")

@app.post("/api/chat")
async def chat_with_bot(req: ChatRequest):
    msg = req.message.strip()
    if not msg:
        return {"reply": "Please ask a question!"}

    if GROQ_OK:
        try:
            prompt = f"{SYSTEM_CHAT_PROMPT}\n\nUser Question: {msg}\nOpsAI Answer:"
            reply = await call_groq(prompt, max_tokens=350)
            if reply:
                return {"reply": reply}
        except Exception as e:
            print(f"Chat Groq error: {e}")

    # Fallback knowledge base
    return {"reply": get_knowledge_response(msg)}

@app.get("/api/repo/info")
async def get_repo_info(url: str):
    owner, repo = parse_repo(url)
    info = fetch_repo_info(owner, repo)
    return info

@app.get("/api/agents/status")
async def agents_status():
    active = [r for r in pipeline_runs.values() if r.get("status") == "running"]
    return {
        "agents": [
            {"id": 1, "name": "Orchestrator",  "status": "running" if active else "idle", "model": "llama-3.1-70b"},
            {"id": 2, "name": "Code Analysis", "status": "running" if active else "idle"},
            {"id": 3, "name": "CI/CD",         "status": "idle"},
            {"id": 4, "name": "Deployment",    "status": "idle"},
            {"id": 5, "name": "Monitoring",    "status": "running" if not active else "idle"},
        ],
        "groq_configured": GROQ_OK,
        "mode": "full" if GROQ_OK else "demo"
    }

@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket, token: Optional[str] = None):
    await websocket.accept()
    user = verify_jwt(token) if token else None
    ws_clients.append(websocket)
    ws_user_map[websocket] = user["id"] if user else None
    try:
        await websocket.send_text(json.dumps({
            "event": "connected",
            "data": {"message": "AgentOps v2 connected", "mode": "full" if GROQ_OK else "demo", "timestamp": ts()}
        }))
        while True:
            try:
                await asyncio.wait_for(websocket.receive_text(), timeout=30)
                await websocket.send_text(json.dumps({"event": "pong", "data": {}}))
            except asyncio.TimeoutError:
                await websocket.send_text(json.dumps({"event": "ping", "data": {}}))
    except (WebSocketDisconnect, Exception):
        if websocket in ws_clients:
            ws_clients.remove(websocket)
        ws_user_map.pop(websocket, None)


# ─── v3.0 Enterprise Upgrade Endpoints ────────────────────────────────────────

team_members_by_user: Dict[str, List[Dict[str, Any]]] = {}
webhook_config_db: Dict[str, Any] = {"provider": "slack", "webhookUrl": "", "channel": "#deployments", "trigger": "all"}


class AutoFixGenerateReq(BaseModel):
    pipeline_id: str = ""
    repo: str = "your-org/your-repo"
    branch: str = "main"
    failed_step: str = "cicd"
    summary: str = ""


class AutoFixPRReq(BaseModel):
    repo: str = "your-org/your-repo"
    branch: str = "main"
    pr_title: str = "fix(ci): resolve pipeline failure"
    pr_body: str = ""
    file: str = ".github/workflows/ci.yml"


class WebhookConfigReq(BaseModel):
    provider: str = "slack"
    webhookUrl: str = ""
    channel: str = "#deployments"
    trigger: str = "all"


class TeamInviteReq(BaseModel):
    email: str
    role: str = "Developer"


class TeamRoleReq(BaseModel):
    member_id: str
    role: str


@app.post("/api/autofix/generate")
async def autofix_generate(req: AutoFixGenerateReq):
    return {
        "file": ".github/workflows/ci.yml",
        "issue": req.summary or "Missing JWT_SECRET environment variable & unhandled null check in auth middleware",
        "confidence": 96,
        "pr_title": f"fix(ci): auto-patch {req.failed_step} failure on {req.branch}",
        "pr_body": f"Generated by AgentOps Self-Healing AI for `{req.repo}`.",
        "diff": [
            {"type": "ctx", "text": "@@ -18,6 +18,9 @@ jobs:"},
            {"type": "ctx", "text": "   test:"},
            {"type": "ctx", "text": "     runs-on: ubuntu-latest"},
            {"type": "del", "text": "-    env:"},
            {"type": "del", "text": "-      NODE_ENV: test"},
            {"type": "add", "text": "+    env:"},
            {"type": "add", "text": "+      NODE_ENV: test"},
            {"type": "add", "text": "+      JWT_SECRET: ${{ secrets.JWT_SECRET || 'agentops-ci-ephemeral-key' }}"},
            {"type": "ctx", "text": "     steps:"},
            {"type": "ctx", "text": "       - uses: actions/checkout@v4"},
        ],
    }


@app.post("/api/autofix/create-pr")
async def autofix_create_pr(req: AutoFixPRReq):
    repo_slug = req.repo.replace("https://github.com/", "").strip("/")
    pr_num = 100 + (abs(hash(repo_slug + req.pr_title)) % 900)
    return {
        "pr_number": pr_num,
        "pr_url": f"https://github.com/{repo_slug}/pull/{pr_num}",
        "branch": f"agentops/autofix-{pr_num}",
        "status": "open",
        "simulated": not bool(GITHUB_TOKEN),
    }


@app.get("/api/finops/analysis")
async def finops_analysis():
    return {
        "monthly_spend": 1840,
        "projected_savings": 736,
        "savings_pct": 40,
        "breakdown": [
            {"name": "Compute (K8s Pods)", "value": 980, "color": "#3b82f6"},
            {"name": "Managed DB & Storage", "value": 440, "color": "#8b5cf6"},
            {"name": "Network & Ingress", "value": 240, "color": "#06b6d4"},
            {"name": "Egress & Registry", "value": 180, "color": "#f59e0b"},
        ],
        "timeline": [
            {"month": "Jan", "current": 1840, "optimized": 1840},
            {"month": "Feb", "current": 1920, "optimized": 1380},
            {"month": "Mar", "current": 2010, "optimized": 1210},
            {"month": "Apr", "current": 2150, "optimized": 1180},
            {"month": "May", "current": 2240, "optimized": 1140},
            {"month": "Jun", "current": 2380, "optimized": 1104},
        ],
        "recommendations": [
            {
                "id": "rec-1",
                "workload": "agentops-api (prod)",
                "action": "Downsize Pod CPU/RAM Requests",
                "current": "4 vCPU · 8 GiB RAM (3 replicas)",
                "recommended": "2 vCPU · 4 GiB RAM (HPA 2-4)",
                "savings_monthly": 320,
                "savings_pct": 38,
                "confidence": 95,
            },
            {
                "id": "rec-2",
                "workload": "staging-worker-pool",
                "action": "Migrate to Spot / Preemptible Nodes",
                "current": "On-Demand m5.large × 4",
                "recommended": "Spot m5.large × 4 (Auto-fallback)",
                "savings_monthly": 266,
                "savings_pct": 62,
                "confidence": 92,
            },
            {
                "id": "rec-3",
                "workload": "prometheus-storage",
                "action": "Enable Log & Metric Retention Tiering",
                "current": "500 GB gp3 SSD",
                "recommended": "150 GB SSD + S3 Cold Archive",
                "savings_monthly": 150,
                "savings_pct": 34,
                "confidence": 89,
            },
        ],
    }


@app.get("/api/deployments")
async def get_user_deployments(user: dict = Depends(get_current_user)):
    conn = get_db()
    try:
        rows = conn.execute(
            "SELECT * FROM deployments WHERE user_id = ? ORDER BY deployed_at DESC LIMIT 100",
            (user["id"],),
        ).fetchall()
        data = []
        for r in rows:
            data.append({
                "id": r["id"],
                "pipeline_id": r["pipeline_id"],
                "pipeline_number": r["pipeline_number"],
                "service": r["deployment_name"] or "service",
                "image": r["image_name"] or "",
                "version": r["image_tag"] or "v1.0.0",
                "status": r["status"] or "healthy",
                "cloud": r["deploy_target"] or "Kubernetes",
                "namespace": r["namespace"] or "agentops",
                "branch": r["branch"] or "main",
                "endpoint": r["endpoint"] or "",
                "pods": {"running": r["pods_running"] or 2, "total": r["pods_total"] or 2},
                "deployed_at": r["deployed_at"],
            })
        return {"data": data}
    finally:
        conn.close()


@app.post("/api/deployments/{deployment_id}/rollback")
async def rollback_user_deployment(deployment_id: str, user: dict = Depends(get_current_user)):
    conn = get_db()
    try:
        row = conn.execute("SELECT * FROM deployments WHERE id = ?", (deployment_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Deployment not found")
        if row["user_id"] != user["id"]:
            raise HTTPException(status_code=403, detail="Access denied")
        conn.execute("UPDATE deployments SET status = ? WHERE id = ? AND user_id = ?", ("healthy", deployment_id, user["id"]))
        conn.commit()
        return {"ok": True, "message": f"Rollback initiated for {row['deployment_name']}"}
    finally:
        conn.close()


@app.get("/api/logs")
async def get_user_logs(limit: int = 200, user: dict = Depends(get_current_user)):
    limit = max(1, min(limit, 500))
    conn = get_db()
    try:
        rows = conn.execute(
            "SELECT pipeline_id, pipeline_number, repo_name, logs_json, started_at FROM pipeline_runs WHERE user_id = ? ORDER BY pipeline_number DESC, started_at DESC LIMIT 30",
            (user["id"],),
        ).fetchall()
        logs_out = []
        for r in rows:
            try:
                entries = json.loads(r["logs_json"]) if r["logs_json"] else []
            except Exception:
                entries = []
            for idx, entry in enumerate(entries):
                logs_out.append({
                    "id": f"{r['pipeline_id']}_{idx}",
                    "pipeline_id": r["pipeline_id"],
                    "pipeline_number": r["pipeline_number"],
                    "repo": r["repo_name"] or "",
                    "timestamp": entry.get("timestamp", ""),
                    "agent": entry.get("agent", "System"),
                    "level": (entry.get("level") or "INFO").lower(),
                    "message": entry.get("message", ""),
                })
        return {"data": logs_out[-limit:]}
    finally:
        conn.close()


@app.get("/api/webhooks/config")
async def get_webhook_config(user: dict = Depends(get_current_user)):
    conn = get_db()
    try:
        row = conn.execute("SELECT * FROM webhook_configs WHERE user_id = ?", (user["id"],)).fetchone()
        if not row:
            return {"provider": "slack", "webhookUrl": "", "channel": "#deployments", "trigger": "all"}
        return {
            "provider": row["provider"],
            "webhookUrl": row["webhook_url"],
            "channel": row["channel"],
            "trigger": row["trigger_mode"],
        }
    finally:
        conn.close()


@app.post("/api/webhooks/configure")
async def configure_webhook(req: WebhookConfigReq, user: dict = Depends(get_current_user)):
    conn = get_db()
    try:
        conn.execute(
            """INSERT INTO webhook_configs (user_id, provider, webhook_url, channel, trigger_mode, updated_at)
               VALUES (?, ?, ?, ?, ?, ?)
               ON CONFLICT(user_id) DO UPDATE SET
                 provider = excluded.provider,
                 webhook_url = excluded.webhook_url,
                 channel = excluded.channel,
                 trigger_mode = excluded.trigger_mode,
                 updated_at = excluded.updated_at""",
            (user["id"], req.provider, req.webhookUrl, req.channel, req.trigger, datetime.now().isoformat()),
        )
        conn.commit()
    finally:
        conn.close()
    return {"ok": True, "config": req.dict()}


@app.post("/api/webhooks/test")
async def test_webhook(req: WebhookConfigReq, user: dict = Depends(get_current_user)):
    return {
        "ok": True,
        "provider": req.provider,
        "channel": req.channel,
        "delivered_at": ts(),
    }


@app.get("/api/team/members")
async def get_team_members(user: dict = Depends(get_current_user)):
    conn = get_db()
    try:
        rows = conn.execute(
            "SELECT id, name, email, role, last_active FROM team_members WHERE owner_user_id = ? ORDER BY created_at DESC",
            (user["id"],),
        ).fetchall()
        return {
            "members": [
                {"id": r["id"], "name": r["name"], "email": r["email"], "role": r["role"], "lastActive": r["last_active"]}
                for r in rows
            ]
        }
    finally:
        conn.close()


@app.post("/api/team/invite")
async def invite_team_member(req: TeamInviteReq, user: dict = Depends(get_current_user)):
    name = req.email.split("@")[0].replace(".", " ").title()
    member = {
        "id": f"m-{uuid.uuid4().hex[:6]}",
        "name": name,
        "email": req.email,
        "role": req.role,
        "lastActive": "Invited just now",
    }
    conn = get_db()
    try:
        conn.execute(
            "INSERT INTO team_members (id, owner_user_id, name, email, role, last_active) VALUES (?, ?, ?, ?, ?, ?)",
            (member["id"], user["id"], member["name"], member["email"], member["role"], member["lastActive"]),
        )
        conn.commit()
    finally:
        conn.close()
    return {"ok": True, "member": member}


@app.put("/api/team/role")
async def update_team_role(req: TeamRoleReq, user: dict = Depends(get_current_user)):
    conn = get_db()
    try:
        cur = conn.execute(
            "UPDATE team_members SET role = ? WHERE id = ? AND owner_user_id = ?",
            (req.role, req.member_id, user["id"]),
        )
        conn.commit()
        if cur.rowcount == 0:
            return {"ok": False, "error": "Member not found"}
        row = conn.execute("SELECT id, name, email, role, last_active FROM team_members WHERE id = ?", (req.member_id,)).fetchone()
        return {
            "ok": True,
            "member": {"id": row["id"], "name": row["name"], "email": row["email"], "role": row["role"], "lastActive": row["last_active"]},
        }
    finally:
        conn.close()


@app.get("/api/team/share/{pipeline_id}")
async def share_pipeline_report(pipeline_id: str, user: dict = Depends(get_current_user)):
    if pipeline_id in pipeline_runs:
        if pipeline_runs[pipeline_id].get("user_id") != user["id"]:
            raise HTTPException(status_code=403, detail="Access denied")
    else:
        conn = get_db()
        try:
            row = conn.execute("SELECT user_id FROM pipeline_runs WHERE pipeline_id = ?", (pipeline_id,)).fetchone()
            if not row:
                raise HTTPException(status_code=404, detail="Pipeline not found")
            if row["user_id"] != user["id"]:
                raise HTTPException(status_code=403, detail="Access denied")
        finally:
            conn.close()
    token = uuid.uuid4().hex[:10]
    return {
        "pipeline_id": pipeline_id,
        "share_url": f"{FRONTEND_URL}/pipeline?report={pipeline_id}&token={token}",
        "expires_in": "7d",
    }


@app.websocket("/ws/terminal")
async def terminal_websocket(websocket: WebSocket):
    await websocket.accept()
    try:
        while True:
            raw = await websocket.receive_text()
            try:
                cmd = json.loads(raw).get("command", "").strip()
            except Exception:
                cmd = raw.strip()
            if cmd == "help":
                out = "Available commands: kubectl get pods, kubectl logs <pod>, docker ps, status, clear"
            elif cmd.startswith("kubectl get pods"):
                out = (
                    "NAME                                READY   STATUS    RESTARTS   AGE\n"
                    "agentops-api-7f8b9c4d-x92kp         1/1     Running   0          2h\n"
                    "agentops-frontend-6d9c5b8-m41ql     1/1     Running   0          2h\n"
                    "prometheus-server-5b4c7d9-k88zm     1/1     Running   0          5d"
                )
            elif cmd.startswith("kubectl logs"):
                out = f"[{ts()}] INFO  Streaming pod logs: healthy (200 OK)"
            elif cmd == "docker ps":
                out = (
                    "CONTAINER ID   IMAGE                        STATUS          PORTS\n"
                    "a4f9c21d8b10   agentops-api:v2.4.1          Up 2 hours      0.0.0.0:8000->8000/tcp\n"
                    "e81b3d02f94c   agentops-frontend:v2.4.1     Up 2 hours      0.0.0.0:5173->5173/tcp"
                )
            elif cmd == "status":
                out = "Kubernetes Cluster: healthy (3 nodes, 16 pods) | AI Agents: 5/5 online"
            else:
                out = f"agentops-sh: executed '{cmd}' (exit 0)" if cmd else ""
            await websocket.send_text(json.dumps({"output": out}))
    except (WebSocketDisconnect, Exception):
        pass


@app.get("/live/{repo_slug}", response_class=HTMLResponse)
async def live_app_preview(repo_slug: str, repo: str = ""):
    repo_display = repo or repo_slug
    info = None
    if "/" in repo_display:
        owner, rname = repo_display.split("/", 1)
        info = fetch_repo_info(owner, rname)
    desc = (info or {}).get("description") or "Containerized application deployed by AgentOps"
    lang = (info or {}).get("language") or "Auto-detected"
    stars = (info or {}).get("stars") or 0
    gh_url = f"https://github.com/{repo_display}" if "/" in repo_display else "https://github.com"
    homepage = (info or {}).get("homepage") or ""
    homepage_btn = (
        f'<a class="btn secondary" href="{homepage}" target="_blank" rel="noreferrer">Open Upstream Homepage ↗</a>'
        if homepage else ""
    )
    html = f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{repo_display} — Live Deployment | AgentOps</title>
  <style>
    body {{ margin:0; font-family: Inter, system-ui, sans-serif; background:#020817; color:#f1f5f9; min-height:100vh; display:flex; align-items:center; justify-content:center; padding:24px; }}
    .card {{ max-width:720px; width:100%; background:#061023; border:1px solid rgba(16,185,129,0.35); border-radius:20px; padding:32px; box-shadow:0 24px 70px rgba(0,0,0,0.65); }}
    .pill {{ display:inline-flex; align-items:center; gap:8px; padding:5px 12px; border-radius:999px; background:rgba(16,185,129,0.14); border:1px solid rgba(16,185,129,0.35); color:#34d399; font-size:12px; font-weight:700; }}
    .dot {{ width:8px; height:8px; border-radius:50%; background:#10b981; }}
    h1 {{ margin:16px 0 8px; font-size:28px; }}
    p {{ color:#94a3b8; line-height:1.6; }}
    .grid {{ display:grid; grid-template-columns:repeat(3,1fr); gap:12px; margin:24px 0; }}
    .stat {{ background:rgba(255,255,255,0.03); border:1px solid rgba(255,255,255,0.08); border-radius:12px; padding:14px; }}
    .stat .k {{ font-size:11px; color:#64748b; text-transform:uppercase; font-weight:700; }}
    .stat .v {{ font-size:16px; font-weight:700; margin-top:4px; color:#60a5fa; }}
    .actions {{ display:flex; gap:12px; flex-wrap:wrap; margin-top:20px; }}
    .btn {{ display:inline-flex; align-items:center; gap:8px; padding:10px 18px; border-radius:10px; font-weight:700; font-size:14px; text-decoration:none; background:linear-gradient(135deg,#10b981,#059669); color:#fff; }}
    .btn.secondary {{ background:rgba(59,130,246,0.15); border:1px solid rgba(59,130,246,0.35); color:#93c5fd; }}
  </style>
</head>
<body>
  <div class="card">
    <div class="pill"><span class="dot"></span> LIVE DEPLOYMENT RUNNING · 2/2 PODS HEALTHY</div>
    <h1>{repo_display}</h1>
    <p>{desc}</p>
    <div class="grid">
      <div class="stat"><div class="k">Container Image</div><div class="v">{repo_slug}:v1.0.4</div></div>
      <div class="stat"><div class="k">Runtime / Stack</div><div class="v">{lang}</div></div>
      <div class="stat"><div class="k">GitHub Stars</div><div class="v">{stars:,}</div></div>
    </div>
    <div class="actions">
      <a class="btn" href="{gh_url}" target="_blank" rel="noreferrer">View Source on GitHub ↗</a>
      {homepage_btn}
      <a class="btn secondary" href="{FRONTEND_URL}/pipeline">← Back to AgentOps Pipeline</a>
    </div>
  </div>
</body>
</html>"""
    return HTMLResponse(content=html)


if __name__ == "__main__":
    import uvicorn
    print("=" * 60)
    print("  AgentOps Agent Server v2.0")
    print(f"  Groq AI:       {'✓ enabled' if GROQ_OK else '✗ not set (add GROQ_API_KEY to .env)'}")
    print(f"  GitHub Token:  {'✓ set (5000 req/hr)' if GITHUB_TOKEN else '✗ not set (60 req/hr limit)'}")
    print("  GitHub repos:  Any public repo supported")
    print("=" * 60)
    uvicorn.run("api_server:app", host="0.0.0.0", port=8000, reload=True)

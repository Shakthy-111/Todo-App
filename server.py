import hashlib
import json
import mimetypes
import os
import re
import secrets
import sqlite3
import time
import uuid
from datetime import date, datetime, timezone
from http.cookies import SimpleCookie
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit


ROOT = Path(__file__).resolve().parent
DATA_DIR = Path(os.environ.get("TASKFLOW_DATA_DIR", Path.home() / ".taskflow"))
DATABASE = DATA_DIR / "taskflow.sqlite3"
PASSWORD_ITERATIONS = 310_000
SESSION_SECONDS = 60 * 60 * 24 * 14
MAX_BODY_BYTES = 64 * 1024
ALLOWED_STATIC_FILES = {
    "index.html",
    "todo.html",
    "todo.css",
    "todo.js",
    "api.js",
    "auth.js",
}
EMAIL_PATTERN = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")
PRIORITIES = {"Low", "Medium", "High"}


def connect_database():
    connection = sqlite3.connect(DATABASE, timeout=10)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    return connection


def initialize_database():
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    with connect_database() as connection:
        connection.executescript(
            """
            CREATE TABLE IF NOT EXISTS accounts (
                id TEXT PRIMARY KEY,
                email TEXT NOT NULL UNIQUE COLLATE NOCASE,
                password_salt BLOB NOT NULL,
                password_hash BLOB NOT NULL,
                created_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS sessions (
                token_hash TEXT PRIMARY KEY,
                account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
                expires_at INTEGER NOT NULL
            );

            CREATE INDEX IF NOT EXISTS sessions_expiry_idx
                ON sessions(expires_at);

            CREATE TABLE IF NOT EXISTS tasks (
                id TEXT PRIMARY KEY,
                account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
                title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 2000),
                completed INTEGER NOT NULL DEFAULT 0,
                important INTEGER NOT NULL DEFAULT 0,
                priority TEXT NOT NULL DEFAULT 'Medium'
                    CHECK(priority IN ('Low', 'Medium', 'High')),
                due_date TEXT NOT NULL DEFAULT '',
                deleted INTEGER NOT NULL DEFAULT 0,
                deleted_at TEXT NOT NULL DEFAULT '',
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            );

            CREATE INDEX IF NOT EXISTS tasks_account_idx
                ON tasks(account_id, created_at);
            """
        )


def password_hash(password, salt):
    return hashlib.pbkdf2_hmac(
        "sha256",
        password.encode("utf-8"),
        salt,
        PASSWORD_ITERATIONS,
    )


class TaskFlowHandler(SimpleHTTPRequestHandler):
    server_version = "TaskFlow/1.0"
    sys_version = ""

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def log_message(self, format_string, *args):
        print("%s - %s" % (self.log_date_time_string(), format_string % args))

    def send_json(self, status, payload, extra_headers=None):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "same-origin")
        if extra_headers:
            for name, value in extra_headers:
                self.send_header(name, value)
        self.end_headers()
        self.wfile.write(body)

    def send_api_error(self, status, message):
        self.send_json(status, {"error": message})

    def read_json(self):
        content_type = self.headers.get("Content-Type", "")
        if not content_type.lower().startswith("application/json"):
            raise ValueError("Send request data as JSON.")

        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError as error:
            raise ValueError("Invalid request length.") from error

        if length < 1 or length > MAX_BODY_BYTES:
            raise ValueError("Request body is empty or too large.")

        try:
            value = json.loads(self.rfile.read(length))
        except (json.JSONDecodeError, UnicodeDecodeError) as error:
            raise ValueError("Invalid JSON request.") from error

        if not isinstance(value, dict):
            raise ValueError("Request body must be a JSON object.")

        return value

    def origin_is_allowed(self):
        origin = self.headers.get("Origin")
        if not origin:
            return True
        return urlsplit(origin).netloc == self.headers.get("Host")

    def session_cookie(self, token=None, max_age=0):
        value = token or ""
        cookie = (
            "taskflow_session=" + value + "; Path=/; HttpOnly; SameSite=Lax; Max-Age=" + str(max_age)
        )
        if os.environ.get("TASKFLOW_COOKIE_SECURE") == "1":
            cookie += "; Secure"
        return "Set-Cookie", cookie

    def current_account(self, connection):
        cookie = SimpleCookie()
        cookie.load(self.headers.get("Cookie", ""))
        session_cookie = cookie.get("taskflow_session")
        if not session_cookie:
            return None

        token_hash = hashlib.sha256(session_cookie.value.encode("utf-8")).hexdigest()
        now = int(time.time())
        row = connection.execute(
            """
            SELECT accounts.id, accounts.email
            FROM sessions
            JOIN accounts ON accounts.id = sessions.account_id
            WHERE sessions.token_hash = ? AND sessions.expires_at > ?
            """,
            (token_hash, now),
        ).fetchone()

        if row is None:
            connection.execute("DELETE FROM sessions WHERE token_hash = ?", (token_hash,))
            return None

        return row

    def create_session(self, connection, account_id):
        token = secrets.token_urlsafe(32)
        token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()
        connection.execute(
            "INSERT INTO sessions(token_hash, account_id, expires_at) VALUES (?, ?, ?)",
            (token_hash, account_id, int(time.time()) + SESSION_SECONDS),
        )
        return token

    def do_GET(self):
        parsed = urlsplit(self.path)
        if parsed.path.startswith("/api/"):
            self.handle_api_get(parsed.path)
            return

        relative_path = unquote(parsed.path).lstrip("/") or "index.html"
        if relative_path not in ALLOWED_STATIC_FILES:
            self.send_error(404, "File not found")
            return

        self.path = "/" + relative_path
        super().do_GET()

    def handle_api_get(self, route):
        if route != "/api/session" and route != "/api/tasks":
            self.send_api_error(404, "API route not found.")
            return

        with connect_database() as connection:
            account = self.current_account(connection)

            if route == "/api/session":
                user = None if account is None else {
                    "id": account["id"],
                    "email": account["email"],
                }
                self.send_json(200, {"user": user})
                return

            if account is None:
                self.send_api_error(401, "Sign in to access your tasks.")
                return

            rows = connection.execute(
                """
                SELECT id, title, completed, important, priority, due_date,
                       deleted, deleted_at, created_at
                FROM tasks
                WHERE account_id = ?
                ORDER BY created_at, id
                """,
                (account["id"],),
            ).fetchall()

            tasks = [
                {
                    "id": row["id"],
                    "title": row["title"],
                    "completed": bool(row["completed"]),
                    "important": bool(row["important"]),
                    "priority": row["priority"],
                    "dueDate": row["due_date"],
                    "deleted": bool(row["deleted"]),
                    "deletedAt": row["deleted_at"],
                    "createdAt": row["created_at"],
                }
                for row in rows
            ]
            self.send_json(200, {"tasks": tasks})

    def do_POST(self):
        route = urlsplit(self.path).path
        if not self.origin_is_allowed():
            self.send_api_error(403, "Cross-origin requests are not allowed.")
            return

        try:
            payload = self.read_json()
        except ValueError as error:
            self.send_api_error(400, str(error))
            return

        if route == "/api/signup":
            self.handle_signup(payload)
        elif route == "/api/login":
            self.handle_login(payload)
        elif route == "/api/logout":
            self.handle_logout()
        elif route == "/api/tasks":
            self.handle_save_task(payload)
        else:
            self.send_api_error(404, "API route not found.")

    def handle_signup(self, payload):
        email = str(payload.get("email", "")).strip().lower()
        password = payload.get("password", "")

        if len(email) > 254 or not EMAIL_PATTERN.fullmatch(email):
            self.send_api_error(400, "Enter a valid email address.")
            return
        if not isinstance(password, str) or len(password) < 8 or len(password) > 1024:
            self.send_api_error(400, "Password must be at least 8 characters.")
            return

        salt = secrets.token_bytes(16)
        account_id = str(uuid.uuid4())
        try:
            with connect_database() as connection:
                connection.execute(
                    """
                    INSERT INTO accounts(id, email, password_salt, password_hash, created_at)
                    VALUES (?, ?, ?, ?, ?)
                    """,
                    (account_id, email, salt, password_hash(password, salt), int(time.time())),
                )
                token = self.create_session(connection, account_id)
        except sqlite3.IntegrityError:
            self.send_api_error(409, "An account with this email already exists.")
            return

        self.send_json(
            201,
            {"user": {"id": account_id, "email": email}},
            [self.session_cookie(token, SESSION_SECONDS)],
        )

    def handle_login(self, payload):
        email = str(payload.get("email", "")).strip().lower()
        password = payload.get("password", "")

        if not isinstance(password, str) or not email:
            self.send_api_error(400, "Email and password are required.")
            return

        with connect_database() as connection:
            account = connection.execute(
                "SELECT id, email, password_salt, password_hash FROM accounts WHERE email = ? COLLATE NOCASE",
                (email,),
            ).fetchone()

            if account is None or not secrets.compare_digest(
                password_hash(password, account["password_salt"]),
                account["password_hash"],
            ):
                self.send_api_error(401, "That email and password combination was not recognized.")
                return

            token = self.create_session(connection, account["id"])

        self.send_json(
            200,
            {"user": {"id": account["id"], "email": account["email"]}},
            [self.session_cookie(token, SESSION_SECONDS)],
        )

    def handle_logout(self):
        cookie = SimpleCookie()
        cookie.load(self.headers.get("Cookie", ""))
        session_cookie = cookie.get("taskflow_session")

        if session_cookie:
            token_hash = hashlib.sha256(session_cookie.value.encode("utf-8")).hexdigest()
            with connect_database() as connection:
                connection.execute("DELETE FROM sessions WHERE token_hash = ?", (token_hash,))

        self.send_json(200, {"ok": True}, [self.session_cookie()])

    def handle_save_task(self, payload):
        with connect_database() as connection:
            account = self.current_account(connection)
            if account is None:
                self.send_api_error(401, "Sign in to save tasks.")
                return

            task_id = str(payload.get("id") or uuid.uuid4())
            title = str(payload.get("title", "")).strip()
            priority = payload.get("priority", "Medium")
            due_date = str(payload.get("dueDate", ""))
            deleted_at = str(payload.get("deletedAt", ""))

            if len(task_id) > 64 or not title or len(title) > 2000:
                self.send_api_error(400, "Task title must contain 1 to 2000 characters.")
                return
            if priority not in PRIORITIES:
                self.send_api_error(400, "Choose a valid task priority.")
                return
            if due_date:
                try:
                    date.fromisoformat(due_date)
                except ValueError:
                    self.send_api_error(400, "Enter a valid due date.")
                    return

            now = int(time.time())
            cursor = connection.execute(
                """
                INSERT INTO tasks(
                    id, account_id, title, completed, important, priority,
                    due_date, deleted, deleted_at, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    title = excluded.title,
                    completed = excluded.completed,
                    important = excluded.important,
                    priority = excluded.priority,
                    due_date = excluded.due_date,
                    deleted = excluded.deleted,
                    deleted_at = excluded.deleted_at,
                    updated_at = excluded.updated_at
                WHERE tasks.account_id = excluded.account_id
                """,
                (
                    task_id,
                    account["id"],
                    title,
                    int(payload.get("completed") is True),
                    int(payload.get("important") is True),
                    priority,
                    due_date,
                    int(payload.get("deleted") is True),
                    deleted_at,
                    now,
                    now,
                ),
            )

            if cursor.rowcount == 0:
                self.send_api_error(404, "Task not found.")
                return

        self.send_json(200, {"ok": True, "id": task_id})

    def do_DELETE(self):
        route = unquote(urlsplit(self.path).path)
        if not self.origin_is_allowed():
            self.send_api_error(403, "Cross-origin requests are not allowed.")
            return

        if route == "/api/account":
            self.handle_delete_account()
            return

        prefix = "/api/tasks/"
        if not route.startswith(prefix) or not route[len(prefix):]:
            self.send_api_error(404, "API route not found.")
            return

        task_id = route[len(prefix):]
        with connect_database() as connection:
            account = self.current_account(connection)
            if account is None:
                self.send_api_error(401, "Sign in to delete tasks.")
                return

            cursor = connection.execute(
                "DELETE FROM tasks WHERE id = ? AND account_id = ?",
                (task_id, account["id"]),
            )
            if cursor.rowcount == 0:
                self.send_api_error(404, "Task not found.")
                return

        self.send_json(200, {"ok": True})

    def handle_delete_account(self):
        with connect_database() as connection:
            account = self.current_account(connection)
            if account is None:
                self.send_api_error(401, "Sign in to delete your account.")
                return

            connection.execute("DELETE FROM accounts WHERE id = ?", (account["id"],))

        self.send_json(200, {"ok": True}, [self.session_cookie()])

    def do_OPTIONS(self):
        self.send_api_error(405, "Cross-origin requests are not supported.")


def main():
    import argparse

    parser = argparse.ArgumentParser(description="Run the TaskFlow website and local backend.")
    parser.add_argument("--host", default="127.0.0.1", help="Interface to bind (default: localhost only).")
    parser.add_argument("--port", default=8000, type=int, help="Port to listen on.")
    arguments = parser.parse_args()

    initialize_database()
    server = ThreadingHTTPServer((arguments.host, arguments.port), TaskFlowHandler)
    print("TaskFlow is available at http://%s:%s/" % (arguments.host, arguments.port))
    print("SQLite database: %s" % DATABASE)

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping TaskFlow.")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
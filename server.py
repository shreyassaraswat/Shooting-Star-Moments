"""
Wishfall / Durality — Scalable Multi-User Backend (1,000+ Users)
Uses Python standard library ThreadingHTTPServer + SQLite (WAL mode + indexes).
No external dependencies required.
"""

import hashlib
import hmac
import json
import os
import secrets
import sqlite3
import time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.path.join(BASE_DIR, "wishfall.db")
PORT = 8090


def get_db():
    conn = sqlite3.connect(DB_PATH, timeout=30.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA synchronous=NORMAL;")
    conn.execute("PRAGMA foreign_keys=ON;")
    return conn


def init_db():
    conn = get_db()
    cur = conn.cursor()
    cur.executescript(
        """
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT UNIQUE NOT NULL COLLATE NOCASE,
            password_hash TEXT NOT NULL,
            dp_data TEXT DEFAULT '',
            bio TEXT DEFAULT '',
            tagline TEXT DEFAULT '',
            location TEXT DEFAULT '',
            interests TEXT DEFAULT '',
            created_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS moments (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            author TEXT NOT NULL COLLATE NOCASE,
            title TEXT NOT NULL,
            text TEXT NOT NULL,
            media_type TEXT DEFAULT '',
            media_data TEXT DEFAULT '',
            created_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS moment_opens (
            moment_id INTEGER NOT NULL,
            username TEXT NOT NULL COLLATE NOCASE,
            opened_at INTEGER NOT NULL,
            PRIMARY KEY (moment_id, username)
        );

        CREATE TABLE IF NOT EXISTS moment_reactions (
            moment_id INTEGER NOT NULL,
            username TEXT NOT NULL COLLATE NOCASE,
            created_at INTEGER NOT NULL,
            PRIMARY KEY (moment_id, username)
        );

        CREATE TABLE IF NOT EXISTS follows (
            follower TEXT NOT NULL COLLATE NOCASE,
            target TEXT NOT NULL COLLATE NOCASE,
            created_at INTEGER NOT NULL,
            PRIMARY KEY (follower, target)
        );

        CREATE TABLE IF NOT EXISTS chat_requests (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            from_user TEXT NOT NULL COLLATE NOCASE,
            to_user TEXT NOT NULL COLLATE NOCASE,
            status TEXT NOT NULL DEFAULT 'pending',
            created_at INTEGER NOT NULL,
            UNIQUE(from_user, to_user)
        );

        CREATE TABLE IF NOT EXISTS chat_messages (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            pair_key TEXT NOT NULL,
            from_user TEXT NOT NULL COLLATE NOCASE,
            text TEXT NOT NULL,
            created_at INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_moments_author ON moments(author);
        CREATE INDEX IF NOT EXISTS idx_moments_created ON moments(created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_follows_target ON follows(target);
        CREATE INDEX IF NOT EXISTS idx_follows_follower ON follows(follower);
        CREATE INDEX IF NOT EXISTS idx_chat_pair ON chat_messages(pair_key, created_at);
        """
    )
    # Safe migration for existing wishfall.db
    cols = [r[1] for r in cur.execute("PRAGMA table_info(moments)").fetchall()]
    if "media_type" not in cols:
        cur.execute("ALTER TABLE moments ADD COLUMN media_type TEXT DEFAULT ''")
    if "media_data" not in cols:
        cur.execute("ALTER TABLE moments ADD COLUMN media_data TEXT DEFAULT ''")
    conn.commit()
    conn.close()


def hash_password(password: str, salt: str = None) -> str:
    if salt is None:
        salt = secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 100000)
    return f"{salt}${dk.hex()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        salt, expected_hex = stored.split("$", 1)
        dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 100000)
        return hmac.compare_digest(dk.hex(), expected_hex)
    except Exception:
        return False


def make_pair_key(u1: str, u2: str) -> str:
    return "::".join(sorted([u1.lower(), u2.lower()]))


def format_user_row(row):
    return {
        "username": row["username"],
        "dp_data": row["dp_data"] or "",
        "bio": row["bio"] or "",
        "tagline": row["tagline"] or "",
        "location": row["location"] or "",
        "interests": row["interests"] or "",
        "created_at": row["created_at"],
    }


class DuralityHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=BASE_DIR, **kwargs)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate")
        super().end_headers()

    def send_json(self, payload, status=200):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def read_json_body(self):
        length = int(self.headers.get("Content-Length", 0))
        if length <= 0:
            return {}
        raw = self.rfile.read(length)
        return json.loads(raw.decode("utf-8"))

    def do_GET(self):
        parsed = urlparse(self.path)
        if not parsed.path.startswith("/api/"):
            return super().do_GET()

        qs = parse_qs(parsed.query)
        conn = get_db()
        try:
            if parsed.path == "/api/moments":
                hours = qs.get("hours", [None])[0]
                viewer = (qs.get("viewer", [""])[0] or "").strip()
                cur = conn.cursor()
                if hours:
                    cutoff = int(time.time() * 1000) - int(float(hours) * 3600 * 1000)
                    rows = cur.execute(
                        "SELECT id, author, title, text, media_type, media_data, created_at FROM moments WHERE created_at >= ? ORDER BY created_at ASC",
                        (cutoff,),
                    ).fetchall()
                else:
                    rows = cur.execute(
                        "SELECT id, author, title, text, media_type, media_data, created_at FROM moments ORDER BY created_at DESC LIMIT 200"
                    ).fetchall()

                moments = []
                for r in rows:
                    react_count = cur.execute(
                        "SELECT COUNT(*) FROM moment_reactions WHERE moment_id = ?", (r["id"],)
                    ).fetchone()[0]
                    reacted = False
                    if viewer:
                        reacted = bool(
                            cur.execute(
                                "SELECT 1 FROM moment_reactions WHERE moment_id = ? AND username = ?",
                                (r["id"], viewer),
                            ).fetchone()
                        )
                    moments.append(
                        {
                            "id": str(r["id"]),
                            "author": r["author"],
                            "title": r["title"],
                            "text": r["text"],
                            "mediaType": r["media_type"] or "",
                            "mediaData": r["media_data"] or "",
                            "createdAt": r["created_at"],
                            "reactions": react_count,
                            "reactedByViewer": reacted,
                        }
                    )
                return self.send_json({"success": True, "moments": moments})

            if parsed.path == "/api/moments/recommended":
                username = (qs.get("username", [""])[0] or "").strip()
                cur = conn.cursor()
                # Gather keywords from past stars opened/reacted by this user + user's profile interests
                stop_words = {
                    "the", "and", "for", "with", "that", "this", "from", "your", "have",
                    "into", "will", "just", "more", "some", "make", "about", "there", "every"
                }
                keywords = set()
                opened_ids = set()

                if username:
                    u_row = cur.execute("SELECT interests FROM users WHERE username = ?", (username,)).fetchone()
                    if u_row and u_row["interests"]:
                        for w in u_row["interests"].lower().replace(",", " ").split():
                            if len(w) >= 3 and w not in stop_words:
                                keywords.add(w)

                    past_rows = cur.execute(
                        """
                        SELECT m.id, m.title, m.text FROM moments m
                        WHERE m.id IN (SELECT moment_id FROM moment_opens WHERE username = ?)
                           OR m.id IN (SELECT moment_id FROM moment_reactions WHERE username = ?)
                        """,
                        (username, username),
                    ).fetchall()
                    for pr in past_rows:
                        opened_ids.add(pr["id"])
                        for w in f"{pr['title']} {pr['text']}".lower().replace(",", " ").replace(".", " ").split():
                            if len(w) >= 3 and w not in stop_words:
                                keywords.add(w)

                all_rows = cur.execute(
                    "SELECT id, author, title, text, media_type, media_data, created_at FROM moments ORDER BY created_at DESC LIMIT 200"
                ).fetchall()

                scored = []
                for r in all_rows:
                    if username and r["author"].lower() == username.lower():
                        continue
                    blob = f"{r['title']} {r['text']}".lower()
                    score = sum(2 for kw in keywords if kw in blob)
                    if r["id"] not in opened_ids:
                        score += 1  # Prefer unseen moments
                    react_count = cur.execute(
                        "SELECT COUNT(*) FROM moment_reactions WHERE moment_id = ?", (r["id"],)
                    ).fetchone()[0]
                    scored.append((score, react_count, r))

                scored.sort(key=lambda x: (x[0], x[1], x[2]["created_at"]), reverse=True)
                recs = [
                    {
                        "id": str(r["id"]),
                        "author": r["author"],
                        "title": r["title"],
                        "text": r["text"],
                        "mediaType": r["media_type"] or "",
                        "mediaData": r["media_data"] or "",
                        "createdAt": r["created_at"],
                        "reactions": rc,
                        "matchScore": sc,
                    }
                    for sc, rc, r in scored[:12]
                ]
                return self.send_json({"success": True, "moments": recs})

            if parsed.path == "/api/user/activity":
                username = (qs.get("username", [""])[0] or "").strip()
                if not username:
                    return self.send_json({"success": False, "error": "Username required"}, 400)
                cur = conn.cursor()
                opened_rows = cur.execute(
                    """
                    SELECT DISTINCT m.id, m.author, m.title, m.text, m.created_at,
                           EXISTS(SELECT 1 FROM moment_reactions mr WHERE mr.moment_id = m.id AND mr.username = ?) AS reacted
                    FROM moments m
                    WHERE m.id IN (SELECT moment_id FROM moment_opens WHERE username = ?)
                       OR m.id IN (SELECT moment_id FROM moment_reactions WHERE username = ?)
                    ORDER BY m.created_at DESC
                    """,
                    (username, username, username),
                ).fetchall()

                made_rows = cur.execute(
                    "SELECT id, author, title, text, created_at FROM moments WHERE author = ? ORDER BY created_at DESC",
                    (username,),
                ).fetchall()

                followers_count = cur.execute(
                    "SELECT COUNT(*) FROM follows WHERE target = ?", (username,)
                ).fetchone()[0]
                following_count = cur.execute(
                    "SELECT COUNT(*) FROM follows WHERE follower = ?", (username,)
                ).fetchone()[0]

                return self.send_json(
                    {
                        "success": True,
                        "activity": [
                            {
                                "id": str(r["id"]),
                                "author": r["author"],
                                "title": r["title"],
                                "reacted": bool(r["reacted"]),
                            }
                            for r in opened_rows
                        ],
                        "made": [
                            {
                                "id": str(r["id"]),
                                "author": r["author"],
                                "title": r["title"],
                            }
                            for r in made_rows
                        ],
                        "followersCount": followers_count,
                        "followingCount": following_count,
                    }
                )

            if parsed.path == "/api/users/search":
                q = (qs.get("q", [""])[0] or "").strip()
                viewer = (qs.get("viewer", [""])[0] or "").strip()
                cur = conn.cursor()
                if q:
                    rows = cur.execute(
                        "SELECT * FROM users WHERE username LIKE ? ORDER BY username ASC LIMIT 50",
                        (f"%{q}%",),
                    ).fetchall()
                else:
                    rows = cur.execute(
                        "SELECT * FROM users ORDER BY created_at DESC LIMIT 50"
                    ).fetchall()

                results = []
                for u in rows:
                    uname = u["username"]
                    f_count = cur.execute("SELECT COUNT(*) FROM follows WHERE target = ?", (uname,)).fetchone()[0]
                    fing_count = cur.execute("SELECT COUNT(*) FROM follows WHERE follower = ?", (uname,)).fetchone()[0]
                    m_rows = cur.execute(
                        "SELECT id, title FROM moments WHERE author = ? ORDER BY created_at DESC LIMIT 3",
                        (uname,),
                    ).fetchall()
                    m_total = cur.execute("SELECT COUNT(*) FROM moments WHERE author = ?", (uname,)).fetchone()[0]
                    is_following = False
                    chat_status = "none"
                    if viewer and viewer.lower() != uname.lower():
                        is_following = bool(
                            cur.execute(
                                "SELECT 1 FROM follows WHERE follower = ? AND target = ?", (viewer, uname)
                            ).fetchone()
                        )
                        req = cur.execute(
                            """
                            SELECT status FROM chat_requests
                            WHERE (from_user = ? AND to_user = ?) OR (from_user = ? AND to_user = ?)
                            """,
                            (viewer, uname, uname, viewer),
                        ).fetchone()
                        if req:
                            chat_status = req["status"]

                    results.append(
                        {
                            **format_user_row(u),
                            "followersCount": f_count,
                            "followingCount": fing_count,
                            "momentsCount": m_total,
                            "recentMoments": [{"id": str(m["id"]), "title": m["title"]} for m in m_rows],
                            "isFollowing": is_following,
                            "chatStatus": chat_status,
                        }
                    )
                return self.send_json({"success": True, "users": results})

            if parsed.path == "/api/users/profile":
                target = (qs.get("username", [""])[0] or "").strip()
                viewer = (qs.get("viewer", [""])[0] or "").strip()
                cur = conn.cursor()
                u = cur.execute("SELECT * FROM users WHERE username = ?", (target,)).fetchone()
                if not u:
                    return self.send_json({"success": False, "error": "User not found"}, 404)

                uname = u["username"]
                followers = [
                    r["follower"]
                    for r in cur.execute("SELECT follower FROM follows WHERE target = ? ORDER BY follower ASC", (uname,)).fetchall()
                ]
                following = [
                    r["target"]
                    for r in cur.execute("SELECT target FROM follows WHERE follower = ? ORDER BY target ASC", (uname,)).fetchall()
                ]
                moments_rows = cur.execute(
                    "SELECT id, title, text, created_at FROM moments WHERE author = ? ORDER BY created_at DESC",
                    (uname,),
                ).fetchall()
                moments = []
                for m in moments_rows:
                    rc = cur.execute("SELECT COUNT(*) FROM moment_reactions WHERE moment_id = ?", (m["id"],)).fetchone()[0]
                    moments.append({"id": str(m["id"]), "title": m["title"], "reactions": rc})

                is_following = False
                chat_status = "none"
                if viewer and viewer.lower() != uname.lower():
                    is_following = bool(
                        cur.execute("SELECT 1 FROM follows WHERE follower = ? AND target = ?", (viewer, uname)).fetchone()
                    )
                    req = cur.execute(
                        "SELECT status FROM chat_requests WHERE (from_user = ? AND to_user = ?) OR (from_user = ? AND to_user = ?)",
                        (viewer, uname, uname, viewer),
                    ).fetchone()
                    if req:
                        chat_status = req["status"]

                return self.send_json(
                    {
                        "success": True,
                        "profile": {
                            **format_user_row(u),
                            "followers": followers,
                            "following": following,
                            "moments": moments,
                            "isFollowing": is_following,
                            "chatStatus": chat_status,
                        },
                    }
                )

            if parsed.path == "/api/chats":
                username = (qs.get("username", [""])[0] or "").strip()
                cur = conn.cursor()
                incoming = cur.execute(
                    "SELECT id, from_user FROM chat_requests WHERE to_user = ? AND status = 'pending' ORDER BY created_at DESC",
                    (username,),
                ).fetchall()
                outgoing = cur.execute(
                    "SELECT id, to_user FROM chat_requests WHERE from_user = ? AND status = 'pending' ORDER BY created_at DESC",
                    (username,),
                ).fetchall()
                accepted = cur.execute(
                    "SELECT from_user, to_user FROM chat_requests WHERE (from_user = ? OR to_user = ?) AND status = 'accepted'",
                    (username, username),
                ).fetchall()
                partners = []
                seen = set()
                for r in accepted:
                    p = r["to_user"] if r["from_user"].lower() == username.lower() else r["from_user"]
                    if p.lower() not in seen:
                        seen.add(p.lower())
                        partners.append(p)
                return self.send_json(
                    {
                        "success": True,
                        "incoming": [{"id": r["id"], "from": r["from_user"]} for r in incoming],
                        "outgoing": [{"id": r["id"], "to": r["to_user"]} for r in outgoing],
                        "partners": partners,
                    }
                )

            if parsed.path == "/api/chats/messages":
                u1 = (qs.get("user1", [""])[0] or "").strip()
                u2 = (qs.get("user2", [""])[0] or "").strip()
                pair = make_pair_key(u1, u2)
                rows = conn.execute(
                    "SELECT from_user, text, created_at FROM chat_messages WHERE pair_key = ? ORDER BY created_at ASC LIMIT 200",
                    (pair,),
                ).fetchall()
                return self.send_json(
                    {
                        "success": True,
                        "messages": [{"from": r["from_user"], "text": r["text"], "at": r["created_at"]} for r in rows],
                    }
                )

            return self.send_json({"success": False, "error": "Unknown endpoint"}, 404)
        finally:
            conn.close()

    def do_POST(self):
        parsed = urlparse(self.path)
        if not parsed.path.startswith("/api/"):
            return self.send_json({"success": False, "error": "Not found"}, 404)

        try:
            body = self.read_json_body()
        except Exception:
            return self.send_json({"success": False, "error": "Invalid JSON"}, 400)

        conn = get_db()
        try:
            cur = conn.cursor()

            if parsed.path == "/api/login":
                username = (body.get("username") or "").strip()
                password = body.get("password") or ""
                if not username or not password:
                    return self.send_json({"success": False, "error": "Username and password required"}, 400)
                if len(username) < 2 or len(username) > 24:
                    return self.send_json({"success": False, "error": "Username must be 2-24 characters"}, 400)

                existing = cur.execute("SELECT * FROM users WHERE username = ?", (username,)).fetchone()
                if existing:
                    if not verify_password(password, existing["password_hash"]):
                        return self.send_json({"success": False, "error": "Incorrect password for this username"}, 401)
                    return self.send_json({"success": True, "isNew": False, "user": format_user_row(existing)})

                now_ms = int(time.time() * 1000)
                pw_hash = hash_password(password)
                cur.execute(
                    "INSERT INTO users (username, password_hash, created_at) VALUES (?, ?, ?)",
                    (username, pw_hash, now_ms),
                )
                conn.commit()
                created = cur.execute("SELECT * FROM users WHERE username = ?", (username,)).fetchone()
                return self.send_json({"success": True, "isNew": True, "user": format_user_row(created)})

            if parsed.path == "/api/profile/update":
                username = (body.get("username") or "").strip()
                if not username:
                    return self.send_json({"success": False, "error": "Username required"}, 400)
                dp_data = body.get("dp_data")
                bio = (body.get("bio") or "")[:300]
                tagline = (body.get("tagline") or "")[:80]
                location = (body.get("location") or "")[:80]
                interests = (body.get("interests") or "")[:120]

                if dp_data is not None:
                    cur.execute(
                        "UPDATE users SET dp_data = ?, bio = ?, tagline = ?, location = ?, interests = ? WHERE username = ?",
                        (dp_data, bio, tagline, location, interests, username),
                    )
                else:
                    cur.execute(
                        "UPDATE users SET bio = ?, tagline = ?, location = ?, interests = ? WHERE username = ?",
                        (bio, tagline, location, interests, username),
                    )
                conn.commit()
                updated = cur.execute("SELECT * FROM users WHERE username = ?", (username,)).fetchone()
                return self.send_json({"success": True, "user": format_user_row(updated)})

            if parsed.path == "/api/moments":
                author = (body.get("author") or "").strip()
                title = (body.get("title") or "").strip()[:48]
                text = (body.get("text") or "").strip()[:280]
                media_type = (body.get("media_type") or "").strip()
                media_data = body.get("media_data") or ""
                if media_type not in ("", "image", "video"):
                    return self.send_json({"success": False, "error": "Invalid media type"}, 400)
                if not author or not title or not text:
                    return self.send_json({"success": False, "error": "Author, title, and message required"}, 400)
                now_ms = int(time.time() * 1000)
                cur.execute(
                    "INSERT INTO moments (author, title, text, media_type, media_data, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                    (author, title, text, media_type, media_data, now_ms),
                )
                conn.commit()
                mid = cur.lastrowid
                return self.send_json(
                    {
                        "success": True,
                        "moment": {
                            "id": str(mid),
                            "author": author,
                            "title": title,
                            "text": text,
                            "mediaType": media_type,
                            "mediaData": media_data,
                            "createdAt": now_ms,
                            "reactions": 0,
                            "reactedByViewer": False,
                        },
                    }
                )

            if parsed.path == "/api/moments/open":
                moment_id = int(body.get("moment_id"))
                username = (body.get("username") or "").strip()
                if username:
                    cur.execute(
                        "INSERT OR IGNORE INTO moment_opens (moment_id, username, opened_at) VALUES (?, ?, ?)",
                        (moment_id, username, int(time.time() * 1000)),
                    )
                    conn.commit()
                return self.send_json({"success": True})

            if parsed.path == "/api/moments/react":
                moment_id = int(body.get("moment_id"))
                username = (body.get("username") or "").strip()
                if not username:
                    return self.send_json({"success": False, "error": "Login required"}, 400)
                exists = cur.execute(
                    "SELECT 1 FROM moment_reactions WHERE moment_id = ? AND username = ?",
                    (moment_id, username),
                ).fetchone()
                if exists:
                    cur.execute(
                        "DELETE FROM moment_reactions WHERE moment_id = ? AND username = ?",
                        (moment_id, username),
                    )
                    reacted = False
                else:
                    cur.execute(
                        "INSERT INTO moment_reactions (moment_id, username, created_at) VALUES (?, ?, ?)",
                        (moment_id, username, int(time.time() * 1000)),
                    )
                    reacted = True
                conn.commit()
                count = cur.execute(
                    "SELECT COUNT(*) FROM moment_reactions WHERE moment_id = ?", (moment_id,)
                ).fetchone()[0]
                return self.send_json({"success": True, "reacted": reacted, "reactions": count})

            if parsed.path == "/api/follow/toggle":
                follower = (body.get("follower") or "").strip()
                target = (body.get("target") or "").strip()
                if not follower or not target or follower.lower() == target.lower():
                    return self.send_json({"success": False, "error": "Invalid follow request"}, 400)
                exists = cur.execute(
                    "SELECT 1 FROM follows WHERE follower = ? AND target = ?", (follower, target)
                ).fetchone()
                if exists:
                    cur.execute("DELETE FROM follows WHERE follower = ? AND target = ?", (follower, target))
                    following = False
                else:
                    cur.execute(
                        "INSERT INTO follows (follower, target, created_at) VALUES (?, ?, ?)",
                        (follower, target, int(time.time() * 1000)),
                    )
                    following = True
                conn.commit()
                return self.send_json({"success": True, "following": following})

            if parsed.path == "/api/chat/request":
                from_user = (body.get("from_user") or "").strip()
                to_user = (body.get("to_user") or "").strip()
                if not from_user or not to_user or from_user.lower() == to_user.lower():
                    return self.send_json({"success": False, "error": "Invalid chat request"}, 400)
                existing = cur.execute(
                    "SELECT status FROM chat_requests WHERE (from_user = ? AND to_user = ?) OR (from_user = ? AND to_user = ?)",
                    (from_user, to_user, to_user, from_user),
                ).fetchone()
                if existing:
                    return self.send_json({"success": True, "status": existing["status"]})
                cur.execute(
                    "INSERT INTO chat_requests (from_user, to_user, status, created_at) VALUES (?, ?, 'pending', ?)",
                    (from_user, to_user, int(time.time() * 1000)),
                )
                conn.commit()
                return self.send_json({"success": True, "status": "pending"})

            if parsed.path == "/api/chat/respond":
                req_id = int(body.get("request_id"))
                action = body.get("action")  # 'accepted' or 'declined'
                if action not in ("accepted", "declined"):
                    return self.send_json({"success": False, "error": "Invalid action"}, 400)
                cur.execute("UPDATE chat_requests SET status = ? WHERE id = ?", (action, req_id))
                conn.commit()
                return self.send_json({"success": True, "status": action})

            if parsed.path == "/api/chats/send":
                from_user = (body.get("from_user") or "").strip()
                to_user = (body.get("to_user") or "").strip()
                text = (body.get("text") or "").strip()[:500]
                if not from_user or not to_user or not text:
                    return self.send_json({"success": False, "error": "Message text required"}, 400)
                accepted = cur.execute(
                    "SELECT 1 FROM chat_requests WHERE ((from_user = ? AND to_user = ?) OR (from_user = ? AND to_user = ?)) AND status = 'accepted'",
                    (from_user, to_user, to_user, from_user),
                ).fetchone()
                if not accepted:
                    return self.send_json({"success": False, "error": "Chat request not accepted yet"}, 403)
                now_ms = int(time.time() * 1000)
                cur.execute(
                    "INSERT INTO chat_messages (pair_key, from_user, text, created_at) VALUES (?, ?, ?, ?)",
                    (make_pair_key(from_user, to_user), from_user, text, now_ms),
                )
                conn.commit()
                return self.send_json({"success": True, "at": now_ms})

            return self.send_json({"success": False, "error": "Unknown endpoint"}, 404)
        finally:
            conn.close()


if __name__ == "__main__":
    init_db()
    server = ThreadingHTTPServer(("0.0.0.0", PORT), DuralityHandler)
    print(f"Wishfall / Durality server running at http://localhost:{PORT} (DB: {DB_PATH})")
    server.serve_forever()

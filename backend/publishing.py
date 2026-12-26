import hmac
import json
import csv
from io import BytesIO, StringIO
import os
import sqlite3
import uuid
from pathlib import Path
from werkzeug.utils import secure_filename
from flask import send_from_directory
from datetime import datetime, timezone

import requests
from flask import Blueprint, jsonify, request

publishing_bp = Blueprint("publishing", __name__)
DB_PATH = os.path.join(os.path.dirname(__file__), "control_system.db")
REQUEST_TIMEOUT = 30
UPLOAD_DIR = Path(__file__).resolve().parent / "uploads"
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
MAX_UPLOAD_BYTES = 20 * 1024 * 1024
ALLOWED_UPLOADS = {".jpg", ".jpeg", ".png", ".webp", ".gif", ".mp4", ".mov"}

# TikTok is intentionally excluded. Platforms without a configured, implemented
# official-API adapter remain saveable as drafts but cannot be published.
KNOWN_PLATFORMS = {
    "facebook", "instagram", "linkedin", "google_business",
    "youtube", "pinterest", "x", "threads"
}
PUBLISHABLE_PLATFORMS = {"facebook", "instagram", "linkedin"}


def utc_now():
    return datetime.now(timezone.utc).isoformat()


def connection():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_posts_db():
    with connection() as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS social_posts (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                caption TEXT NOT NULL DEFAULT '',
                media_url TEXT NOT NULL DEFAULT '',
                platforms TEXT NOT NULL DEFAULT '[]',
                status TEXT NOT NULL DEFAULT 'draft',
                publish_results TEXT NOT NULL DEFAULT '{}',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
        """)


def row_to_post(row):
    item = dict(row)
    item["platforms"] = json.loads(item.get("platforms") or "[]")
    item["publish_results"] = json.loads(item.get("publish_results") or "{}")
    return item


def body_json():
    data = request.get_json(silent=True)
    return data if isinstance(data, dict) else {}


def api_error(message, status=400):
    return jsonify({"success": False, "error": message}), status


def require_publish_key():
    expected = os.getenv("CONTROL_SYSTEM_PUBLISH_KEY", "").strip()
    supplied = request.headers.get("X-Publish-Key", "").strip()
    if not expected:
        return api_error(
            "Publishing is disabled: configure CONTROL_SYSTEM_PUBLISH_KEY on the backend.",
            503
        )
    if not supplied or not hmac.compare_digest(expected, supplied):
        return api_error("Publishing authorization failed.", 401)
    return None


def graph_api_version():
    return os.getenv("META_GRAPH_API_VERSION", "v23.0").strip()


def publish_facebook(caption, media_url):
    token = os.getenv("FACEBOOK_PAGE_ACCESS_TOKEN", "").strip()
    page_id = os.getenv("FACEBOOK_PAGE_ID", "").strip()
    if not token or not page_id:
        raise RuntimeError("Facebook Page credentials are not configured.")
    resource = "photos" if media_url else "feed"
    payload = {"access_token": token}
    payload["url" if media_url else "message"] = media_url or caption
    if media_url:
        payload["caption"] = caption
    response = requests.post(
        f"https://graph.facebook.com/{graph_api_version()}/{page_id}/{resource}",
        data=payload, timeout=REQUEST_TIMEOUT
    )
    data = response.json()
    if not response.ok or data.get("error"):
        raise RuntimeError(data.get("error", {}).get("message", "Facebook publishing failed."))
    return {"id": data.get("id") or data.get("post_id"), "status": "published"}


def publish_instagram(caption, media_url):
    token = os.getenv("INSTAGRAM_ACCESS_TOKEN", "").strip()
    user_id = os.getenv("INSTAGRAM_USER_ID", "").strip()
    if not token or not user_id:
        raise RuntimeError("Instagram credentials are not configured.")
    if not media_url:
        raise RuntimeError("Instagram publishing requires a publicly accessible image URL.")
    create = requests.post(
        f"https://graph.facebook.com/{graph_api_version()}/{user_id}/media",
        data={"image_url": media_url, "caption": caption, "access_token": token},
        timeout=REQUEST_TIMEOUT
    )
    create_data = create.json()
    if not create.ok or not create_data.get("id"):
        raise RuntimeError(create_data.get("error", {}).get("message", "Instagram media creation failed."))
    publish = requests.post(
        f"https://graph.facebook.com/{graph_api_version()}/{user_id}/media_publish",
        data={"creation_id": create_data["id"], "access_token": token},
        timeout=REQUEST_TIMEOUT
    )
    publish_data = publish.json()
    if not publish.ok or not publish_data.get("id"):
        raise RuntimeError(publish_data.get("error", {}).get("message", "Instagram publishing failed."))
    return {"id": publish_data["id"], "status": "published"}


def publish_linkedin(caption, media_url):
    token = os.getenv("LINKEDIN_ACCESS_TOKEN", "").strip()
    author = os.getenv("LINKEDIN_AUTHOR_URN", "").strip()
    version = os.getenv("LINKEDIN_VERSION", "").strip()
    if not token or not author or not version:
        raise RuntimeError(
            "LinkedIn requires LINKEDIN_ACCESS_TOKEN, LINKEDIN_AUTHOR_URN and LINKEDIN_VERSION."
        )
    if media_url:
        raise RuntimeError("LinkedIn image publishing is not enabled in this release; publish text-only or save as draft.")
    response = requests.post(
        "https://api.linkedin.com/rest/posts",
        headers={
            "Authorization": f"Bearer {token}",
            "LinkedIn-Version": version,
            "X-Restli-Protocol-Version": "2.0.0",
            "Content-Type": "application/json"
        },
        json={
            "author": author,
            "commentary": caption,
            "visibility": "PUBLIC",
            "distribution": {
                "feedDistribution": "MAIN_FEED",
                "targetEntities": [],
                "thirdPartyDistributionChannels": []
            },
            "lifecycleState": "PUBLISHED",
            "isReshareDisabledByAuthor": False
        },
        timeout=REQUEST_TIMEOUT
    )
    if not response.ok:
        try:
            detail = response.json().get("message", "LinkedIn publishing failed.")
        except ValueError:
            detail = "LinkedIn publishing failed."
        raise RuntimeError(detail)
    return {"id": response.headers.get("x-restli-id", ""), "status": "published"}


PUBLISHERS = {
    "facebook": publish_facebook,
    "instagram": publish_instagram,
    "linkedin": publish_linkedin
}



@publishing_bp.post("/api/uploads")
def upload_media():
    """Store an image/video and return a URL usable by the composer."""
    uploaded = request.files.get("file")
    if not uploaded or not uploaded.filename:
        return api_error("Choose an image or video file.")
    safe_name = secure_filename(uploaded.filename)
    suffix = Path(safe_name).suffix.lower()
    if suffix not in ALLOWED_UPLOADS:
        return api_error("Allowed formats: JPG, PNG, WEBP, GIF, MP4 and MOV.")
    payload = uploaded.read(MAX_UPLOAD_BYTES + 1)
    if not payload:
        return api_error("The selected file is empty.")
    if len(payload) > MAX_UPLOAD_BYTES:
        return api_error("File is too large. Maximum upload size is 20 MB.")
    filename = f"{uuid.uuid4().hex}{suffix}"
    (UPLOAD_DIR / filename).write_bytes(payload)
    media_url = request.host_url.rstrip("/") + f"/api/uploads/{filename}"
    return jsonify({"success": True, "media_url": media_url, "filename": safe_name}), 201


@publishing_bp.get("/api/uploads/<path:filename>")
def uploaded_media(filename):
    return send_from_directory(UPLOAD_DIR, filename, conditional=True)



@publishing_bp.post("/api/posts/bulk")
def bulk_create_posts():
    uploaded = request.files.get("file")
    if not uploaded or not uploaded.filename:
        return api_error("Choose an .xlsx or .csv file.")
    filename = secure_filename(uploaded.filename).lower()
    payload = uploaded.read(5 * 1024 * 1024 + 1)
    if len(payload) > 5 * 1024 * 1024:
        return api_error("Bulk file must be 5 MB or smaller.")
    try:
        if filename.endswith(".xlsx"):
            from openpyxl import load_workbook
            workbook = load_workbook(BytesIO(payload), read_only=True, data_only=True)
            sheet = workbook.active
            values = sheet.iter_rows(values_only=True)
            headers = [str(v or "").strip().lower() for v in next(values, ())]
            records = [dict(zip(headers, row)) for row in values]
            workbook.close()
        elif filename.endswith(".csv"):
            decoded = payload.decode("utf-8-sig")
            records = list(csv.DictReader(StringIO(decoded)))
        else:
            return api_error("Only .xlsx and .csv files are supported.")
    except Exception as exc:
        return api_error(f"Could not read spreadsheet: {exc}")
    if not records:
        return api_error("The spreadsheet has no post rows.")
    if len(records) > 250:
        return api_error("Maximum 250 posts per bulk upload.")
    validated = []
    for index, record in enumerate(records, start=2):
        caption = str(record.get("caption") or "").strip()
        media_url = str(record.get("media_url") or record.get("image_url") or "").strip()
        raw_platforms = record.get("platforms") or record.get("platform") or ""
        platforms = raw_platforms if isinstance(raw_platforms, list) else [
            part.strip().lower() for part in str(raw_platforms).replace(";", ",").split(",") if part.strip()
        ]
        platforms = list(dict.fromkeys(platforms))
        if not caption and not media_url:
            continue
        if not platforms or any(p not in KNOWN_PLATFORMS for p in platforms):
            return api_error(f"Row {index}: add valid comma-separated platform names.")
        validated.append((caption, media_url, platforms))
    if not validated:
        return api_error("No valid post rows found in the spreadsheet.")
    now = utc_now()
    created = []
    with connection() as conn:
        for caption, media_url, platforms in validated:
            cur = conn.execute(
                """INSERT INTO social_posts
                   (caption, media_url, platforms, status, publish_results, created_at, updated_at)
                   VALUES (?, ?, ?, 'draft', '{}', ?, ?)""",
                (caption, media_url, json.dumps(platforms), now, now)
            )
            row = conn.execute("SELECT * FROM social_posts WHERE id=?", (cur.lastrowid,)).fetchone()
            created.append(row_to_post(row))
    return jsonify({"success": True, "created_count": len(created), "posts": created}), 201


@publishing_bp.get("/api/posts")
def list_posts():
    with connection() as conn:
        rows = conn.execute("SELECT * FROM social_posts ORDER BY created_at DESC").fetchall()
    posts = [row_to_post(row) for row in rows]
    return jsonify({"success": True, "posts": posts, "total": len(posts)})


@publishing_bp.post("/api/posts")
def create_post():
    data = body_json()
    caption = str(data.get("caption") or "").strip()
    media_url = str(data.get("media_url") or "").strip()
    platforms = data.get("platforms") or []
    if not isinstance(platforms, list) or not platforms:
        return api_error("Select at least one social platform.")
    normalized = list(dict.fromkeys(str(p).lower().strip() for p in platforms))
    if any(p not in KNOWN_PLATFORMS for p in normalized):
        return api_error("One or more selected platforms are not supported.")
    if not caption and not media_url:
        return api_error("Add a caption or a media URL.")
    now = utc_now()
    with connection() as conn:
        cur = conn.execute(
            """INSERT INTO social_posts
               (caption, media_url, platforms, status, publish_results, created_at, updated_at)
               VALUES (?, ?, ?, 'draft', '{}', ?, ?)""",
            (caption, media_url, json.dumps(normalized), now, now)
        )
        row = conn.execute("SELECT * FROM social_posts WHERE id = ?", (cur.lastrowid,)).fetchone()
    return jsonify({"success": True, "post": row_to_post(row)}), 201


@publishing_bp.route("/api/posts/<int:post_id>", methods=["GET", "PUT", "DELETE"])
def post_detail(post_id):
    with connection() as conn:
        row = conn.execute("SELECT * FROM social_posts WHERE id = ?", (post_id,)).fetchone()
        if not row:
            return api_error("Post not found.", 404)
        if request.method == "GET":
            return jsonify({"success": True, "post": row_to_post(row)})
        if request.method == "DELETE":
            conn.execute("DELETE FROM social_posts WHERE id = ?", (post_id,))
            return jsonify({"success": True, "message": "Draft deleted."})
        data = body_json()
        caption = str(data.get("caption", row["caption"]) or "").strip()
        media_url = str(data.get("media_url", row["media_url"]) or "").strip()
        platforms = data.get("platforms", json.loads(row["platforms"] or "[]"))
        if not isinstance(platforms, list) or not platforms:
            return api_error("Select at least one social platform.")
        normalized = list(dict.fromkeys(str(p).lower().strip() for p in platforms))
        if any(p not in KNOWN_PLATFORMS for p in normalized):
            return api_error("One or more selected platforms are not supported.")
        if row["status"] == "published":
            return api_error("Published posts cannot be edited from this endpoint.", 409)
        conn.execute(
            """UPDATE social_posts SET caption=?, media_url=?, platforms=?, updated_at=?
               WHERE id=?""",
            (caption, media_url, json.dumps(normalized), utc_now(), post_id)
        )
        updated = conn.execute("SELECT * FROM social_posts WHERE id = ?", (post_id,)).fetchone()
    return jsonify({"success": True, "post": row_to_post(updated)})


@publishing_bp.post("/api/posts/<int:post_id>/publish")
def publish_post(post_id):
    auth_error = require_publish_key()
    if auth_error:
        return auth_error
    with connection() as conn:
        row = conn.execute("SELECT * FROM social_posts WHERE id = ?", (post_id,)).fetchone()
    if not row:
        return api_error("Post not found.", 404)
    post = row_to_post(row)
    # Never re-publish a platform that already succeeded on an earlier partial attempt.
    results = dict(post.get("publish_results") or {})
    for platform in post["platforms"]:
        if results.get(platform, {}).get("status") == "published":
            continue
        publisher = PUBLISHERS.get(platform)
        if not publisher:
            results[platform] = {
                "status": "unavailable",
                "error": "Official publishing adapter is not implemented for this platform yet."
            }
            continue
        try:
            results[platform] = publisher(post["caption"], post["media_url"])
        except (requests.RequestException, ValueError, RuntimeError) as exc:
            results[platform] = {"status": "failed", "error": str(exc)}
    states = [item["status"] for item in results.values()]
    final_status = "published" if states and all(s == "published" for s in states) else (
        "partially_published" if "published" in states else "failed"
    )
    with connection() as conn:
        conn.execute(
            "UPDATE social_posts SET status=?, publish_results=?, updated_at=? WHERE id=?",
            (final_status, json.dumps(results), utc_now(), post_id)
        )
        updated = conn.execute("SELECT * FROM social_posts WHERE id = ?", (post_id,)).fetchone()
    status_code = 200 if final_status in ("published", "partially_published") else 502
    return jsonify({
        "success": final_status in ("published", "partially_published"),
        "post": row_to_post(updated),
        "results": results
    }), status_code


init_posts_db()

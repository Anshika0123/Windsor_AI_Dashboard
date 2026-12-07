
import os
import re
import logging
import sqlite3
import json
from datetime import datetime, timedelta
from urllib.parse import urlparse

import requests
from flask import Flask, jsonify, request
from flask_cors import CORS
from dotenv import load_dotenv

# --------------------------------------------------
# CONFIGURATION
# --------------------------------------------------

load_dotenv()

app = Flask(__name__)
CORS(app)

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("control-system")

API_KEY = os.getenv("WINDSOR_API_KEY", "").strip()

WINDSOR_BASE = "https://connectors.windsor.ai"
ACCOUNTS_URL = "https://onboard.windsor.ai/api/common/ds-accounts"

TIMEOUT = 90

PLATFORMS = {
    "facebook": {
        "connector": "facebook_organic",
        "account_prefix": "facebook_organic__",
        "label": "Facebook"
    },
    "instagram": {
        "connector": "instagram",
        "account_prefix": "instagram__",
        "label": "Instagram"
    },
    "linkedin": {
        "connector": "linkedin_organic",
        "account_prefix": "linkedin_organic__",
        "label": "LinkedIn"
    },
    "linkedin_organic": {
        "connector": "linkedin_organic",
        "account_prefix": "linkedin_organic__",
        "label": "LinkedIn"
    }
}

session = requests.Session()
session.headers.update({
    "User-Agent": "Control-System/1.0",
    "Accept": "application/json"
})


# --------------------------------------------------
# COMMON HELPERS
# --------------------------------------------------

def api_error(message, status=400):
    return jsonify({
        "success": False,
        "error": message
    }), status


def get_json(url, params=None):
    try:
        response = session.get(
            url,
            params=params,
            timeout=TIMEOUT
        )

        try:
            data = response.json()
        except ValueError:
            data = {"error": response.text[:1000]}

        if not response.ok:
            logger.error(
                "Windsor API error %s: %s",
                response.status_code,
                data
            )
            return None, {
                "status": response.status_code,
                "details": data
            }

        if isinstance(data, dict) and data.get("error"):
            return None, {
                "status": 400,
                "details": data
            }

        return data, None

    except requests.Timeout:
        return None, {
            "status": 504,
            "details": "Windsor API request timed out"
        }

    except requests.RequestException as exc:
        logger.exception("Windsor connection error")
        return None, {
            "status": 502,
            "details": str(exc)
        }


def normalize_platform(platform):
    platform = (platform or "").lower().strip()

    if platform not in PLATFORMS:
        return None

    return PLATFORMS[platform]


def normalize_account_id(account_id, platform_config):
    if not account_id:
        return ""

    account_id = str(account_id).strip()
    prefix = platform_config["account_prefix"]

    if account_id.startswith(prefix):
        return account_id[len(prefix):]

    return account_id


def extract_rows(data):
    """
    Windsor responses can contain either a list
    or a dictionary containing a data/rows list.
    """
    if isinstance(data, list):
        return data

    if isinstance(data, dict):
        for key in ("data", "rows", "results"):
            value = data.get(key)

            if isinstance(value, list):
                return value

    return []


def extract_fields(catalog):
    """
    Supports different field-catalog response formats.
    """
    if isinstance(catalog, list):
        return catalog

    if isinstance(catalog, dict):
        for key in ("fields", "data", "results"):
            value = catalog.get(key)

            if isinstance(value, list):
                return value

    return []


def field_id(field):
    if isinstance(field, str):
        return field

    if not isinstance(field, dict):
        return None

    return (
        field.get("id")
        or field.get("field_id")
        or field.get("key")
        or field.get("name")
    )


# --------------------------------------------------
# ACCOUNT DISCOVERY
# --------------------------------------------------

def fetch_accounts():
    if not API_KEY:
        return None, "WINDSOR_API_KEY is missing"

    data, error = get_json(
        ACCOUNTS_URL,
        params={
            "datasource": "all",
            "api_key": API_KEY
        }
    )

    if error:
        return None, error

    if isinstance(data, dict):
        accounts = data.get("data", data.get("accounts", []))
    else:
        accounts = data

    if not isinstance(accounts, list):
        return None, "Unexpected account response from Windsor"

    return accounts, None


def get_platform_accounts(accounts, platform):
    config = normalize_platform(platform)

    if not config:
        return []

    connector = config["connector"]

    return [
        account for account in accounts
        if str(account.get("datasource", "")).lower() == connector
        and account.get("account_id")
    ]


# --------------------------------------------------
# FIELD DISCOVERY
# --------------------------------------------------

def fetch_field_catalog(platform):
    config = normalize_platform(platform)

    if not config:
        return None, "Unsupported platform"

    url = (
        f"{WINDSOR_BASE}/"
        f"{config['connector']}/fields"
    )

    data, error = get_json(
        url,
        params={"api_key": API_KEY}
    )

    if error:
        return None, error

    fields = extract_fields(data)

    if not fields:
        return None, "No fields returned by Windsor"

    return fields, None


def classify_fields(fields):
    """
    Selects only fields actually present in the
    connector catalog. No assumed field is sent.
    """
    categories = {
        "date": [],
        "profile": [],
        "content": [],
        "engagement": [],
        "performance": [],
        "other": []
    }

    patterns = {
        "date": [
            "date", "created_time", "timestamp",
            "published_at"
        ],
        "profile": [
            "follower", "following", "subscriber",
            "page_name", "username", "profile",
            "account_name", "page_id"
        ],
        "content": [
            "media_id", "post_id", "permalink",
            "message", "caption", "media_type",
            "post_text", "post_url", "title"
        ],
        "engagement": [
            "like", "comment", "share", "reaction",
            "save", "reply", "repost",
            "total_interaction"
        ],
        "performance": [
            "reach", "impression", "view",
            "click", "engagement", "frequency"
        ]
    }

    for item in fields:
        fid = field_id(item)

        if not fid:
            continue

        value = str(fid).lower()

        matched = False

        for category, keywords in patterns.items():
            if any(word in value for word in keywords):
                categories[category].append(fid)
                matched = True
                break

        if not matched:
            categories["other"].append(fid)

    return categories


# --------------------------------------------------
# SOCIAL DATA FETCHING
# --------------------------------------------------

def fetch_social_data(platform, account_id=None, date_preset="last_30d"):
    config = normalize_platform(platform)

    if not config:
        return None, "Unsupported social platform"

    if not API_KEY:
        return None, "WINDSOR_API_KEY is missing"

    accounts, error = fetch_accounts()

    if error:
        return None, error

    platform_accounts = get_platform_accounts(
        accounts,
        platform
    )

    if account_id:
        selected_account = next(
            (
                acc for acc in platform_accounts
                if str(acc.get("account_id")) == str(account_id)
            ),
            None
        )

        if not selected_account:
            selected_account = next(
                (
                    acc for acc in platform_accounts
                    if normalize_account_id(
                        acc.get("account_id"),
                        config
                    ) == normalize_account_id(
                        account_id,
                        config
                    )
                ),
                None
            )

        if not selected_account:
            return None, "Requested account is not connected"

        platform_accounts = [selected_account]

    if not platform_accounts:
        return None, "No connected accounts found for this platform"

    fields, error = fetch_field_catalog(platform)

    if error:
        return None, error

    field_groups = classify_fields(fields)
    available_ids = [field_id(item) for item in fields]

    # Platform-specific fields: request only exact IDs in Windsor catalog.
    platform_key = str(platform).lower().strip()

    preferred_by_platform = {
        "instagram": [
            "date", "timestamp", "media_id", "media_caption",
            "media_permalink", "media_url", "media_type",
            "media_like_count", "media_comments_count",
            "media_reach", "media_impressions", "media_views",
            "media_video_views", "media_shares", "media_reposts",
            "media_saved", "follower_count", "followers_count",
            "username", "name", "media_count", "reach",
            "impressions", "profile_views", "total_interactions",
            "comment_id", "comment_text", "comment_username",
            "comment_timestamp"
        ],
        "facebook": [
            "date", "created_time", "post_created_time",
            "post_id", "id", "post_message", "post_message_oneline",
            "permalink_url", "full_picture", "picture", "media_type",
            "post_reactions_total", "post_reactions_like_total",
            "post_comments_total", "post_engagements",
            "post_impressions", "post_impressions_unique",
            "post_activity_by_action_type",
            "post_activity_by_action_type_comment",
            "post_activity_by_action_type_like",
            "post_activity_by_action_type_share",
            "page_fans", "page_engaged_users", "page_post_engagements",
            "page_impressions", "page_video_views",
            "comment_id", "comment_text", "comment_timestamp"
        ],
        "linkedin": [
            "date", "share_id", "ugc_post_id", "post_id",
            "share_text", "share_url", "share_published_time",
            "share_created_time", "share_title", "share_description",
            "share_image_url", "share_thumbnail",
            "share_like_count", "share_comment_count", "share_count",
            "share_impression_count", "share_unique_impressions_count",
            "share_clicks_count", "share_total_engagements",
            "share_engagement_rate", "share_video_views",
            "organization_follower_count", "organization_name",
            "organization_vanity_name", "followers_gain_organic",
            "followers_gain_paid", "account_analytics_like_count",
            "account_analytics_comment_count",
            "account_analytics_share_count",
            "account_analytics_impression_count",
            "account_analytics_total_engagements"
        ],
        "linkedin_organic": [
            "date", "share_id", "ugc_post_id", "post_id",
            "share_text", "share_url", "share_published_time",
            "share_created_time", "share_title", "share_description",
            "share_image_url", "share_thumbnail",
            "share_like_count", "share_comment_count", "share_count",
            "share_impression_count", "share_unique_impressions_count",
            "share_clicks_count", "share_total_engagements",
            "share_engagement_rate", "share_video_views",
            "organization_follower_count", "organization_name",
            "organization_vanity_name", "followers_gain_organic",
            "followers_gain_paid", "account_analytics_like_count",
            "account_analytics_comment_count",
            "account_analytics_share_count",
            "account_analytics_impression_count",
            "account_analytics_total_engagements"
        ]
    }

    preferred_fields = preferred_by_platform.get(platform_key, [])

    requested_fields = [
        fid for fid in preferred_fields
        if fid in available_ids
        and "repost" not in str(fid).lower()
        and not (platform_key == "instagram" and fid in {"follower_count", "followers_count"})
    ]

    # LinkedIn fields must be fetched separately by API level.
    linkedin_groups = {
        "SHARE": [
            fid for fid in requested_fields
            if fid.startswith(("share_", "post_id", "ugc_post_id"))
        ],
        "ORGANIZATION": [
            fid for fid in requested_fields
            if fid.startswith(("organization_", "followers_gain_"))
        ],
        "ANALYTICS": [
            fid for fid in requested_fields
            if fid.startswith("account_analytics_")
        ]
    }

    # Account configuration fields are not mixed into LinkedIn queries.
    if platform_key != "linkedin" and platform_key != "linkedin_organic":
        for candidate in ("account_id", "account_name"):
            if candidate in available_ids and candidate not in requested_fields:
                requested_fields.append(candidate)

    if not requested_fields:
        return None, "No usable fields found in the connector catalog"

    results = []

    for account in platform_accounts:
        original_id = str(account.get("account_id"))

        selected_id = normalize_account_id(
            original_id,
            config
        )

        base_params = {
            "api_key": API_KEY,
            "select_accounts": selected_id,
            "date_preset": date_preset,
            "_max_rows": 100,
            "_renderer": "json"
        }

        url = f"{WINDSOR_BASE}/{config['connector']}"

        account_rows = []
        account_errors = []

        if platform_key in ("linkedin", "linkedin_organic"):

            for level, level_fields in linkedin_groups.items():
                if not level_fields:
                    continue

                params = {
                    **base_params,
                    "fields": ",".join(level_fields)
                }

                data, fetch_error = get_json(url, params)

                if fetch_error:
                    account_errors.append(f"{level}: {fetch_error}")
                    continue

                rows = extract_rows(data) or []

                for row in rows:
                    if isinstance(row, dict):
                        record = dict(row)
                        record["_windsor_level"] = level
                        account_rows.append(record)

        else:
            params = {
                **base_params,
                "fields": ",".join(requested_fields)
            }

            data, fetch_error = get_json(url, params)

            if fetch_error:
                account_errors.append(str(fetch_error))
            else:
                account_rows = extract_rows(data) or []

        success = len(account_errors) == 0

        results.append({
            "account": {
                "account_id": original_id,
                "account_name": account.get("account_name"),
                "datasource": account.get("datasource"),
                "status": account.get("status")
            },
            "success": success,
            "records": account_rows,
            "record_count": len(account_rows),
            "error": "; ".join(account_errors) if account_errors else None
        })

    requested_fields = (
        [field for group in linkedin_groups.values() for field in group]
        if platform_key in ("linkedin", "linkedin_organic")
        else requested_fields
    )

    all_records = []

    for result in results:
        for row in result["records"]:
            if isinstance(row, dict):
                record = dict(row)
                record["_account"] = result["account"]
                all_records.append(record)

    return {
        "success": True,
        "platform": config["label"],
        "date_preset": date_preset,
        "accounts": [item["account"] for item in results],
        "account_results": results,
        "fields": requested_fields,
        "field_groups": field_groups,
        "records": all_records,
        "record_count": len(all_records),
        "data_status": (
            "available" if all_records else "no_records"
        ),
        "fetched_at": datetime.utcnow().isoformat() + "Z"
    }, None


# --------------------------------------------------
# API ROUTES
# --------------------------------------------------

@app.route("/", methods=["GET"])
def home():
    return jsonify({
        "success": True,
        "application": "Control System",
        "message": "Social media backend is running",
        "api_key_configured": bool(API_KEY)
    })


@app.route("/api/health", methods=["GET"])
def health():
    return jsonify({
        "success": True,
        "status": "running",
        "application": "Control System",
        "api_key_configured": bool(API_KEY),
        "timestamp": datetime.utcnow().isoformat() + "Z"
    })


@app.route("/api/accounts", methods=["GET"])
def accounts_route():
    accounts, error = fetch_accounts()

    if error:
        return api_error(str(error), 502)

    output = []

    for platform in ("facebook", "instagram", "linkedin"):
        config = normalize_platform(platform)
        connected = get_platform_accounts(accounts, platform)

        output.append({
            "platform": platform,
            "name": config["label"],
            "connected": bool(connected),
            "account_count": len(connected),
            "accounts": connected
        })

    flat_accounts = [
        account
        for platform_item in output
        for account in platform_item["accounts"]
    ]

    return jsonify({
        "success": True,
        "accounts": flat_accounts,
        "platforms": output,
        "total_accounts": len(flat_accounts)
    })


@app.route("/api/fields/<platform>", methods=["GET"])
def fields_route(platform):
    fields, error = fetch_field_catalog(platform)

    if error:
        return api_error(str(error), 502)

    return jsonify({
        "success": True,
        "platform": platform,
        "fields": [
            field_id(item)
            for item in fields
            if field_id(item)
        ],
        "field_details": fields,
        "total_fields": len(fields)
    })


@app.route("/api/data/<platform>", methods=["GET"])
@app.route("/api/social/<platform>", methods=["GET"])
@app.route("/api/metrics/<platform>", methods=["GET"])
def social_data_route(platform):
    account_id = request.args.get("account_id")
    date_preset = request.args.get(
        "date_preset",
        "last_30d"
    )

    allowed_presets = {
        "last_7d",
        "last_30d",
        "last_90d",
        "last_year"
    }

    if date_preset not in allowed_presets:
        return api_error("Invalid date_preset")

    result, error = fetch_social_data(
        platform,
        account_id,
        date_preset
    )

    if error:
        return api_error(str(error), 502)

    return jsonify(result)


@app.route("/api/overview", methods=["GET"])
def overview_route():
    accounts, error = fetch_accounts()

    if error:
        return api_error(str(error), 502)

    overview = {}

    for platform in ("facebook", "instagram", "linkedin"):
        config = normalize_platform(platform)
        connected = get_platform_accounts(accounts, platform)

        overview[platform] = {
            "name": config["label"],
            "connected": bool(connected),
            "accounts": connected,
            "account_count": len(connected)
        }

    return jsonify({
        "success": True,
        "platforms": overview,
        "fetched_at": datetime.utcnow().isoformat() + "Z"
    })


@app.route("/api/test/<platform>", methods=["GET"])
def test_platform_route(platform):
    result, error = fetch_social_data(
        platform,
        request.args.get("account_id"),
        request.args.get("date_preset", "last_7d")
    )

    if error:
        return jsonify({
            "success": False,
            "platform": platform,
            "error": str(error)
        }), 502

    return jsonify({
        "success": True,
        "platform": result["platform"],
        "record_count": result["record_count"],
        "data_status": result["data_status"],
        "fields": result["fields"],
        "records": result["records"][:5]
    })



# --------------------------------------------------
# MANAGEMENT DATABASE MODULE
# --------------------------------------------------

DB_PATH = os.path.join(os.path.dirname(__file__), "control_system.db")

def db_connection():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn

def init_management_db():
    with db_connection() as conn:
        conn.executescript("""
        CREATE TABLE IF NOT EXISTS calendar_posts (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            title TEXT NOT NULL,
            caption TEXT DEFAULT '',
            platform TEXT NOT NULL,
            scheduled_at TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'draft',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS customers (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            email TEXT DEFAULT '',
            company TEXT DEFAULT '',
            status TEXT NOT NULL DEFAULT 'active',
            notes TEXT DEFAULT '',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS app_settings (
            setting_key TEXT PRIMARY KEY,
            setting_value TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );
        """)

def db_rows(query, params=()):
    with db_connection() as conn:
        return [dict(row) for row in conn.execute(query, params).fetchall()]

def db_json_body():
    body = request.get_json(silent=True)
    return body if isinstance(body, dict) else {}

def now_iso():
    return datetime.utcnow().isoformat() + "Z"

init_management_db()


# --------------------------------------------------
# CONTENT CALENDAR APIs
# --------------------------------------------------

@app.route("/api/calendar", methods=["GET", "POST"])
def calendar_route():
    if request.method == "GET":
        rows = db_rows(
            "SELECT * FROM calendar_posts ORDER BY scheduled_at ASC"
        )
        return jsonify({"success": True, "posts": rows, "total": len(rows)})

    body = db_json_body()
    title = str(body.get("title", "")).strip()
    platform = str(body.get("platform", "")).lower().strip()
    scheduled_at = str(body.get("scheduled_at", "")).strip()
    caption = str(body.get("caption", "")).strip()
    status = str(body.get("status", "draft")).lower().strip()

    if not title or not scheduled_at:
        return api_error("Title and scheduled date/time are required")

    if platform not in ("instagram", "facebook", "linkedin"):
        return api_error("Select a valid social platform")

    if status not in ("draft", "scheduled", "published"):
        return api_error("Invalid post status")

    timestamp = now_iso()

    with db_connection() as conn:
        cursor = conn.execute("""
            INSERT INTO calendar_posts
            (title, caption, platform, scheduled_at, status, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        """, (title, caption, platform, scheduled_at, status, timestamp, timestamp))
        post_id = cursor.lastrowid

    return jsonify({
        "success": True,
        "message": "Calendar post saved",
        "post": db_rows("SELECT * FROM calendar_posts WHERE id = ?", (post_id,))[0]
    }), 201


@app.route("/api/calendar/<int:post_id>", methods=["PUT", "DELETE"])
def calendar_item_route(post_id):
    existing = db_rows(
        "SELECT * FROM calendar_posts WHERE id = ?", (post_id,)
    )
    if not existing:
        return api_error("Calendar post not found", 404)

    if request.method == "DELETE":
        with db_connection() as conn:
            conn.execute("DELETE FROM calendar_posts WHERE id = ?", (post_id,))
        return jsonify({"success": True, "message": "Calendar post deleted"})

    body = db_json_body()
    old = existing[0]

    title = str(body.get("title", old["title"])).strip()
    caption = str(body.get("caption", old["caption"])).strip()
    platform = str(body.get("platform", old["platform"])).lower().strip()
    scheduled_at = str(body.get("scheduled_at", old["scheduled_at"])).strip()
    status = str(body.get("status", old["status"])).lower().strip()

    if not title or not scheduled_at:
        return api_error("Title and scheduled date/time are required")
    if platform not in ("instagram", "facebook", "linkedin"):
        return api_error("Invalid social platform")
    if status not in ("draft", "scheduled", "published"):
        return api_error("Invalid post status")

    with db_connection() as conn:
        conn.execute("""
            UPDATE calendar_posts
            SET title=?, caption=?, platform=?, scheduled_at=?, status=?, updated_at=?
            WHERE id=?
        """, (title, caption, platform, scheduled_at, status, now_iso(), post_id))

    return jsonify({
        "success": True,
        "post": db_rows("SELECT * FROM calendar_posts WHERE id = ?", (post_id,))[0]
    })


# --------------------------------------------------
# CUSTOMER MANAGEMENT APIs
# --------------------------------------------------

@app.route("/api/customers", methods=["GET", "POST"])
def customers_route():
    if request.method == "GET":
        rows = db_rows("SELECT * FROM customers ORDER BY created_at DESC")
        return jsonify({"success": True, "customers": rows, "total": len(rows)})

    body = db_json_body()
    name = str(body.get("name", "")).strip()
    email = str(body.get("email", "")).strip()
    company = str(body.get("company", "")).strip()
    notes = str(body.get("notes", "")).strip()
    status = str(body.get("status", "active")).lower().strip()

    if not name:
        return api_error("Customer name is required")
    if status not in ("active", "inactive"):
        return api_error("Invalid customer status")

    timestamp = now_iso()
    with db_connection() as conn:
        cursor = conn.execute("""
            INSERT INTO customers
            (name, email, company, status, notes, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        """, (name, email, company, status, notes, timestamp, timestamp))
        customer_id = cursor.lastrowid

    return jsonify({
        "success": True,
        "customer": db_rows("SELECT * FROM customers WHERE id=?", (customer_id,))[0]
    }), 201


@app.route("/api/customers/<int:customer_id>", methods=["PUT", "DELETE"])
def customer_item_route(customer_id):
    existing = db_rows(
        "SELECT * FROM customers WHERE id=?", (customer_id,)
    )
    if not existing:
        return api_error("Customer not found", 404)

    if request.method == "DELETE":
        with db_connection() as conn:
            conn.execute("DELETE FROM customers WHERE id=?", (customer_id,))
        return jsonify({"success": True, "message": "Customer deleted"})

    body = db_json_body()
    old = existing[0]

    name = str(body.get("name", old["name"])).strip()
    email = str(body.get("email", old["email"])).strip()
    company = str(body.get("company", old["company"])).strip()
    notes = str(body.get("notes", old["notes"])).strip()
    status = str(body.get("status", old["status"])).lower().strip()

    if not name:
        return api_error("Customer name is required")
    if status not in ("active", "inactive"):
        return api_error("Invalid customer status")

    with db_connection() as conn:
        conn.execute("""
            UPDATE customers SET name=?, email=?, company=?, status=?,
            notes=?, updated_at=? WHERE id=?
        """, (name, email, company, status, notes, now_iso(), customer_id))

    return jsonify({
        "success": True,
        "customer": db_rows("SELECT * FROM customers WHERE id=?", (customer_id,))[0]
    })


# --------------------------------------------------
# SETTINGS APIs
# --------------------------------------------------

@app.route("/api/settings", methods=["GET", "PUT"])
def settings_route():
    if request.method == "GET":
        rows = db_rows("SELECT setting_key, setting_value FROM app_settings")
        settings = {}
        for row in rows:
            try:
                settings[row["setting_key"]] = json.loads(row["setting_value"])
            except (ValueError, TypeError):
                settings[row["setting_key"]] = row["setting_value"]

        return jsonify({"success": True, "settings": settings})

    body = db_json_body()
    allowed = {"display_name", "workspace_name", "timezone", "default_platform", "notifications"}

    invalid = set(body.keys()) - allowed
    if invalid:
        return api_error("Unsupported settings: " + ", ".join(sorted(invalid)))

    with db_connection() as conn:
        for key, value in body.items():
            if key == "default_platform" and value not in ("instagram", "facebook", "linkedin"):
                return api_error("Invalid default platform")
            conn.execute("""
                INSERT INTO app_settings (setting_key, setting_value, updated_at)
                VALUES (?, ?, ?)
                ON CONFLICT(setting_key) DO UPDATE SET
                setting_value=excluded.setting_value,
                updated_at=excluded.updated_at
            """, (key, json.dumps(value), now_iso()))

    return jsonify({"success": True, "message": "Settings saved"})


# --------------------------------------------------
# ADMIN WORKSPACE SUMMARY
# --------------------------------------------------

@app.route("/api/admin/summary", methods=["GET"])
def admin_summary_route():
    customers = db_rows("SELECT status FROM customers")
    posts = db_rows("SELECT status FROM calendar_posts")

    return jsonify({
        "success": True,
        "summary": {
            "total_customers": len(customers),
            "active_customers": sum(1 for x in customers if x["status"] == "active"),
            "total_calendar_posts": len(posts),
            "draft_posts": sum(1 for x in posts if x["status"] == "draft"),
            "scheduled_posts": sum(1 for x in posts if x["status"] == "scheduled"),
            "published_posts": sum(1 for x in posts if x["status"] == "published")
        },
        "security_note": "Local workspace management; authentication and role authorization are not configured."
    })



# --------------------------------------------------
# ERROR HANDLERS
# --------------------------------------------------

@app.errorhandler(404)
def not_found(error):
    return jsonify({
        "success": False,
        "error": "API route not found"
    }), 404


@app.errorhandler(500)
def server_error(error):
    logger.exception("Internal server error")

    return jsonify({
        "success": False,
        "error": "Internal server error"
    }), 500


# --------------------------------------------------
# START SERVER
# --------------------------------------------------

if __name__ == "__main__":
    if not API_KEY:
        logger.warning(
            "WINDSOR_API_KEY is missing. Check backend/.env"
        )

    app.run(
        host="127.0.0.1",
        port=5000,
        debug=True
    )

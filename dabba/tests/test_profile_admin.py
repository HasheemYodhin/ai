import sqlite3
from io import BytesIO
from unittest.mock import Mock

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from dabba.api import create_app
from dabba.platform import core
from dabba.platform.services import IdentityService, TaskOrchestrator


PASSWORD = "fixture-test-password"
IDENTITY = "/v1/platform/identity"
ADMIN = "/v1/platform/admin"


@pytest.fixture
def workspace(tmp_path, monkeypatch):
    monkeypatch.setenv("DABBA_DATA_DIR", str(tmp_path))
    monkeypatch.delenv("DATABASE_URL", raising=False)
    monkeypatch.setattr(core, "_default_store", None)
    identity = IdentityService()
    owner = identity.signup("Owner", "owner@example.test", PASSWORD)
    member = identity.signup("New Member", "new@example.test", PASSWORD)
    client = TestClient(create_app(model_engine=Mock()))
    return client, identity, owner, member


def sign_in(client, email):
    response = client.post(
        f"{IDENTITY}/login", json={"email": email, "password": PASSWORD}
    )
    assert response.status_code == 200
    return {"Authorization": f"Bearer {response.json()['token']}"}


def test_legacy_user_schema_gains_profile_columns(tmp_path):
    path = tmp_path / "legacy.db"
    with sqlite3.connect(path) as conn:
        conn.executescript("""
            CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
                password_hash TEXT NOT NULL, role TEXT NOT NULL, disabled INTEGER NOT NULL,
                created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
            INSERT INTO users VALUES ('u1', 'legacy@example.test', 'Legacy', 'hash', 'admin', 0, 1, 1);
        """)
    user = IdentityService(core.PlatformStore(path)).get_user("u1")
    assert (
        user["bio"] == user["avatarColor"] == user["jobTitle"] == user["location"] == ""
    )


def test_profile_details_and_private_photo(workspace):
    client, identity, owner, member = workspace
    headers = sign_in(client, member["email"])
    owner_headers = sign_in(client, owner["email"])
    profile_path = f"{IDENTITY}/me"
    photo_path = f"{profile_path}/photo"
    profile = {
        "name": "Member",
        "bio": "",
        "jobTitle": " Engineer ",
        "location": "Bengaluru",
        "avatarColor": "blue",
    }

    updated = client.patch(profile_path, headers=headers, json=profile).json()
    assert updated["jobTitle"] == "Engineer"
    assert updated["location"] == "Bengaluru"
    assert updated["avatarColor"] == "blue"
    assert (
        client.patch(
            profile_path, headers=headers, json={**profile, "avatarColor": "#123456"}
        ).status_code
        == 400
    )
    assert (
        client.patch(
            profile_path, headers=headers, json={"name": "Member", "bio": "Hello"}
        ).json()["location"]
        == "Bengaluru"
    )
    assert client.get(photo_path).status_code == 401
    assert client.get(photo_path, headers=headers).status_code == 204
    assert client.put(photo_path, headers=headers, content=b"<svg/>").status_code == 400
    assert (
        client.put(
            photo_path, headers=headers, content=b"a" * (5 * 1024 * 1024 + 1)
        ).status_code
        == 413
    )

    def jpeg(color):
        image = Image.new("RGB", (410, 200), color)
        metadata = image.getexif()
        metadata[270] = "private metadata"
        stream = BytesIO()
        image.save(stream, format="JPEG", exif=metadata)
        return stream.getvalue()

    assert (
        client.put(photo_path, headers=headers, content=jpeg("red")).status_code == 204
    )
    photo = client.get(photo_path, headers=headers)
    assert photo.headers["content-type"] == "image/webp"
    assert photo.headers["cache-control"] == "no-store"
    with Image.open(BytesIO(photo.content)) as image:
        assert image.size == (256, 256)
        assert not image.getexif()
    assert identity.profile_photo(member["id"]) == photo.content
    assert client.get(photo_path, headers=owner_headers).status_code == 204
    assert (
        client.put(photo_path, headers=headers, content=jpeg("blue")).status_code == 204
    )
    assert client.get(photo_path, headers=headers).content != photo.content
    assert client.delete(photo_path, headers=headers).status_code == 204
    assert client.get(photo_path, headers=headers).status_code == 204


def test_admin_access_lifecycle_and_audit(workspace):
    client, identity, owner, member = workspace
    owner_headers = sign_in(client, owner["email"])
    member_headers = sign_in(client, member["email"])
    accounts = f"{ADMIN}/accounts"
    target = f"{accounts}/{member['id']}"
    for path in (accounts, f"{ADMIN}/overview", f"{ADMIN}/activity"):
        assert client.get(path).status_code == 401
        assert client.get(path, headers=member_headers).status_code == 403
    assert (
        client.patch(
            target, headers=member_headers, json={"action": "promote"}
        ).status_code
        == 403
    )
    assert (
        client.patch(
            f"{accounts}/{owner['id']}",
            headers=owner_headers,
            json={"action": "suspend"},
        ).status_code
        == 409
    )
    assert (
        client.patch(
            f"{accounts}/missing", headers=owner_headers, json={"action": "suspend"}
        ).status_code
        == 404
    )

    all_accounts = client.get(accounts, headers=owner_headers, params={"limit": 1})
    assert all_accounts.json()["hasMore"]
    assert all_accounts.headers["cache-control"] == "no-store"
    match = client.get(
        accounts, headers=owner_headers, params={"search": "NEW@EXAMPLE.TEST"}
    ).json()["accounts"]
    assert len(match) == 1 and match[0]["id"] == member["id"]
    assert set(match[0]) == {"id", "name", "email", "disabled", "role", "createdAt"}
    assert (
        client.get(accounts, headers=owner_headers, params={"search": "%"}).json()[
            "accounts"
        ]
        == []
    )

    for action in ("promote", "demote", "suspend", "reactivate"):
        assert (
            client.patch(
                target, headers=owner_headers, json={"action": action}
            ).status_code
            == 204
        )
        assert client.get(f"{IDENTITY}/me", headers=member_headers).status_code == 401
        if action == "suspend":
            response = client.post(
                f"{IDENTITY}/login",
                json={"email": member["email"], "password": PASSWORD},
            )
            assert response.status_code == 401
        else:
            member_headers = sign_in(client, member["email"])
            assert client.get(accounts, headers=member_headers).status_code == (
                200 if action == "promote" else 403
            )
    assert (
        client.patch(
            target, headers=owner_headers, json={"action": "reactivate"}
        ).status_code
        == 204
    )

    audit = [
        event
        for event in client.get(f"{ADMIN}/activity", headers=owner_headers).json()[
            "events"
        ]
        if event["action"] != "admin.login"
    ]
    assert [event["action"] for event in audit] == [
        "admin.reactivate",
        "admin.suspend",
        "admin.demote",
        "admin.promote",
    ]
    assert all(
        event["actor"] == owner["email"] and event["target"] == member["email"]
        for event in audit
    )
    TaskOrchestrator(identity.store).create("fixture", {}, user_id=member["id"])
    overview = client.get(f"{ADMIN}/overview", headers=owner_headers).json()
    assert overview["accounts"] == {"total": 2, "admins": 1, "suspended": 0}
    assert overview["tasks"] == [{"status": "queued", "total": 1}]


def test_shared_login_and_admin_session_management(workspace):
    client, identity, owner, member = workspace
    member_headers = sign_in(client, member["email"])
    for email, password in (
        (owner["email"], "wrong"),
        ("missing@example.test", PASSWORD),
    ):
        failure = client.post(
            f"{IDENTITY}/login", json={"email": email, "password": password}
        )
        assert failure.status_code == 401
        assert failure.json()["error"]["message"] == "Invalid email or password"
    assert (
        identity.store.fetchone("SELECT COUNT(*) AS count FROM sessions")["count"] == 1
    )

    login = client.post(
        f"{IDENTITY}/login", json={"email": owner["email"], "password": PASSWORD}
    )
    assert login.status_code == 200 and login.headers["cache-control"] == "no-store"
    headers = {"Authorization": f"Bearer {login.json()['token']}"}
    path = f"{ADMIN}/sessions"
    assert client.get(path, headers=member_headers).status_code == 403
    assert client.get(path).status_code == 401
    rows = {
        item["email"]: item
        for item in client.get(path, headers=headers).json()["sessions"]
    }
    session = rows[member["email"]]
    assert set(session) == {
        "id",
        "userId",
        "email",
        "createdAt",
        "lastSeenAt",
        "expiresAt",
    }
    assert client.post(f"{ADMIN}/login", headers=headers).status_code == 404
    assert (
        client.delete(f"{path}/{session['id']}", headers=member_headers).status_code
        == 403
    )
    assert (
        client.delete(
            f"{path}/{rows[owner['email']]['id']}", headers=headers
        ).status_code
        == 409
    )
    second_session = sign_in(client, member["email"])
    for _ in range(2):
        assert (
            client.delete(f"{path}/{session['id']}", headers=headers).status_code == 204
        )
    assert client.get(f"{IDENTITY}/me", headers=member_headers).status_code == 401
    assert client.get(f"{IDENTITY}/me", headers=second_session).status_code == 200
    assert (
        client.get(f"{ADMIN}/overview", headers=headers).json()["activeSessions"] == 2
    )
    events = client.get(f"{ADMIN}/activity", headers=headers).json()["events"]
    assert [event["action"] for event in events] == [
        "admin.revoke_session",
        "admin.login",
    ]
    assert events[0]["target"] == member["email"]


def test_admin_task_monitor_filters_and_excludes_payloads(workspace):
    client, identity, owner, member = workspace
    owner_headers = sign_in(client, owner["email"])
    member_headers = sign_in(client, member["email"])
    tasks = TaskOrchestrator(identity.store)
    tasks.create("chat", {"message": "private task input"}, user_id=member["id"])
    failed = tasks.create(
        "cowork_agent", {"instructions": "private task input"}, user_id=owner["id"]
    )
    tasks.transition(failed["id"], "running")
    tasks.transition(failed["id"], "failed", error={"message": "private task error"})
    path = f"{ADMIN}/tasks"
    assert client.get(path, headers=member_headers).status_code == 403
    assert (
        client.get(
            path, headers=owner_headers, params={"status": "unknown"}
        ).status_code
        == 422
    )
    assert client.get(path, headers=owner_headers, params={"limit": 1}).json()[
        "hasMore"
    ]
    response = client.get(path, headers=owner_headers, params={"status": "failed"})
    [task] = response.json()["tasks"]
    assert task["id"] == failed["id"]
    assert task["owner"] == owner["email"]
    assert set(task) == {
        "id",
        "kind",
        "status",
        "progress",
        "owner",
        "createdAt",
        "updatedAt",
    }
    assert "private task" not in response.text


def test_admin_database_monitor_is_private_and_read_only(
    workspace, tmp_path, monkeypatch
):
    from dabba.api import conversations_endpoints

    client, identity, owner, member = workspace
    owner_headers = sign_in(client, owner["email"])
    member_headers = sign_in(client, member["email"])
    chat_path = tmp_path / "conversations.db"
    monkeypatch.setattr(conversations_endpoints, "DB_PATH", chat_path)

    path = f"{ADMIN}/database"
    assert client.get(path).status_code == 401
    assert client.get(path, headers=member_headers).status_code == 403
    response = client.get(path, headers=owner_headers)
    assert response.headers["cache-control"] == "no-store"
    snapshot = response.json()
    assert snapshot["status"] == "healthy" and snapshot["engine"] == "sqlite"
    platform, conversations = snapshot["databases"]
    assert platform["status"] == "healthy"
    assert platform["journalMode"] == "wal"
    assert platform["sizeBytes"] == identity.store.path.stat().st_size
    assert snapshot["storage"]["totalBytes"] > 0
    assert conversations["status"] == "not_initialized"
    assert not chat_path.exists()

    conn = sqlite3.connect(chat_path)
    with conn:
        conn.execute("CREATE TABLE conversations (id TEXT PRIMARY KEY)")
    conn.close()
    initialized = client.get(path, headers=owner_headers).json()["databases"][1]
    assert initialized["status"] == "healthy" and initialized["sizeBytes"] > 0

    chat_path.write_bytes(b"fixture that is not a SQLite database")
    degraded = client.get(path, headers=owner_headers)
    assert degraded.json()["status"] == "degraded"
    assert degraded.json()["databases"][1]["status"] == "unavailable"
    assert chat_path.name not in degraded.text
    assert "fixture that is not" not in degraded.text


def test_admin_operations_reports_database_and_backend_without_counting_polls(
    workspace,
):
    client, _, owner, member = workspace
    owner_headers = sign_in(client, owner["email"])
    member_headers = sign_in(client, member["email"])
    path = f"{ADMIN}/operations"
    assert client.get(path).status_code == 401
    assert client.get(path, headers=member_headers).status_code == 403

    @client.app.get("/v1/fixture-error")
    def fixture_error():
        raise RuntimeError("private fixture data")

    transport = TestClient(client.app, raise_server_exceptions=False)
    assert transport.get("/v1/fixture-error", headers=owner_headers).status_code == 500
    response = client.get(path, headers=owner_headers)
    assert (
        response.status_code == 200 and response.headers["cache-control"] == "no-store"
    )
    snapshot = response.json()
    assert snapshot["database"]["engine"] == "sqlite"
    backend = snapshot["backend"]
    assert backend["version"] == client.app.version
    assert backend["requests"] == 3
    assert backend["serverErrors"] == 1
    assert backend["averageResponseMs"] >= 0
    assert "private fixture data" not in response.text
    client.get(f"{ADMIN}/database", headers=owner_headers)
    repeated = client.get(path, headers=owner_headers).json()["backend"]
    assert repeated["requests"] == backend["requests"]


def test_admin_workspace_modules_report_safe_metadata(workspace):
    client, identity, owner, member = workspace
    with identity.store.transaction() as conn:
        conn.execute(
            """INSERT INTO provider_health (provider, model, state, last_error_message, updated_at)
               VALUES ('fixture-provider', 'fixture-model', 'closed', 'private diagnostic', 1)"""
        )
        conn.execute(
            """INSERT INTO scheduled_skills
               (id, user_id, name, skill_name, instructions, cadence, time_zone, created_at, updated_at)
               VALUES ('job', ?, 'Weekly status', 'Report', 'private instructions', 'weekly', 'Asia/Kolkata', 1, 1)""",
            (owner["id"],),
        )
    with client:
        headers = sign_in(client, owner["email"])
        member_headers = sign_in(client, member["email"])
        for module in ("providers", "schedules", "health"):
            assert (
                client.get(f"{ADMIN}/{module}", headers=member_headers).status_code
                == 403
            )
        providers = client.get(f"{ADMIN}/providers", headers=headers)
        assert providers.json()["providers"][0]["model"] == "fixture-model"
        assert "private diagnostic" not in providers.text
        schedules = client.get(f"{ADMIN}/schedules", headers=headers)
        assert schedules.json()["schedules"][0]["timeZone"] == "Asia/Kolkata"
        assert "private instructions" not in schedules.text
        health = client.get(f"{ADMIN}/health", headers=headers).json()
        assert health["database"]["status"] == "healthy"
        assert health["scheduler"]["status"] in {"starting", "running"}


def test_local_demo_sign_in_is_isolated_and_read_only(tmp_path, monkeypatch):
    from dabba.api.admin_demo import create_demo_app, DEMO_EMAIL, DEMO_PASSWORD

    monkeypatch.setenv("DABBA_DATA_DIR", str(tmp_path))
    monkeypatch.delenv("DATABASE_URL", raising=False)
    monkeypatch.setattr(core, "_default_store", None)
    with pytest.raises(ValueError):
        IdentityService.hash_password(DEMO_PASSWORD)
    with TestClient(create_demo_app(tmp_path), base_url="http://127.0.0.1") as client:
        login = client.post(
            f"{IDENTITY}/login", json={"email": DEMO_EMAIL, "password": DEMO_PASSWORD}
        )
        assert login.status_code == 200 and login.json()["user"]["role"] == "admin"
        headers = {"Authorization": f"Bearer {login.json()['token']}"}
        assert client.get(f"{ADMIN}/health", headers=headers).status_code == 200
        assert (
            client.get(
                f"{ADMIN}/overview", headers={**headers, "Host": "example.test"}
            ).status_code
            == 400
        )
        assert client.post("/v1/code/execute", headers=headers).status_code == 403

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
    response = client.post(f"{IDENTITY}/login", json={"email": email, "password": PASSWORD})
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
    assert user["bio"] == user["avatarColor"] == user["jobTitle"] == user["location"] == ""


def test_profile_details_and_private_photo(workspace):
    client, identity, owner, member = workspace
    headers = sign_in(client, member["email"])
    owner_headers = sign_in(client, owner["email"])
    profile_path = f"{IDENTITY}/me"
    photo_path = f"{profile_path}/photo"
    profile = {"name": "Member", "bio": "", "jobTitle": " Engineer ", "location": "Bengaluru", "avatarColor": "blue"}

    updated = client.patch(profile_path, headers=headers, json=profile).json()
    assert updated["jobTitle"] == "Engineer"
    assert updated["location"] == "Bengaluru"
    assert updated["avatarColor"] == "blue"
    assert client.patch(profile_path, headers=headers, json={**profile, "avatarColor": "#123456"}).status_code == 400
    assert client.patch(profile_path, headers=headers, json={"name": "Member", "bio": "Hello"}).json()["location"] == "Bengaluru"
    assert client.get(photo_path).status_code == 401
    assert client.get(photo_path, headers=headers).status_code == 204
    assert client.put(photo_path, headers=headers, content=b"<svg/>").status_code == 400
    assert client.put(photo_path, headers=headers, content=b"a" * (5 * 1024 * 1024 + 1)).status_code == 413

    def jpeg(color):
        image = Image.new("RGB", (410, 200), color)
        metadata = image.getexif()
        metadata[270] = "private metadata"
        stream = BytesIO()
        image.save(stream, format="JPEG", exif=metadata)
        return stream.getvalue()

    assert client.put(photo_path, headers=headers, content=jpeg("red")).status_code == 204
    photo = client.get(photo_path, headers=headers)
    assert photo.headers["content-type"] == "image/webp"
    assert photo.headers["cache-control"] == "no-store"
    with Image.open(BytesIO(photo.content)) as image:
        assert image.size == (256, 256)
        assert not image.getexif()
    assert identity.profile_photo(member["id"]) == photo.content
    assert client.get(photo_path, headers=owner_headers).status_code == 204
    assert client.put(photo_path, headers=headers, content=jpeg("blue")).status_code == 204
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
    assert client.patch(target, headers=member_headers, json={"action": "promote"}).status_code == 403
    assert client.patch(f"{accounts}/{owner['id']}", headers=owner_headers, json={"action": "suspend"}).status_code == 409
    assert client.patch(f"{accounts}/missing", headers=owner_headers, json={"action": "suspend"}).status_code == 404

    all_accounts = client.get(accounts, headers=owner_headers, params={"limit": 1})
    assert all_accounts.json()["hasMore"]
    assert all_accounts.headers["cache-control"] == "no-store"
    match = client.get(accounts, headers=owner_headers, params={"search": "NEW@EXAMPLE.TEST"}).json()["accounts"]
    assert len(match) == 1 and match[0]["id"] == member["id"]
    assert set(match[0]) == {"id", "name", "email", "disabled", "role", "createdAt"}
    assert client.get(accounts, headers=owner_headers, params={"search": "%"}).json()["accounts"] == []

    for action in ("promote", "demote", "suspend", "reactivate"):
        assert client.patch(target, headers=owner_headers, json={"action": action}).status_code == 204
        assert client.get(f"{IDENTITY}/me", headers=member_headers).status_code == 401
        if action == "suspend":
            response = client.post(f"{IDENTITY}/login", json={"email": member["email"], "password": PASSWORD})
            assert response.status_code == 401
        else:
            member_headers = sign_in(client, member["email"])
            assert client.get(accounts, headers=member_headers).status_code == (200 if action == "promote" else 403)
    assert client.patch(target, headers=owner_headers, json={"action": "reactivate"}).status_code == 204

    audit = client.get(f"{ADMIN}/activity", headers=owner_headers).json()["events"]
    assert [event["action"] for event in audit] == ["admin.reactivate", "admin.suspend", "admin.demote", "admin.promote"]
    assert all(event["actor"] == owner["email"] and event["target"] == member["email"] for event in audit)
    TaskOrchestrator(identity.store).create("fixture", {}, user_id=member["id"])
    overview = client.get(f"{ADMIN}/overview", headers=owner_headers).json()
    assert overview["accounts"] == {"total": 2, "admins": 1, "suspended": 0}
    assert overview["tasks"] == [{"status": "queued", "total": 1}]

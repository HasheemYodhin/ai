"""Account administration backed by the platform store."""

from dabba.platform.core import PlatformStore, utc_ms


def overview(store: PlatformStore) -> dict:
    accounts = store.fetchone(
        """SELECT COUNT(*) AS total,
                  COUNT(CASE WHEN disabled=0 AND role='admin' THEN 1 END) AS admins,
                  COUNT(CASE WHEN disabled<>0 THEN 1 END) AS suspended
           FROM users"""
    )
    tasks = store.fetchall(
        "SELECT status, COUNT(*) AS total FROM tasks GROUP BY status ORDER BY status"
    )
    return {"accounts": accounts, "tasks": tasks}


def list_accounts(store: PlatformStore, search: str, offset: int, limit: int) -> dict:
    escaped = search.strip().lower().replace("!", "!!").replace("%", "!%").replace("_", "!_")
    pattern = f"%{escaped}%"
    rows = store.fetchall(
        """SELECT id, email, name, role, disabled, created_at AS "createdAt"
           FROM users WHERE LOWER(name) LIKE ? ESCAPE '!' OR LOWER(email) LIKE ? ESCAPE '!'
           ORDER BY created_at DESC, id LIMIT ? OFFSET ?""",
        (pattern, pattern, limit + 1, offset),
    )
    for row in rows:
        row["disabled"] = bool(row["disabled"])
    return {"accounts": rows[:limit], "hasMore": len(rows) > limit}


def list_activity(store: PlatformStore, offset: int, limit: int) -> dict:
    rows = store.fetchall(
        """SELECT a.id, a.action, actor.email AS actor, target.email AS target,
                  a.created_at AS "createdAt"
           FROM audit_logs a
           LEFT JOIN users actor ON a.user_id=actor.id
           LEFT JOIN users target ON a.resource=target.id
           WHERE a.action IN ('admin.promote', 'admin.demote', 'admin.suspend', 'admin.reactivate')
           ORDER BY a.created_at DESC, a.id DESC LIMIT ? OFFSET ?""",
        (limit + 1, offset),
    )
    return {"events": rows[:limit], "hasMore": len(rows) > limit}


def change_access(
    store: PlatformStore, actor_id: str, target_id: str, action: str,
) -> None:
    if actor_id == target_id:
        raise ValueError("Your own access cannot be changed here")
    with store.transaction() as conn:
        # Recheck the actor under the write lock so a concurrent suspension or
        # demotion cannot leave the installation with no active administrator.
        if not conn.execute(
            "SELECT id FROM users WHERE id=? AND role='admin' AND disabled=0", (actor_id,)
        ).fetchone():
            raise PermissionError("Administrator access is required")
        target = conn.execute("SELECT role, disabled FROM users WHERE id=?", (target_id,)).fetchone()
        if target is None:
            raise KeyError(target_id)
        role = {"promote": "admin", "demote": "member"}.get(action, target["role"])
        disabled = {"suspend": 1, "reactivate": 0}.get(action, target["disabled"])
        if role == target["role"] and disabled == target["disabled"]:
            return
        now = utc_ms()
        conn.execute(
            "UPDATE users SET role=?, disabled=?, updated_at=? WHERE id=?",
            (role, disabled, now, target_id),
        )
        conn.execute(
            "UPDATE sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL",
            (now, target_id),
        )
        conn.execute(
            """INSERT INTO audit_logs (user_id, action, resource, outcome, details_json, created_at)
               VALUES (?, ?, ?, 'success', '{}', ?)""",
            (actor_id, f"admin.{action}", target_id, now),
        )

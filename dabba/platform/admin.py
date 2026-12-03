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
    sessions = store.fetchone(
        """SELECT COUNT(*) AS total FROM sessions s JOIN users u ON u.id=s.user_id
           WHERE s.revoked_at IS NULL AND s.expires_at>? AND u.disabled=0""",
        (utc_ms(),),
    )
    return {"accounts": accounts, "tasks": tasks, "activeSessions": sessions["total"]}


def list_accounts(store: PlatformStore, search: str, offset: int, limit: int) -> dict:
    escaped = (
        search.strip().lower().replace("!", "!!").replace("%", "!%").replace("_", "!_")
    )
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
           WHERE a.outcome='success' AND a.action IN (
               'admin.promote', 'admin.demote', 'admin.suspend', 'admin.reactivate',
               'admin.revoke_session', 'admin.login')
           ORDER BY a.created_at DESC, a.id DESC LIMIT ? OFFSET ?""",
        (limit + 1, offset),
    )
    return {"events": rows[:limit], "hasMore": len(rows) > limit}


def list_sessions(store: PlatformStore, offset: int, limit: int) -> dict:
    rows = store.fetchall(
        """SELECT s.id, s.user_id AS "userId", u.email, s.created_at AS "createdAt",
                  s.last_seen_at AS "lastSeenAt", s.expires_at AS "expiresAt"
           FROM sessions s JOIN users u ON u.id=s.user_id
           WHERE s.revoked_at IS NULL AND s.expires_at>? AND u.disabled=0
           ORDER BY s.last_seen_at DESC, s.id LIMIT ? OFFSET ?""",
        (utc_ms(), limit + 1, offset),
    )
    return {"sessions": rows[:limit], "hasMore": len(rows) > limit}


def list_tasks(store: PlatformStore, status: str, offset: int, limit: int) -> dict:
    rows = store.fetchall(
        """SELECT t.id, t.kind, t.status, t.progress, u.email AS owner,
                  t.created_at AS "createdAt", t.updated_at AS "updatedAt"
           FROM tasks t LEFT JOIN users u ON u.id=t.user_id
           WHERE (?='' OR t.status=?)
           ORDER BY t.updated_at DESC, t.id LIMIT ? OFFSET ?""",
        (status, status, limit + 1, offset),
    )
    return {"tasks": rows[:limit], "hasMore": len(rows) > limit}


def list_providers(store: PlatformStore, offset: int, limit: int) -> dict:
    rows = store.fetchall(
        """SELECT provider, model, state, successes, failures, latency_ms AS "latencyMs",
                  blocked_until AS "blockedUntil", updated_at AS "updatedAt"
           FROM provider_health ORDER BY updated_at DESC, provider, model
           LIMIT ? OFFSET ?""",
        (limit + 1, offset),
    )
    return {"providers": rows[:limit], "hasMore": len(rows) > limit}


def list_schedules(store: PlatformStore, offset: int, limit: int) -> dict:
    rows = store.fetchall(
        """SELECT s.id, s.kind, s.name, u.email AS owner, s.cadence, s.time_zone AS "timeZone",
                  s.enabled, s.next_run_at AS "nextRunAt", s.last_run_at AS "lastRunAt",
                  s.last_status AS "lastStatus"
           FROM (
               SELECT id, 'skill' AS kind, name, user_id, cadence, time_zone, enabled,
                      next_run_at, last_run_at, last_status FROM scheduled_skills
               UNION ALL
               SELECT c.id, 'cowork', i.title, c.user_id, c.cadence, 'UTC', c.enabled,
                      c.next_run_at, c.last_run_at, c.last_status
               FROM cowork_schedules c JOIN cowork_items i ON i.id=c.item_id
           ) s LEFT JOIN users u ON u.id=s.user_id
           ORDER BY s.enabled DESC, CASE WHEN s.next_run_at IS NULL THEN 1 ELSE 0 END,
                    s.next_run_at, s.kind, s.id LIMIT ? OFFSET ?""",
        (limit + 1, offset),
    )
    for row in rows:
        row["enabled"] = bool(row["enabled"])
    return {"schedules": rows[:limit], "hasMore": len(rows) > limit}


def require_active_admin(conn, actor_id: str) -> None:
    if not conn.execute(
        "SELECT id FROM users WHERE id=? AND role='admin' AND disabled=0", (actor_id,)
    ).fetchone():
        raise PermissionError("Administrator access is required")


def record_change(conn, actor_id: str, target_id: str, action: str, now: int) -> None:
    conn.execute(
        """INSERT INTO audit_logs (user_id, action, resource, outcome, details_json, created_at)
           VALUES (?, ?, ?, 'success', '{}', ?)""",
        (actor_id, action, target_id, now),
    )


def revoke_session(store: PlatformStore, actor_id: str, session_id: str) -> None:
    with store.transaction() as conn:
        require_active_admin(conn, actor_id)
        session = conn.execute(
            "SELECT user_id FROM sessions WHERE id=?", (session_id,)
        ).fetchone()
        if session is None:
            raise KeyError(session_id)
        if session["user_id"] == actor_id:
            raise ValueError("Use Sign out to end your own session")
        now = utc_ms()
        updated = conn.execute(
            "UPDATE sessions SET revoked_at=? WHERE id=? AND revoked_at IS NULL AND expires_at>?",
            (now, session_id, now),
        )
        if updated.rowcount:
            record_change(
                conn, actor_id, session["user_id"], "admin.revoke_session", now
            )


def change_access(
    store: PlatformStore,
    actor_id: str,
    target_id: str,
    action: str,
) -> None:
    if actor_id == target_id:
        raise ValueError("Your own access cannot be changed here")
    with store.transaction() as conn:
        # Recheck the actor under the write lock so a concurrent suspension or
        # demotion cannot leave the installation with no active administrator.
        require_active_admin(conn, actor_id)
        target = conn.execute(
            "SELECT role, disabled FROM users WHERE id=?", (target_id,)
        ).fetchone()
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
        record_change(conn, actor_id, target_id, f"admin.{action}", now)

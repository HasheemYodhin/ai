"""Start an isolated, loopback-only administrator demo."""

import argparse
import os
import secrets
from pathlib import Path
from tempfile import TemporaryDirectory

from starlette.middleware.trustedhost import TrustedHostMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse


DEMO_EMAIL = "admin@gmail.com"
DEMO_PASSWORD = "admin"


def create_demo_app(data_dir: Path):
    from dabba.api.server import ModelEngine, create_app
    from dabba.config.api_config import ApiConfig
    from dabba.platform.core import utc_ms
    from dabba.platform.services import IdentityService

    identity = IdentityService()
    if (
        identity.store.postgres_url
        or identity.store.path.parent.resolve() != data_dir.resolve()
        or identity.store.fetchone("SELECT id FROM users LIMIT 1")
    ):
        raise RuntimeError("The admin demo requires an empty, isolated SQLite store")
    account = identity.signup("Demo Admin", DEMO_EMAIL, secrets.token_urlsafe(24))
    now = utc_ms()
    with identity.store.transaction() as conn:
        conn.execute(
            "UPDATE users SET password_hash=? WHERE id=?",
            (identity._encode_password(DEMO_PASSWORD), account["id"]),
        )
        conn.execute(
            """INSERT INTO provider_health (provider, model, state, successes, failures, latency_ms, updated_at)
               VALUES ('demo', 'Example model', 'healthy', 12, 1, 120, ?)""",
            (now,),
        )
        conn.execute(
            """INSERT INTO scheduled_skills (id, user_id, name, skill_name, instructions,
                   cadence, time_zone, enabled, created_at, updated_at)
               VALUES ('demo-weekly', ?, 'Example weekly report', 'Report', 'Sample notes',
                       'weekly', 'UTC', 0, ?, ?)""",
            (account["id"], now, now),
        )
    app = create_app(
        config=ApiConfig(cors_origins=[]),
        model_engine=ModelEngine(model_path="rule_based"),
    )

    @app.middleware("http")
    async def restrict_demo(request: Request, call_next):
        path = request.scope["path"].rstrip("/")
        if path.startswith("/v1/"):
            origin = request.headers.get("origin")
            if origin and origin != f"http://{request.headers.get('host')}":
                return JSONResponse(
                    {"detail": "Open the local demo directly"}, status_code=403
                )
            allowed = (
                request.method == "GET"
                and (
                    path.startswith("/v1/platform/admin/")
                    or path
                    in {
                        "/v1/platform/identity/me",
                        "/v1/platform/identity/me/photo",
                    }
                )
            ) or (
                request.method == "POST"
                and path
                in {"/v1/platform/identity/login", "/v1/platform/identity/logout"}
            )
            if not allowed:
                return JSONResponse(
                    {"detail": "The local demo allows read-only admin access"},
                    status_code=403,
                )
        return await call_next(request)

    app.add_middleware(TrustedHostMiddleware, allowed_hosts=["localhost", "127.0.0.1"])
    return app


def main():
    import uvicorn

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8089)
    parser.add_argument("--frontend-dir", type=Path, default=Path("frontend/dist"))
    args = parser.parse_args()
    frontend = args.frontend_dir.resolve()
    if not (frontend / "index.html").is_file():
        parser.error(
            "Build the frontend or pass a directory containing its built index.html"
        )
    with TemporaryDirectory(prefix="dabba-admin-demo-") as data_dir:
        os.environ.pop("DATABASE_URL", None)
        os.environ["DABBA_DATA_DIR"] = data_dir
        os.environ["DABBA_FRONTEND_DIR"] = str(frontend)
        app = create_demo_app(Path(data_dir))
        uvicorn.run(app, host="127.0.0.1", port=args.port, proxy_headers=False)


if __name__ == "__main__":
    main()

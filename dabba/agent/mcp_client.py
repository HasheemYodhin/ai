"""
Real Model Context Protocol (MCP) client for the dabba agent.

`dabba.agent.mcp_handler.McpHandler` is NOT this — it's an in-house
<tool_call> JSON parser used to drive dabba's own built-in tools, named
after MCP but never actually speaking the protocol or talking to any
external server. This module is the real thing: it connects to
externally-configured MCP servers (stdio subprocesses, e.g.
`npx @modelcontextprotocol/server-filesystem`) using the official `mcp`
SDK, and exposes each server's tools through the same ToolRegistry that
file_write/shell_exec/etc. are registered on.

Connections are long-lived — an MCP session is a JSON-RPC conversation
over a subprocess's stdin/stdout, so it must stay open for the process's
lifetime rather than being reconnected per call. dabba's callers run a
mix of short-lived `asyncio.new_event_loop()` wrappers (CLI) and one
long-lived uvicorn loop (API server), so instead of binding connections
to whichever loop happens to be active when they're created, this runs
its own dedicated background thread with a persistent event loop and
exposes synchronous methods (`connect`, `call_tool`) that submit work to
that loop. Each connection owns its startup and teardown in one async task.
"""

from __future__ import annotations

import asyncio
import concurrent.futures
import hashlib
import json
import logging
import os
import queue
import re
import shutil
import tempfile
import sys
import threading
from contextlib import AsyncExitStack
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Optional

from dabba.agent.tool_schema import ToolDefinition, ToolParameter
from dabba.utils.logging import get_logger
from dabba.utils.paths import get_dabba_config_dir

logger = get_logger("dabba.agent.mcp_client")


def _strip_protocol_traceback(record: logging.LogRecord) -> bool:
    # SDK validation tracebacks can include the raw child stdout line.
    record.exc_info = None
    record.exc_text = None
    return True


logging.getLogger("mcp.client.stdio").addFilter(_strip_protocol_traceback)

# Same on-disk location convention as dabba/cli/permissions.py's PERMISSIONS_FILE.
MCP_CONFIG_PATH = get_dabba_config_dir() / "mcp_servers.json"
MCP_CALL_TIMEOUT_SECONDS = 60
MCP_CONNECT_TIMEOUT_SECONDS = 32
MCP_DISCOVERY_TIMEOUT_SECONDS = 7
MCP_STARTUP_ERRORS = {
    "launch": "Could not launch the connector. Check that the command is installed and executable on the Dabba server.",
    "initialize": "The connector exited or did not complete MCP initialization. Check its command, arguments, and credential configuration, then retry.",
    "discovery": "MCP initialized, but tool discovery failed. Retry or check the connector configuration.",
    "authentication": "The provider rejected the credential or its permissions. Check account access and replace the credential if needed.",
    "ping": "The MCP session did not respond. Reconnect to start a new session.",
}


@dataclass
class McpServerConfig:
    """One entry from mcp_servers.json — a stdio-launched MCP server."""

    name: str
    command: str
    args: List[str] = field(default_factory=list)
    env: Dict[str, str] = field(default_factory=dict)


def _connector_args(command: str, args: List[str]) -> List[str]:
    if (
        command in {"npx", "npx.cmd"}
        and args[:2] == ["-y", "mcp-remote"]
        and len(args) > 2
    ):
        args[2] = {
            "https://mcp.atlassian.com/v1/sse": "https://mcp.atlassian.com/v1/mcp",
            "https://mcp.linear.app/sse": "https://mcp.linear.app/mcp",
            "http://127.0.0.1:3845/sse": "http://127.0.0.1:3845/mcp",
        }.get(args[2], args[2])
    return args


def load_mcp_config(path: Optional[Path] = None) -> Dict[str, McpServerConfig]:
    """
    Load MCP server definitions from a Claude-Desktop-style config file:

        {"mcpServers": {"filesystem": {"command": "npx",
                                        "args": ["-y", "@modelcontextprotocol/server-filesystem", "/tmp"],
                                        "env": {}}}}

    Args:
        path: Override config path (defaults to ~/.config/dabba/mcp_servers.json).

    Returns:
        Dict of server name -> McpServerConfig. Empty (not an error) if the
        file doesn't exist — MCP servers are opt-in.
    """
    cfg_path = path or MCP_CONFIG_PATH
    if not cfg_path.exists():
        return {}
    try:
        raw = json.loads(cfg_path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        logger.warning("Failed to read MCP config %s: %s", cfg_path, exc)
        return {}

    servers: Dict[str, McpServerConfig] = {}
    for name, spec in (raw.get("mcpServers") or {}).items():
        if not isinstance(spec, dict) or not spec.get("command"):
            logger.warning("Skipping MCP server '%s': missing 'command'", name)
            continue
        servers[name] = McpServerConfig(
            name=name,
            command=spec["command"],
            args=_connector_args(spec["command"], list(spec.get("args", []))),
            env=dict(spec.get("env", {})),
        )
    return servers


def save_mcp_config(
    servers: Dict[str, McpServerConfig], path: Optional[Path] = None
) -> None:
    """
    Write server definitions back to mcp_servers.json in the same shape
    load_mcp_config() reads. Shared by every place that lets a user edit
    the config (currently the TUI's /mcp modal and the VSCode extension,
    which writes the file directly in Node rather than through this
    function — keep the JSON shape in sync if either side changes it).

    Args:
        servers: The full set of server definitions to write (not a diff —
            callers load, mutate, then pass the whole dict back).
        path: Override config path (defaults to ~/.config/dabba/mcp_servers.json).
    """
    cfg_path = path or MCP_CONFIG_PATH
    cfg_path.parent.mkdir(parents=True, exist_ok=True)
    data = {
        "mcpServers": {
            name: {
                "command": cfg.command,
                "args": cfg.args,
                **({"env": cfg.env} if cfg.env else {}),
            }
            for name, cfg in servers.items()
        }
    }
    # NamedTemporaryFile creates a private file on POSIX. Replace atomically.
    with tempfile.NamedTemporaryFile(
        mode="w", encoding="utf-8", dir=cfg_path.parent, delete=False
    ) as handle:
        temporary = Path(handle.name)
        try:
            json.dump(data, handle, indent=2)
        except BaseException:
            handle.close()
            temporary.unlink(missing_ok=True)
            raise
    try:
        temporary.replace(cfg_path)
    finally:
        temporary.unlink(missing_ok=True)


def _json_schema_to_parameters(schema: Optional[Dict[str, Any]]) -> List[ToolParameter]:
    """Convert an MCP tool's JSON Schema inputSchema into dabba ToolParameters."""
    schema = schema or {}
    props = schema.get("properties", {}) or {}
    required = set(schema.get("required", []) or [])
    params: List[ToolParameter] = []
    for pname, pinfo in props.items():
        pinfo = pinfo or {}
        params.append(
            ToolParameter(
                name=pname,
                type=pinfo.get("type", "string"),
                description=pinfo.get("description", ""),
                required=pname in required,
                default=pinfo.get("default"),
            )
        )
    return params


class McpClientManager:
    """
    Owns connections to every configured MCP server for the life of the
    process, and exposes their tools as callables a ToolRegistry can
    register exactly like a built-in tool.

    Tool names are namespaced as "mcp__<server>__<tool>" so two servers
    (or a server and a built-in tool) exposing the same tool name can't
    collide in the registry.
    """

    def __init__(self) -> None:
        self._loop: Optional[asyncio.AbstractEventLoop] = None
        self._thread: Optional[threading.Thread] = None
        # A regular Queue is intentional here.  Some restricted runtimes do not
        # reliably wake an asyncio selector through call_soon_threadsafe(), which
        # previously left every MCP connection stuck during supervisor startup.
        self._queue: "queue.Queue[tuple[str, Any, concurrent.futures.Future[Any]]]" = (
            queue.Queue()
        )
        self._supervisor_started = False
        self._sessions: Dict[str, Any] = {}  # server name -> ClientSession
        self._connected_tools: Dict[str, Dict[str, Any]] = {}  # namespaced name -> info
        self._server_configs: Dict[
            str, McpServerConfig
        ] = {}  # server name -> McpServerConfig
        self._failures: Dict[str, str] = {}
        self._starting: set[str] = set()
        self._connections: Dict[str, asyncio.Task] = {}
        self._verified: Dict[str, str] = {}
        self._lock = threading.Lock()

    # -- background loop + supervisor task --------------------------------
    #
    # anyio requires the task that opens a stdio session to close it.
    # Keep one lifetime task per connection, so reconnect can close just that session.

    def _ensure_loop(self) -> asyncio.AbstractEventLoop:
        if self._loop is not None:
            return self._loop
        with self._lock:
            if self._loop is not None:
                return self._loop
            ready = threading.Event()
            loop_box: Dict[str, asyncio.AbstractEventLoop] = {}

            def _run() -> None:
                loop = asyncio.new_event_loop()
                asyncio.set_event_loop(loop)
                loop_box["loop"] = loop
                ready.set()
                loop.run_until_complete(self._supervisor_loop())
                loop.close()

            self._thread = threading.Thread(
                target=_run, name="dabba-mcp-loop", daemon=True
            )
            self._thread.start()
            ready.wait(timeout=5)
            self._loop = loop_box["loop"]
            return self._loop

    def _ensure_supervisor(self) -> asyncio.AbstractEventLoop:
        loop = self._ensure_loop()
        with self._lock:
            self._supervisor_started = True
        return loop

    async def _supervisor_loop(self) -> None:
        """Process requests on the manager loop. Each connection owns its cleanup."""
        try:
            while True:
                try:
                    kind, payload, result_future = self._queue.get_nowait()
                except queue.Empty:
                    # Polling keeps all MCP async work on this single owning
                    # task without depending on cross-thread selector wakeups.
                    await asyncio.sleep(0.01)
                    continue
                if kind == "shutdown":
                    result_future.set_result(None)
                    break
                try:
                    if kind == "connect":
                        configs, reconnect = payload
                        for name in list(self._connections):
                            if name == reconnect or self._server_configs.get(
                                name
                            ) != configs.get(name):
                                await self._close_connection(name)
                        self._failures = {
                            name: stage
                            for name, stage in self._failures.items()
                            if name in configs
                        }
                        checks = await asyncio.gather(
                            *(self._connect_one(cfg) for cfg in configs.values())
                        )
                        result = {
                            "connected": [
                                name
                                for name, failure in zip(configs, checks)
                                if failure is None
                            ],
                            "failed": {
                                name: failure
                                for name, failure in zip(configs, checks)
                                if failure is not None
                            },
                        }
                    elif kind == "call":
                        result = await self._do_call(payload)
                    elif kind == "ping":
                        session = self._sessions.get(payload)
                        if session is None:
                            raise ValueError("Connector is not connected.")
                        try:
                            result = await asyncio.wait_for(
                                session.send_ping(), timeout=5
                            )
                        except Exception:
                            self._failures[payload] = "ping"
                            raise RuntimeError(MCP_STARTUP_ERRORS["ping"]) from None
                        if self._failures.get(payload) == "ping":
                            self._failures.pop(payload, None)
                    else:
                        raise ValueError(f"Unknown supervisor request kind: {kind}")
                    result_future.set_result(result)
                except Exception as exc:
                    result_future.set_exception(exc)
        finally:
            for name in list(self._connections):
                await self._close_connection(name)

    def _submit(self, kind: str, payload: Any) -> "concurrent.futures.Future[Any]":
        self._ensure_supervisor()
        result_future: "concurrent.futures.Future[Any]" = concurrent.futures.Future()
        self._queue.put((kind, payload, result_future))
        return result_future

    # -- connecting --------------------------------------------------------

    def connect(
        self,
        configs: Optional[Dict[str, McpServerConfig]] = None,
        *,
        reconnect: Optional[str] = None,
    ) -> Dict[str, Any]:
        """
        Connect to every configured MCP server not already connected.

        Safe to call repeatedly (e.g. once per _get_registry() call) —
        healthy sessions are reused unless a reconnect is requested.

        Returns:
            {"connected": [server names], "failed": {server name: reason}}
        """
        configs = configs if configs is not None else load_mcp_config()
        if not configs and not self._sessions and not self._failures:
            return {"connected": [], "failed": {}}
        fut = self._submit("connect", (configs, reconnect))
        try:
            return fut.result(timeout=MCP_CONNECT_TIMEOUT_SECONDS)
        except Exception:
            message = "Connector startup has not completed. Refresh its status and retry if needed."
            logger.warning(message)
            return {
                "connected": [],
                "failed": {n: message for n in configs if n not in self._sessions},
            }

    async def _close_connection(self, name: str) -> None:
        task = self._connections.pop(name, None)
        self._sessions.pop(name, None)
        self._server_configs.pop(name, None)
        self._verified.pop(name, None)
        for key in list(self._connected_tools):
            if self._connected_tools[key]["server"] == name:
                del self._connected_tools[key]
        if task:
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)

    async def _hold_session(
        self, config: McpServerConfig, ready: asyncio.Future
    ) -> None:
        from mcp import ClientSession, StdioServerParameters
        from mcp.client.stdio import stdio_client

        stage = "launch"
        try:
            async with AsyncExitStack() as stack:
                # The child can emit credentials or upstream response bodies on stderr.
                stderr = stack.enter_context(open(os.devnull, "w"))
                command, args = config.command, config.args
                if (
                    command in {"uvx", "uvx.exe"}
                    and args[:1] == ["mcp-server-sqlite"]
                    and shutil.which("mcp-server-sqlite")
                ):
                    command, args = "mcp-server-sqlite", args[1:]
                env = dict(config.env)
                if connector_profile(config) == "linkedin":
                    command = sys.executable
                    for key in ("DABBA_DATA_DIR", "XDG_CONFIG_HOME"):
                        if key in os.environ:
                            env.setdefault(key, os.environ[key])
                params = StdioServerParameters(
                    command=command, args=args, env=env or None
                )
                read, write = await stack.enter_async_context(
                    stdio_client(params, errlog=stderr)
                )
                stage = "initialize"
                session = await stack.enter_async_context(ClientSession(read, write))
                await asyncio.wait_for(session.initialize(), timeout=10)
                ready.set_result((session, None))
                await asyncio.Future()
        except Exception:
            pass  # Only the stage is safe to report.
        finally:
            if not ready.done():
                ready.set_result((None, stage))
            if (
                self._connections.get(config.name) is asyncio.current_task()
                and config.name in self._sessions
            ):
                self._sessions.pop(config.name, None)
                self._failures[config.name] = "ping"

    async def _connect_one(self, cfg: McpServerConfig) -> Optional[str]:
        name = cfg.name
        if name in self._sessions and name not in self._failures:
            return None
        stage = "launch"
        self._starting.add(name)
        try:
            session = self._sessions.get(name)
            if session is None:
                await self._close_connection(name)
                ready = asyncio.get_running_loop().create_future()
                self._connections[name] = asyncio.create_task(
                    self._hold_session(cfg, ready)
                )
                self._server_configs[name] = cfg
                session, failed_stage = await asyncio.wait_for(
                    asyncio.shield(ready), timeout=22
                )
                if failed_stage:
                    stage = failed_stage
                    raise RuntimeError("MCP startup failed")
                self._sessions[name] = session
            stage = "discovery"
            tools_result = await asyncio.wait_for(
                session.list_tools(), timeout=MCP_DISCOVERY_TIMEOUT_SECONDS
            )
            for tool in tools_result.tools:
                self._connected_tools[mcp_tool_id(name, tool.name)] = {
                    "server": name,
                    "tool": tool.name,
                    "effect": tool_effect(
                        cfg, tool.name, getattr(tool, "annotations", None)
                    ),
                    "description": tool.description or "",
                    "input_schema": tool.inputSchema or {},
                }
            self._failures.pop(name, None)
            logger.info(
                "MCP initialization and discovery completed with %d tools",
                len(tools_result.tools),
            )
            return None
        except Exception:
            if name not in self._sessions:
                await self._close_connection(name)
            self._failures[name] = stage
            logger.warning("MCP startup failed during %s", stage)
            return MCP_STARTUP_ERRORS[stage]
        finally:
            self._starting.discard(name)

    # -- calling tools -----------------------------------------------------

    def call_tool(self, namespaced_name: str, arguments: Dict[str, Any]) -> Any:
        """
        Execute one MCP tool call and block until the result comes back.

        Args:
            namespaced_name: The "mcp__<server>__<tool>" name this manager
                registered the tool under.
            arguments: Tool arguments, already validated against the
                registered ToolDefinition's parameters.

        Returns:
            The tool's output, flattened to text (or the raw content list
            if it isn't plain text).

        Raises:
            ValueError: Unknown tool name.
            RuntimeError: Server not connected, or the MCP call itself failed.
        """
        if namespaced_name not in self._connected_tools:
            raise ValueError(f"Unknown MCP tool: '{namespaced_name}'")
        fut = self._submit("call", (namespaced_name, arguments))
        return fut.result(timeout=MCP_CALL_TIMEOUT_SECONDS)

    async def _do_call(self, payload) -> Any:
        namespaced_name, arguments = payload
        info = self._connected_tools.get(namespaced_name)
        if info is None:
            raise ValueError(f"Unknown MCP tool: '{namespaced_name}'")
        session = self._sessions.get(info["server"])
        if session is None:
            raise RuntimeError(f"MCP server '{info['server']}' is not connected")
        try:
            result = await asyncio.wait_for(
                session.call_tool(info["tool"], arguments),
                timeout=MCP_CALL_TIMEOUT_SECONDS - 2,
            )
            output = self._format_call_result(result)
        except Exception as exc:
            if re.search(
                r"(?i)\b(401|403|unauthorized|forbidden|authentication_required|bad credentials)\b",
                str(exc),
            ):
                self._verified[info["server"]] = "rejected"
                raise RuntimeError(MCP_STARTUP_ERRORS["authentication"]) from None
            raise RuntimeError(
                "The connector tool did not complete successfully. Check the target and access before trying again."
            ) from None
        cfg = self._server_configs[info["server"]]
        return (
            redact_connector_text(output, cfg.env.values())
            if isinstance(output, str)
            else output
        )

    @staticmethod
    def _format_call_result(result: Any) -> Any:
        """Flatten an MCP CallToolResult's content blocks into text dabba's tool pipeline expects."""
        if getattr(result, "isError", False):
            texts = [getattr(c, "text", str(c)) for c in getattr(result, "content", [])]
            raise RuntimeError(
                "; ".join(t for t in texts if t) or "MCP tool call failed"
            )
        content = getattr(result, "content", None)
        if not content:
            return ""
        parts = [getattr(block, "text", None) or str(block) for block in content]
        return parts[0] if len(parts) == 1 else "\n".join(parts)

    # -- introspection -------------------------------------------------------

    def list_tools(self) -> Dict[str, Dict[str, Any]]:
        """Namespaced tool name -> {server, tool, description, input_schema}."""
        return dict(self._connected_tools)

    def ping(self, name: str) -> None:
        """Check an existing session without invoking a connector tool."""
        self._submit("ping", name).result(timeout=6)

    def record_verification(self, name: str, state: str) -> None:
        self._verified[name] = state

    def status(self) -> Dict[str, Any]:
        """Summary for display in /mcp — connected servers and their tool counts."""
        by_server: Dict[str, List[str]] = {}
        for info in self.list_tools().values():
            by_server.setdefault(info["server"], []).append(info["tool"])
        return {
            "servers": list(self._sessions.keys()),
            "tools_by_server": by_server,
            "failures": dict(self._failures),
            "starting": list(self._starting),
            "verification": dict(self._verified),
        }

    def close(self) -> None:
        """Tear down every server connection. Best-effort — used at process shutdown."""
        if self._loop is None:
            return
        if self._supervisor_started:
            fut = self._submit("shutdown", None)
            try:
                fut.result(timeout=10)
            except Exception:
                logger.warning("Error closing MCP connections")
        if self._thread is not None:
            self._thread.join(timeout=10)
        self._loop = None
        self._thread = None
        self._supervisor_started = False


def mcp_tool_id(connector: str, tool: str) -> str:
    def segment(value: str, limit: int) -> str:
        cleaned = re.sub(r"[^a-zA-Z0-9_-]", "-", value)
        if cleaned == value and len(value) <= limit:
            return value
        digest = hashlib.sha256(value.encode()).hexdigest()[:8]
        return f"{cleaned[: limit - 9]}-{digest}"

    return f"mcp__{segment(connector, 23)}__{segment(tool, 33)}"


def redact_connector_text(value: str, configured_values=()) -> str:
    for configured in configured_values:
        if configured and len(configured) >= 4:
            value = value.replace(configured, "[redacted]")
    return re.sub(
        r"(?i)\b(?:bearer\s+|github_pat_|gh[pousr]_|xox[baprs]-|secret_|ntn_)[\w.-]{5,}",
        "[redacted]",
        value,
    )


_MCP_EXCLUSION = re.compile(
    r"\bonly\b|\bexclusively\b|\b(?:do not|don['’]t|never)\s+(?:use|call|run|invoke|fall back)\b|\b(?:no|without)\s+(?:other tools|alternatives|fallbacks|web_search|rag_query)\b",
    re.IGNORECASE,
)
_MCP_REFERENCE = re.compile(r"\bmcp__[A-Za-z0-9_-]+__[A-Za-z0-9_-]+\b", re.IGNORECASE)
_MCP_POSITIVE = re.compile(
    r"\b(?:use|using|call|run|invoke|execute|with|only|exclusively)\b", re.IGNORECASE
)
_MCP_NEGATIVE = re.compile(
    r"\b(?:do not|don['’]t|never|not|without|avoid|exclude|no)\b", re.IGNORECASE
)


def exclusive_mcp_tool(prompt: str, tools: Dict[str, Dict[str, Any]]) -> Optional[str]:
    """Resolve an exclusive request. Empty string means it cannot be narrowed safely."""
    if not _MCP_EXCLUSION.search(prompt):
        return None
    refs = list(_MCP_REFERENCE.finditer(prompt))
    candidates: set[str] = set()
    known = {name.casefold(): name for name in tools}
    for match in refs:
        clause = re.split(r"[,.;!?\n]", prompt[: match.start()])[-1]
        if _MCP_POSITIVE.search(clause) and not _MCP_NEGATIVE.search(clause):
            value = match.group()
            candidates.add(known.get(value.casefold(), value))
    if refs:
        return next(iter(candidates)) if len(candidates) == 1 else ""

    alias_referenced = False
    for clause in re.split(r"[,.;!?\n]", prompt):
        for name, info in tools.items():
            if not re.search(
                rf"(?<!\w){re.escape(info['server'])}(?!\w)", clause, re.IGNORECASE
            ):
                continue
            for match in re.finditer(
                rf"(?<!\w){re.escape(info['tool'])}(?!\w)", clause, re.IGNORECASE
            ):
                alias_referenced = True
                before = clause[: match.start()]
                if _MCP_POSITIVE.search(before) and not _MCP_NEGATIVE.search(before):
                    candidates.add(name)
    if alias_referenced:
        return next(iter(candidates)) if len(candidates) == 1 else ""
    return None


def _invocation_fingerprint(name: str, arguments: Dict[str, Any]) -> str:
    encoded = json.dumps(
        [name, arguments], sort_keys=True, separators=(",", ":"), allow_nan=False
    )
    return hashlib.sha256(encoded.encode()).hexdigest()


class McpInvocationApprovals:
    """Turn-local grants for exact invocations, consumed at dispatch."""

    def __init__(self) -> None:
        self._grants: Dict[tuple[str, str], str] = {}
        self._used: set[tuple[str, str]] = set()

    def grant(self, name: str, call_id: str, fingerprint: str) -> None:
        key = (name, call_id)
        if call_id and key not in self._used:
            self._grants.setdefault(key, fingerprint)

    def consume(self, name: str, call_id: str, arguments: Dict[str, Any]) -> bool:
        key = (name, call_id)
        approved = self._grants.pop(key, None)
        if approved is None:
            return False
        self._used.add(key)
        try:
            return approved == _invocation_fingerprint(name, arguments)
        except (TypeError, ValueError):
            return False

    def revoke_pending(self) -> None:
        self._grants.clear()


def connector_action(
    name: str, arguments: Any, metadata: Optional[Dict[str, Any]] = None
) -> Dict[str, Any]:
    """Produce a safe approval target and a stable fingerprint for retries."""
    _, connector, tool = name.split("__", 2)
    if metadata:
        connector, tool = metadata["server"], metadata["tool"]
    args = arguments if isinstance(arguments, dict) else {}
    target = {}
    for key in (
        "owner",
        "repo",
        "repository",
        "branch",
        "path",
        "channel",
        "channel_id",
        "project",
        "project_id",
        "issue_number",
        "pull_number",
        "database",
        "table",
        "destination",
        "page_id",
        "record_id",
        "recipient",
        "bucket",
    ):
        value = args.get(key)
        if (
            isinstance(value, (str, int))
            and re.fullmatch(r"[\w./:@-]{1,160}", str(value))
            and "://" not in str(value)
        ):
            target[key] = (
                redact_connector_text(value) if isinstance(value, str) else value
            )
    fingerprint = _invocation_fingerprint(name, args)
    # Show every argument name, but only expose recognized, bounded target values.
    # In particular, repository search needs its query visible to the approver.
    preview: Dict[str, Any] = {}
    for key in args:
        safe_key = redact_connector_text(key)[:80]
        if key in target:
            preview[safe_key] = target[key]
        elif (
            key == "query"
            and tool == "search_repositories"
            and isinstance(args[key], str)
        ):
            query = redact_connector_text(args[key])
            query = re.sub(
                r"(?i)\b(?:authorization|token|password|secret|api[_-]?key)\s*[:=]\s*\S+",
                "[redacted]",
                query,
            )
            preview[safe_key] = " ".join(query.split())[:240]
        elif key in {"page", "perPage"} and type(args[key]) is int:
            preview[safe_key] = args[key]
        else:
            preview[safe_key] = "[hidden]"
    return {
        "connector": connector,
        "tool": tool,
        "effect": (metadata or {}).get("effect", "unknown"),
        "target": target,
        "arguments": preview,
        "fingerprint": fingerprint,
    }


def connector_profile(config: McpServerConfig) -> Optional[str]:
    if config.command in {"npx", "npx.cmd"} and config.args == [
        "-y",
        "@modelcontextprotocol/server-github",
    ]:
        return "github"
    if config.command in {"python", "python3"} and config.args == [
        "-m",
        "dabba.scripts.linkedin_mcp",
    ]:
        return "linkedin"
    if config.command in {"npx", "npx.cmd"} and config.args[:2] == [
        "-y",
        "@modelcontextprotocol/server-filesystem",
    ]:
        return "filesystem"
    return None


def tool_effect(config: McpServerConfig, tool: str, annotations=None) -> str:
    profile = connector_profile(config)
    if config.command == "mcp-server-sqlite" or (
        config.command in {"uvx", "uvx.exe"}
        and config.args[:1] == ["mcp-server-sqlite"]
    ):
        profile = "sqlite"
    if config.command in {"npx", "npx.cmd"} and config.args[:2] == [
        "-y",
        "@modelcontextprotocol/server-slack",
    ]:
        profile = "slack"
    if config.command in {"npx", "npx.cmd"} and config.args[:2] == [
        "-y",
        "@notionhq/notion-mcp-server",
    ]:
        profile = "notion"
    if tool in {
        "github": {
            "get_file_contents",
            "list_issues",
            "list_commits",
            "get_issue",
            "search_repositories",
        },
        "linkedin": {
            "check_linkedin_connection",
            "get_linkedin_profile",
            "search_linkedin",
        },
        "filesystem": {
            "list_allowed_directories",
            "list_directory",
            "read_file",
            "read_text_file",
            "get_file_info",
        },
        "sqlite": {"read_query", "list_tables", "describe_table"},
        "slack": {
            "slack_list_channels",
            "slack_get_channel_history",
            "slack_get_thread_replies",
        },
        "notion": {"API-post-search", "API-retrieve-a-page"},
    }.get(profile, set()):
        return "read"
    if getattr(annotations, "destructiveHint", None) is True or re.match(
        r"^(?:(?:slack|API)[_-])?(add|apply|archive|close|create|delete|edit|execute|merge|move|patch|post|publish|push|put|remove|send|update|write)([_-]|$)",
        tool,
    ):
        return "write"
    return "unknown"


def register_mcp_tools(registry, manager: McpClientManager) -> int:
    """
    Register every tool the manager has discovered so far into a ToolRegistry.

    Args:
        registry: The ToolRegistry to register into (same one file_write etc. use).
        manager: A McpClientManager that has already had connect() called.

    Returns:
        Number of tools registered.
    """
    # Identify existing MCP tools in the registry
    mcp_tools_in_registry = [
        name for name, t in registry.tools.items() if t.category == "mcp"
    ]

    # Get active MCP tools from manager
    active_mcp_tools = manager.list_tools()

    # Unregister any that are no longer active (deleted or modified)
    for name in mcp_tools_in_registry:
        if name not in active_mcp_tools:
            registry.unregister(name)

    count = 0
    for namespaced_name, info in active_mcp_tools.items():
        if namespaced_name in registry.tools:
            continue

        def _make_handler(bound_name: str):
            async def _handler(**kwargs: Any) -> Any:
                return await asyncio.to_thread(manager.call_tool, bound_name, kwargs)

            return _handler

        registry.register(
            ToolDefinition(
                name=namespaced_name,
                description=f"[MCP:{info['server']}] {info['description']}",
                parameters=_json_schema_to_parameters(info.get("input_schema")),
                handler=_make_handler(namespaced_name),
                handler_sync=False,
                category="mcp",
            )
        )
        count += 1
    return count

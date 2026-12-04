import logging
import sys

import pytest

from dabba.agent.mcp_client import McpClientManager, McpServerConfig
from dabba.utils.logging import setup_logger


def test_mcp_supervisor_accepts_cross_thread_requests():
    manager = McpClientManager()
    try:
        future = manager._submit("unsupported", None)
        with pytest.raises(ValueError, match="Unknown supervisor request kind"):
            future.result(timeout=2)
    finally:
        manager.close()


def test_dabba_logs_use_stderr_not_mcp_stdout(capsys):
    name = "dabba.tests.mcp_stdio"
    logger = logging.getLogger(name)
    logger.handlers.clear()
    setup_logger(name).info("protocol-safe diagnostic")

    captured = capsys.readouterr()
    assert captured.out == ""
    assert "protocol-safe diagnostic" in captured.err


def test_connector_startup_stage_and_retry_with_environment(capfd):
    pytest.importorskip("mcp")
    manager = McpClientManager()
    name = "fixture"
    try:
        missing = McpServerConfig(name, "dabba-mcp-missing-executable")
        failed = manager.connect({name: missing})
        assert "installed and executable" in failed["failed"][name]
        assert manager.status()["failures"] == {name: "launch"}
        assert manager.status()["servers"] == []

        exiting = McpServerConfig(
            name,
            sys.executable,
            [
                "-c",
                "import sys; sys.stderr.write('private child diagnostic'); sys.exit(1)",
            ],
        )
        failed = manager.connect({name: exiting}, reconnect=name)
        assert "MCP initialization" in failed["failed"][name]
        assert manager.status()["failures"] == {name: "initialize"}
        assert "private child diagnostic" not in capfd.readouterr().err

        discovery_error = """
import asyncio
from mcp.server import Server
from mcp.server.stdio import stdio_server

server = Server('fixture')

@server.list_tools()
async def list_tools():
    raise RuntimeError('private discovery detail')

async def main():
    async with stdio_server() as (read, write):
        await server.run(read, write, server.create_initialization_options())

asyncio.run(main())
"""
        broken = McpServerConfig(name, sys.executable, ["-c", discovery_error])
        failed = manager.connect({name: broken}, reconnect=name)
        assert "tool discovery failed" in failed["failed"][name]
        assert manager.status()["failures"] == {name: "discovery"}
        assert manager.status()["servers"] == [name]
        manager.ping(name)
        assert "private discovery detail" not in failed["failed"][name]

        script = """
import os
from mcp.server.fastmcp import FastMCP

assert os.environ.get('DABBA_MCP_FIXTURE') == 'enabled'
server = FastMCP('fixture')

@server.tool()
def read_fixture() -> str:
    return 'fixture data'

@server.tool()
def auth_fixture() -> str:
    raise RuntimeError('401 private provider response')

server.run()
"""
        working = McpServerConfig(
            name, sys.executable, ["-c", script], {"DABBA_MCP_FIXTURE": "enabled"}
        )
        assert manager.connect({name: working}, reconnect=name)["connected"] == [name]
        assert manager.status()["failures"] == {}
        assert manager.status()["tools_by_server"] == {
            name: ["read_fixture", "auth_fixture"]
        }
        manager.ping(name)
        assert "fixture data" in str(
            manager.call_tool("mcp__fixture__read_fixture", {})
        )
        with pytest.raises(RuntimeError, match="rejected the credential") as failure:
            manager.call_tool("mcp__fixture__auth_fixture", {})
        assert "private provider response" not in str(failure.value)
        assert manager.status()["verification"] == {name: "rejected"}
        neighbor = McpServerConfig(
            "neighbor", working.command, working.args, working.env
        )
        configs = {name: working, "neighbor": neighbor}
        assert manager.connect(configs)["connected"] == [name, "neighbor"]
        neighbor_session = manager._sessions["neighbor"]
        assert manager.connect(configs, reconnect=name)["connected"] == [
            name,
            "neighbor",
        ]
        assert manager._sessions["neighbor"] is neighbor_session
        assert manager.status()["verification"] == {}
        manager.connect({})
        assert manager.status()["servers"] == []
    finally:
        manager.close()


def test_connector_discovery_timeout_keeps_initialized_session(monkeypatch, tmp_path):
    pytest.importorskip("mcp")
    from dabba.agent import mcp_client

    script = """
import asyncio
from mcp.server import Server
from mcp.server.stdio import stdio_server

server = Server('slow fixture')

@server.list_tools()
async def list_tools():
    await asyncio.sleep(10)
    return []

async def main():
    async with stdio_server() as (read, write):
        await server.run(read, write, server.create_initialization_options())

asyncio.run(main())
"""
    cfg = McpServerConfig("slow", sys.executable, ["-c", script])
    path = tmp_path / "mcp_servers.json"
    mcp_client.save_mcp_config({"slow": cfg}, path)
    monkeypatch.setattr(mcp_client, "MCP_DISCOVERY_TIMEOUT_SECONDS", 0.25)
    manager = McpClientManager()
    try:
        restored = mcp_client.load_mcp_config(path)
        assert restored["slow"] == cfg
        outcome = manager.connect(restored)
        assert "tool discovery failed" in outcome["failed"]["slow"]
        assert manager.status()["servers"] == ["slow"]
        assert manager.status()["failures"] == {"slow": "discovery"}
        manager.ping("slow")
    finally:
        manager.close()


def test_mcp_tool_ids_are_provider_compatible_and_distinct():
    from dabba.agent.mcp_client import mcp_tool_id
    import re

    tool = "read_" + "document" * 10
    first = mcp_tool_id("Google Drive", tool)
    second = mcp_tool_id("Google-Drive", tool)
    assert re.fullmatch(r"[a-zA-Z0-9_-]{1,64}", first)
    assert first != second
    assert (
        mcp_tool_id("GitHub", "get_file_contents") == "mcp__GitHub__get_file_contents"
    )


def test_tool_effects_are_conservative_for_custom_servers():
    from dabba.agent.mcp_client import tool_effect

    custom = McpServerConfig("Custom", "node")
    sqlite = McpServerConfig("SQLite", "mcp-server-sqlite")
    slack = McpServerConfig(
        "Slack", "npx", ["-y", "@modelcontextprotocol/server-slack"]
    )
    assert tool_effect(custom, "run") == "unknown"
    assert tool_effect(sqlite, "read_query") == "read"
    assert tool_effect(sqlite, "write_query") == "write"
    assert tool_effect(slack, "slack_post_message") == "write"

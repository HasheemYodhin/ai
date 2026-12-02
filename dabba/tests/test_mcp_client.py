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
            name, sys.executable,
            ["-c", "import sys; sys.stderr.write('private child diagnostic'); sys.exit(1)"],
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

server.run()
"""
        working = McpServerConfig(
            name, sys.executable, ["-c", script], {"DABBA_MCP_FIXTURE": "enabled"}
        )
        assert manager.connect({name: working}, reconnect=name)["connected"] == [name]
        assert manager.status()["failures"] == {}
        assert manager.status()["tools_by_server"] == {name: ["read_fixture"]}
        manager.ping(name)
        assert "fixture data" in str(manager.call_tool("mcp__fixture__read_fixture", {}))
        manager.connect({})
        assert manager.status()["servers"] == []
    finally:
        manager.close()

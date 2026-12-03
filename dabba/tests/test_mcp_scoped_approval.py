import asyncio
import json
from types import SimpleNamespace
from unittest.mock import Mock

import pytest
from fastapi import HTTPException

from dabba.agent.agent_loop import AgentLoop
from dabba.agent.mcp_client import (
    McpInvocationApprovals,
    connector_action,
    exclusive_mcp_tool,
)
from dabba.agent.tool_registry import ToolRegistry
from dabba.agent.tool_schema import ToolCall, ToolDefinition, ToolParameter
from dabba.api import agent_endpoints
from dabba.config.agent_config import AgentConfig


READ = "mcp__GitHub__search_repositories"
WRITE = "mcp__GitHub__create_issue"
QUERY = {"query": "repo:github/gitignore"}
MODEL = "nvidia/nemotron-3.5-super-vl-120b-a12b"


def _registry(dispatched):
    registry = ToolRegistry()
    for tool in (READ, WRITE, "web_search", "rag_query"):

        def handler(query, name=tool):
            dispatched.append((name, query))
            return "github/gitignore"

        registry.register(
            ToolDefinition(
                name=tool,
                description="Fixture tool",
                parameters=[ToolParameter(name="query", type="string")],
                handler=handler,
            )
        )
    return registry


@pytest.mark.parametrize(
    "decision, changed, effect, expected",
    [
        (True, False, "read", [(READ, QUERY["query"])]),
        (False, False, "read", []),
        (True, True, "read", []),
        (True, False, "unknown", []),
        (True, False, "write", []),
    ],
)
def test_deny_allows_only_the_exact_approved_github_read(
    monkeypatch, decision, changed, effect, expected
):
    dispatched = []
    registry = _registry(dispatched)
    metadata = {
        READ: {"server": "GitHub", "tool": "search_repositories", "effect": effect},
        WRITE: {"server": "GitHub", "tool": "create_issue", "effect": "write"},
    }

    async def stream(prompt):
        assert "Do not request alternatives" in prompt
        assert loop.config.allowed_tools == [READ]
        assert not loop.config.use_tool_search and not loop.config.require_plan_approval
        for tool in ("web_search", "rag_query", WRITE, READ):
            call_id = f"model-{tool}"
            yield {
                "type": "tool_call",
                "content": {"name": tool, "call_id": call_id, "arguments": QUERY},
            }
            args = (
                {"query": "repo:another/repository"}
                if changed and tool == READ
                else QUERY
            )
            result = await registry._execute_async(
                ToolCall(tool_name=tool, call_id=call_id, arguments=args)
            )
            yield {"type": "tool_result", "content": result.to_dict()}
            if tool == READ:
                # Tool ID replay, even after an argument mismatch.
                replay = await registry._execute_async(
                    ToolCall(tool_name=tool, call_id=call_id, arguments=QUERY)
                )
                assert not replay.success

    loop = SimpleNamespace(
        config=AgentConfig(), context_manager=SimpleNamespace(), stream_chat=stream
    )
    proxy = SimpleNamespace(
        agent_config=loop.config,
        cli_config=SimpleNamespace(api_keys={}),
        mcp_manager=SimpleNamespace(list_tools=lambda: metadata),
        _ensure_agent_loop=lambda *_, **__: loop,
        _get_registry=lambda: None,
    )
    monkeypatch.setattr(agent_endpoints, "_get_agent_proxy", lambda *_: proxy)
    monkeypatch.setattr(agent_endpoints, "_account_preferences", lambda _: [])

    async def check():
        async def connected():
            return False

        request = SimpleNamespace(
            state=SimpleNamespace(dabba_user={"id": "owner"}), is_disconnected=connected
        )
        router = agent_endpoints.create_agent_router()
        endpoint = next(
            route.endpoint for route in router.routes if route.path == "/v1/agent"
        )
        approve = next(
            route.endpoint
            for route in router.routes
            if route.path == "/v1/agent/approve"
        )
        req = agent_endpoints.AgentRequest(
            model=MODEL,
            conversation_id="__temporary__",
            permission_mode="deny",
            message=f"Use only `{READ}` for repo:github/gitignore. Do not use web_search or rag_query.",
            require_plan_approval=True,
            use_tool_search=True,
        )
        response = await endpoint(req, request)
        events = []
        async for line in response.body_iterator:
            event = json.loads(line.removeprefix("data: "))
            events.append(event)
            if event["type"] == "approval_required":
                assert dispatched == []
                data = event["content"]
                assert data["name"] == READ and data["call_id"] != f"model-{READ}"
                assert data["arguments"]["arguments"] == QUERY
                assert data["arguments"]["effect"] == "read"
                approval = agent_endpoints.ApprovalRequest(
                    call_id=data["call_id"], approved=decision
                )
                stranger = SimpleNamespace(
                    state=SimpleNamespace(dabba_user={"id": "stranger"})
                )
                with pytest.raises(HTTPException) as unrelated:
                    await approve(approval, stranger)
                assert unrelated.value.status_code == 410
                await approve(approval, request)
                with pytest.raises(HTTPException) as replay:
                    await approve(approval, request)
                assert replay.value.status_code == 410
        assert [
            event["content"]["name"] for event in events if event["type"] == "tool_call"
        ] == [READ]
        assert len(
            [event for event in events if event["type"] == "approval_required"]
        ) == int(effect == "read")
        assert dispatched == expected
        assert req.permission_mode == "deny"
        if expected:
            assert any(
                event["type"] == "tool_result"
                and event["content"]["success"]
                and event["content"]["output"] == "github/gitignore"
                for event in events
            )

    asyncio.run(check())


def test_scoped_agent_loop_skips_planning_and_filters_model_tool_batch():
    dispatched = []
    registry = _registry(dispatched)
    registry.execute = registry._execute_async
    seen = []

    def generate(_messages, params):
        seen.append([tool["name"] for tool in params["tools"]])
        if len(seen) == 1:
            return "\n".join(
                f"<tool_call>{json.dumps({'name': name, 'arguments': QUERY})}</tool_call>"
                for name in ("web_search", READ, WRITE, READ)
            )
        return "Found github/gitignore."

    loop = AgentLoop(
        registry=registry,
        config=AgentConfig(allowed_tools=[READ], use_planning=True),
        llm_generate=generate,
    )

    async def check():
        events = [
            event async for event in loop.stream_chat("Use the selected GitHub tool.")
        ]
        assert [
            event["content"]["name"] for event in events if event["type"] == "tool_call"
        ] == [READ]
        assert not any(event["type"].startswith("plan_") for event in events)
        assert dispatched == [(READ, QUERY["query"])]
        assert seen == [[READ], []]

    asyncio.run(check())


def test_connector_approval_binds_hidden_arguments_and_is_consumed_on_mismatch():
    args = {"query": QUERY["query"], "private_input": "private fixture text"}
    proposal = connector_action(READ, args)
    assert proposal["arguments"] == {**QUERY, "private_input": "[hidden]"}
    grant = McpInvocationApprovals()
    grant.grant(READ, "call", proposal["fingerprint"])
    assert not grant.consume(READ, "call", {**args, "private_input": "changed"})
    assert not grant.consume(READ, "call", args)
    grant.grant(READ, "call", proposal["fingerprint"])
    assert not grant.consume(READ, "call", args)


@pytest.mark.parametrize(
    "prompt, expected",
    [
        ("Use only GitHub MCP search_repositories without web_search.", READ),
        ("Use GitHub search_repositories. Do not use rag_query.", READ),
        ("Do not use GitHub search_repositories.", ""),
        (f"Use only {READ}, not {WRITE}.", READ),
        (f"Use only {READ} and {WRITE}.", ""),
    ],
)
def test_exclusive_tool_scope_resolves_aliases_and_excludes_negated_tools(
    prompt, expected
):
    tools = {
        READ: {"server": "GitHub", "tool": "search_repositories"},
        WRITE: {"server": "GitHub", "tool": "create_issue"},
    }
    assert exclusive_mcp_tool(prompt, tools) == expected


def test_github_public_read_keeps_account_authentication_unverified(monkeypatch):
    from dabba.agent import mcp_client

    cfg = mcp_client.McpServerConfig(
        "GitHub", "npx", ["-y", "@modelcontextprotocol/server-github"]
    )
    monkeypatch.setattr(mcp_client, "load_mcp_config", lambda: {"GitHub": cfg})
    manager = Mock()
    manager.call_tool.return_value = "public fixture"
    monkeypatch.setattr(
        agent_endpoints,
        "_get_agent_proxy",
        lambda: SimpleNamespace(mcp_manager=manager),
    )
    router = agent_endpoints.create_agent_router()
    endpoint = next(
        route.endpoint
        for route in router.routes
        if route.path == "/v1/mcp/verify-account"
    )
    response = asyncio.run(
        endpoint(
            agent_endpoints.VerifyMcpAccountRequest(
                name="GitHub", repository="github/gitignore"
            )
        )
    )
    assert response["verified"].startswith("GitHub read succeeded.")
    assert response["accountVerified"] is False
    manager.record_verification.assert_not_called()
    manager.call_tool.assert_called_once_with(
        "mcp__GitHub__get_file_contents",
        {
            "owner": "github",
            "repo": "gitignore",
            "path": "README.md",
        },
    )

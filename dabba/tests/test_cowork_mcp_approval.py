import time
from types import SimpleNamespace
from unittest.mock import Mock

from fastapi.testclient import TestClient

from dabba.agent.tool_registry import ToolRegistry
from dabba.agent.tool_schema import ToolCall, ToolDefinition
from dabba.api import create_app
from dabba.platform import core


def test_cowork_connector_denial_and_retry_never_dispatch_twice(tmp_path, monkeypatch):
    monkeypatch.setenv("DABBA_DATA_DIR", str(tmp_path))
    monkeypatch.setenv("DABBA_LOW_MEMORY", "0")
    monkeypatch.setattr(core, "_default_store", None)
    calls = []
    tool = "mcp__fixture__write_item"
    registry = ToolRegistry()
    registry.register(
        ToolDefinition(
            name=tool,
            description="Disposable write",
            handler=lambda: calls.append("called"),
        )
    )

    async def stream(_prompt):
        yield {
            "type": "tool_call",
            "content": {"name": tool, "call_id": "fixture", "arguments": {}},
        }
        result = await registry._execute_async(
            ToolCall(tool_name=tool, call_id="fixture", arguments={})
        )
        yield {"type": "tool_result", "content": result.to_dict()}
        yield {"type": "text", "content": "Fixture complete"}

    loop = SimpleNamespace(
        config=SimpleNamespace(max_steps=10),
        stream_chat=stream,
        llm_generate=Mock(),
        get_metrics=lambda: {},
    )
    manager = SimpleNamespace(
        list_tools=lambda: {
            tool: {"effect": "write", "server": "fixture", "tool": "write_item"}
        }
    )
    proxy = SimpleNamespace(
        cli_config=SimpleNamespace(default_model="fixture"),
        agent_config=SimpleNamespace(max_steps=10),
        mcp_manager=manager,
        permissions=SimpleNamespace(set_mode=lambda *_: None),
        _ensure_agent_loop=lambda *_, **__: loop,
        _get_provider_registry=lambda: SimpleNamespace(
            provider_name=lambda _: "fixture", list_all_models=lambda: []
        ),
        _get_registry=lambda: None,
        _pending_diffs=[],
        close=lambda: None,
    )
    monkeypatch.setattr("dabba.api.agent_endpoints._get_agent_proxy", lambda *_: proxy)
    monkeypatch.setattr("dabba.cli.agent_proxy.AgentProxy", lambda **_: proxy)
    base = "/v1/platform"

    with TestClient(create_app(model_engine=Mock())) as client:
        signup = client.post(
            f"{base}/identity/signup",
            json={
                "name": "Fixture owner",
                "email": "cowork-fixture@example.test",
                "password": "example-password",
            },
        )
        assert signup.status_code == 201
        headers = {"Authorization": f"Bearer {signup.json()['token']}"}
        item = client.post(
            f"{base}/cowork/items",
            headers=headers,
            json={"title": "Fixture", "description": "Write fixture data"},
        )
        assert item.status_code == 201
        runs_path = f"{base}/cowork/items/{item.json()['id']}/runs"

        def wait_for(read, predicate):
            deadline = time.monotonic() + 10
            while time.monotonic() < deadline:
                data = read()
                if predicate(data):
                    return data
                time.sleep(0.05)
            raise AssertionError(f"Fixture did not reach the expected state: {data}")

        def run():
            response = client.post(runs_path, headers=headers, json={"mode": "agent"})
            assert response.status_code == 202
            return response.json()["taskId"]

        def task_status(task_id, status):
            return wait_for(
                lambda: client.get(f"{base}/tasks/{task_id}", headers=headers).json(),
                lambda data: data.get("status") == status,
            )

        def decide(task_id, allow):
            events = wait_for(
                lambda: client.get(
                    f"{base}/tasks/{task_id}/events", headers=headers
                ).json()["events"],
                lambda data: any(
                    event["type"] == "cowork.connector.approval" for event in data
                ),
            )
            approval = next(
                event["payload"]
                for event in events
                if event["type"] == "cowork.connector.approval"
            )
            assert (
                approval["connector"] == "fixture" and approval["tool"] == "write_item"
            )
            response = client.post(
                f"{base}/approvals/{approval['approvalId']}/decision",
                headers=headers,
                json={"allow": allow},
            )
            assert response.status_code == 200

        denied = run()
        decide(denied, False)
        task_status(denied, "failed")
        assert calls == []

        approved = run()
        decide(approved, True)
        task_status(approved, "completed")
        assert calls == ["called"]

        duplicate = task_status(run(), "failed")
        assert "already authorized" in duplicate["error"]["message"]
        assert calls == ["called"]

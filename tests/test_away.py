"""Verify away action routing and the Donetick API contract."""

import ast
from datetime import date, datetime, timezone
import logging
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, MagicMock


COMPONENT = Path(__file__).resolve().parents[1] / "custom_components" / "donetick"


class HomeAssistantError(Exception):
    pass


class ServiceValidationError(HomeAssistantError):
    pass


def load_away_code():
    namespace = {
        "DOMAIN": "donetick", "CONF_USER_MAPPING": "user_mapping",
        "SERVICE_SET_AWAY": "set_away", "API_TIMEOUT": 10,
        "_LOGGER": logging.getLogger(__name__), "datetime": datetime,
        "ZoneInfo": object, "ZoneInfoNotFoundError": KeyError,
        "HomeAssistantError": HomeAssistantError, "ServiceValidationError": ServiceValidationError,
        "aiohttp": SimpleNamespace(ClientError=OSError, ContentTypeError=TypeError),
    }
    away_tree = ast.parse((COMPONENT / "away.py").read_text(encoding="utf-8"))
    api_tree = ast.parse((COMPONENT / "api.py").read_text(encoding="utf-8"))
    client = next(node for node in api_tree.body if isinstance(node, ast.ClassDef)
                  and node.name == "DonetickApiClient")
    client.body = [node for node in client.body if getattr(node, "name", "") in {
        "_headers", "_async_away_request", "async_get_away", "async_set_away", "async_end_away",
    }]
    functions = [node for node in away_tree.body if isinstance(node, ast.AsyncFunctionDef)]
    exec(compile(ast.Module(body=[client, *functions], type_ignores=[]), "away", "exec"), namespace)
    return namespace


class AwayActionTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.action = load_away_code()["async_away_action"]
        self.entry = SimpleNamespace(entry_id="local", data={"user_mapping": {"ha-user": 7}})
        self.client = SimpleNamespace(
            async_set_away=AsyncMock(return_value=[{"id": 31}]),
            async_get_away=AsyncMock(return_value=[{"id": 31, "userId": 7}, {"id": 32, "userId": 9}]),
            async_end_away=AsyncMock(return_value={"id": 31, "status": "ended"}),
        )
        self.refresh = AsyncMock()
        self.hass = SimpleNamespace(
            data={"donetick": {"local": {
                "client": self.client, "coordinator": SimpleNamespace(async_request_refresh=self.refresh),
            }}},
            config=SimpleNamespace(time_zone="UTC"),
            async_add_executor_job=AsyncMock(return_value=timezone.utc),
        )
        self.resolve = AsyncMock(return_value=self.entry)

    async def call(self, service, *, user_id=None, **data):
        return await self.action(self.hass, SimpleNamespace(
            service=service, data=data, context=SimpleNamespace(user_id=user_id),
        ), self.resolve)

    async def test_set_defaults_to_mapped_caller_and_local_date(self):
        result = await self.call("set_away", user_id="ha-user")
        self.client.async_set_away.assert_awaited_once_with(
            [7], datetime.now(timezone.utc).date().isoformat(), None, "UTC",
        )
        self.assertEqual(result, {"periods": [{"id": 31}], "config_entry_id": "local"})
        self.refresh.assert_awaited_once()

    async def test_explicit_member_choices_override_mapping_and_deduplicate(self):
        await self.call("set_away", user_id="ha-user", away_members=["local/9", "local/9"],
                        start_date=date(2027, 3, 10), return_date=date(2027, 3, 15))
        self.client.async_set_away.assert_awaited_once_with([9], "2027-03-10", "2027-03-15", "UTC")

    async def test_invalid_targets_fail_before_the_api_call(self):
        for data in ({}, {"away_members": ["local/7", "other/9"]},
                     {"away_members": ["other/9"], "config_entry_id": "local"}):
            with self.subTest(data=data), self.assertRaises(ServiceValidationError):
                await self.call("set_away", **data)
        self.client.async_set_away.assert_not_awaited()

    async def test_end_by_member_only_ends_that_members_period(self):
        await self.call("end_away", user_id="ha-user")
        self.client.async_get_away.assert_awaited_once()
        self.client.async_end_away.assert_awaited_once_with(31)
        self.refresh.assert_awaited_once()

    async def test_end_by_period_id_needs_no_lookup_or_caller(self):
        await self.call("end_away", period_id=31)
        self.client.async_get_away.assert_not_awaited()
        self.client.async_end_away.assert_awaited_once_with(31)

    async def test_partial_end_refreshes_tasks_and_reports_the_error(self):
        self.client.async_end_away.side_effect = [{"id": 31, "status": "ended"}, HomeAssistantError("denied")]
        with self.assertRaisesRegex(HomeAssistantError, "denied"):
            await self.call("end_away", away_members=["local/7", "local/9"])
        self.refresh.assert_awaited_once()


class AwayApiTests(unittest.IsolatedAsyncioTestCase):
    async def test_away_api_uses_configured_token_and_reports_missing_scope(self):
        client = load_away_code()["DonetickApiClient"]()
        client._session = MagicMock()
        client._base_url = "https://donetick.example"
        client._token = "test-token"
        response = client._session.request.return_value.__aenter__.return_value
        response.status = 201
        response.json = AsyncMock(return_value={"res": [{"id": 31}]})
        self.assertEqual(await client.async_set_away([7], "2027-03-10", None, "UTC"), [{"id": 31}])
        client._session.request.assert_called_once_with(
            "POST", "https://donetick.example/api/v1/away",
            headers={"secretkey": "test-token", "Content-Type": "application/json"}, timeout=10,
            json={"userIds": [7], "startDate": "2027-03-10", "returnDate": None, "timezone": "UTC"},
        )

        response.status = 403
        response.json.return_value = {"code": "insufficient_scope"}
        with self.assertRaisesRegex(HomeAssistantError, "denied API-token access"):
            await client.async_end_away(31)
        self.assertEqual(client._session.request.call_args.args,
                         ("POST", "https://donetick.example/api/v1/away/31/end"))

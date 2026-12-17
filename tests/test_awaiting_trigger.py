"""Thing-triggered tasks Donetick archived until their trigger stay listable and completable."""
import ast
from dataclasses import dataclass
from datetime import datetime
import json
import logging
from pathlib import Path
from types import SimpleNamespace
from typing import Any, List, Optional
import unittest

from test_task_sensor_attributes import CoordinatorStub, load_definitions, load_task_model

COMPONENT = Path(__file__).resolve().parents[1] / "custom_components" / "donetick"


class HttpError(Exception):
    pass


class Response:
    def __init__(self, body, status=200):
        self.body = body
        self.status = status

    async def __aenter__(self):
        return self

    async def __aexit__(self, *args):
        return False

    async def json(self):
        return self.body

    def raise_for_status(self):
        if self.status >= 400:
            raise HttpError(f"{self.status} from Donetick")


class Session:
    """Answers GET requests by path and records them."""

    def __init__(self, responses):
        self.responses = responses
        self.requests = []

    def get(self, url, **kwargs):
        self.requests.append(url)
        return self.responses[url.split("/", 3)[3]]


def chore(chore_id, frequency_type, active):
    return {"id": chore_id, "name": f"Chore {chore_id}", "frequencyType": frequency_type,
            "isActive": active, "nextDueDate": None}


ACTIVE = [chore(1, "daily", True)]
ARCHIVED = {"res": [chore(2, "trigger", False), chore(3, "once", False)]}


class AwaitingTriggerTests(unittest.IsolatedAsyncioTestCase):
    @classmethod
    def setUpClass(cls):
        namespace = dict(dataclass=dataclass, datetime=datetime, Any=Any, List=List,
                         Optional=Optional, _LOGGER=logging.getLogger(__name__))
        load_task_model(namespace)
        cls.task_class = namespace["DonetickTask"]

        tree = ast.parse((COMPONENT / "api.py").read_text(encoding="utf-8"))
        client = next(node for node in tree.body if isinstance(node, ast.ClassDef))
        client.body = [node for node in client.body
                       if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))
                       and node.name in ("__init__", "_headers", "async_get_tasks",
                                         "_async_get_awaiting_trigger_tasks")]
        future = ast.ImportFrom(module="__future__", names=[ast.alias(name="annotations")], level=0)
        module = ast.fix_missing_locations(ast.Module(body=[future, client], type_ignores=[]))
        api = {"aiohttp": SimpleNamespace(ClientError=HttpError, ClientSession=object),
               "asyncio": SimpleNamespace(TimeoutError=TimeoutError), "API_TIMEOUT": 10,
               "json": json, "List": List, "DonetickTask": cls.task_class,
               "_LOGGER": logging.getLogger(__name__)}
        exec(compile(module, "api", "exec"), api)
        cls.client_class = api["DonetickApiClient"]

    def client(self, include, archived=ARCHIVED, status=200):
        self.session = Session({"eapi/v1/chore": Response(ACTIVE),
                                "api/v1/chores/archived": Response(archived, status)})
        return self.client_class("http://donetick", "token", self.session,
                                 include_awaiting_trigger=include)

    async def test_option_off_keeps_active_tasks_only(self):
        tasks = await self.client(False).async_get_tasks()
        self.assertEqual([task.id for task in tasks], [1])
        self.assertEqual(len(self.session.requests), 1)

    async def test_option_on_adds_archived_trigger_tasks_only(self):
        tasks = await self.client(True).async_get_tasks()
        self.assertEqual([(task.id, task.awaiting_trigger, task.is_active) for task in tasks],
                         [(1, False, True), (2, True, True)])

    async def test_archived_endpoint_failure_keeps_active_tasks(self):
        for archived, status in ((ARCHIVED, 500), ([], 200), ({"res": None}, 200)):
            with self.subTest(status=status, archived=archived):
                tasks = await self.client(True, archived, status).async_get_tasks()
                self.assertEqual([task.id for task in tasks], [1])

    def test_tasks_from_the_active_list_are_not_awaiting_a_trigger(self):
        self.assertFalse(self.task_class.from_json(chore(4, "trigger", True)).awaiting_trigger)


class AwaitingTriggerSensorTests(unittest.TestCase):
    def test_sensor_exposes_awaiting_trigger(self):
        namespace = dict(dataclass=dataclass, datetime=datetime, Any=Any, List=List,
                         Optional=Optional, _LOGGER=logging.getLogger(__name__),
                         CoordinatorEntity=CoordinatorStub,
                         SensorEntity=type("SensorStub", (), {}))
        load_task_model(namespace)
        load_definitions("chore_sensor.py", {"DonetickChoreSensor"}, namespace)
        task = namespace["DonetickTask"].from_json(chore(2, "trigger", False))
        task.is_active, task.awaiting_trigger = True, True
        sensor = namespace["DonetickChoreSensor"](SimpleNamespace(data=[task]), SimpleNamespace(entry_id="test"), 2)
        self.assertTrue(sensor.extra_state_attributes["awaiting_trigger"])


if __name__ == "__main__":
    unittest.main()

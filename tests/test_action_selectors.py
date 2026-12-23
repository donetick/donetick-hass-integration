"""Action descriptions expose stable HA account IDs without losing service metadata."""
import ast
from collections import Counter
from copy import copy, deepcopy
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, Mock


class ActionSelectorTests(unittest.IsolatedAsyncioTestCase):
    async def test_account_choices_refresh_and_listeners_are_removed_on_unload(self):
        source = Path(__file__).resolve().parents[1] / 'custom_components/donetick/action_selectors.py'
        tree = ast.parse(source.read_text())
        tree.body = [node for node in tree.body if isinstance(node, ast.AsyncFunctionDef)]
        descriptions = {'donetick': {name: {
            'name': name, 'response': {'optional': True},
            'fields': {'task_id': {'selector': {'number': {}}},
                       'completed_by': {'selector': {'number': {}}},
                       'completed_by_ha_user': {'selector': {'select': {}}}},
        } for name in ('complete_task', 'complete_assigned_task')}}
        original = deepcopy(descriptions)
        updated, listeners, removers = {}, {}, []
        def listen(event, callback):
            listeners[event] = callback
            return lambda: listeners.pop(event)
        namespace = {'DOMAIN': 'donetick', 'CONF_USER_MAPPING': 'user_mapping', 'Counter': Counter, 'deepcopy': deepcopy, 'copy': copy,
            'EVENT_SERVICE_REGISTERED': 'service_registered',
            'EVENT_USER_ADDED': 'user_added', 'EVENT_USER_REMOVED': 'user_removed',
            'EVENT_USER_UPDATED': 'user_updated',
            'async_get_all_descriptions': AsyncMock(return_value=descriptions),
            'async_set_service_schema': lambda hass, domain, name, schema: updated.update({name: schema})}
        exec(compile(tree, str(source), 'exec'), namespace)
        def user(user_id, name, **extra):
            return SimpleNamespace(id=user_id, name=name, is_active=True, system_generated=False, **extra)
        users = [user('a', 'Same'), user('b', 'Same'), user('c', 'Alice')]
        inactive = user('inactive', 'Inactive')
        inactive.is_active = False
        system = user('system', 'System')
        system.system_generated = True
        hass = SimpleNamespace(auth=SimpleNamespace(async_get_users=AsyncMock(
            return_value=[*users, inactive, system])), bus=SimpleNamespace(async_listen=listen, async_fire=Mock()))
        coordinator = SimpleNamespace(data=[], async_add_listener=lambda callback: lambda: None)
        hass.data = {'donetick': {'entry': {'coordinator': coordinator}}}
        hass.config_entries = SimpleNamespace(async_get_entry=lambda entry_id: SimpleNamespace(title='Local', data={}))
        await namespace['async_setup_action_selectors'](hass, SimpleNamespace(entry_id='entry', async_on_unload=removers.append))
        for schema in updated.values():
            choices = schema['fields']['completed_by_ha_user']['selector']['select']
            self.assertEqual(choices['options'], [
                {'value': 'c', 'label': 'Alice'}, {'value': 'a', 'label': 'Same (a)'},
                {'value': 'b', 'label': 'Same (b)'}])
            self.assertNotIn('custom_value', choices)
            self.assertEqual(schema['fields']['task_id'], original['donetick']['complete_task']['fields']['task_id'])
            self.assertEqual(schema['response'], {'optional': True})
        self.assertEqual(descriptions, original)
        users[0].name = 'Renamed'
        hass.auth.async_get_users.return_value = [users[0]]
        await listeners['user_updated'](None)
        self.assertEqual(updated['complete_task']['fields']['completed_by_ha_user']['selector']['select']['options'],
                         [{'value': 'a', 'label': 'Renamed'}])
        for remove in removers:
            remove()
        self.assertEqual(listeners, {})


class PickerResolutionTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        source = Path(__file__).resolve().parents[1] / 'custom_components/donetick/action_selectors.py'
        tree = ast.parse(source.read_text(encoding='utf-8'))
        tree.body = [node for node in tree.body if isinstance(node, ast.AsyncFunctionDef)]
        self.namespace = {'DOMAIN': 'donetick', 'CONF_USER_MAPPING': 'user_mapping', 'Counter': Counter, 'deepcopy': deepcopy, 'copy': copy,
                          'EVENT_SERVICE_REGISTERED': 'service_registered',
                          'HomeAssistantError': ValueError}
        exec(compile(tree, str(source), 'exec'), self.namespace)
        self.prepare = self.namespace['async_prepare_action_call']
        self.members = [SimpleNamespace(user_id=7, username='alice', display_name='Alice', is_active=True)]
        self.client = SimpleNamespace(async_get_circle_members=AsyncMock(return_value=self.members))
        self.hass = SimpleNamespace(data={'donetick': {'one': {'client': self.client}}})
        self.entry = SimpleNamespace(entry_id='one')
        self.resolve = AsyncMock(return_value=self.entry)

    def call(self, data, service='update_task'):
        return SimpleNamespace(data=data, service=service, context=object(), return_response=True)

    async def test_task_and_username_resolve_to_legacy_ids_without_mutating_original(self):
        original = self.call({'task': 'one/42', 'assigned_to_username': 'one/alice'})
        prepared = await self.prepare(self.hass, original, self.resolve)
        self.assertEqual(prepared.data, {'task_id': 42, 'assigned_to': 7, 'config_entry_id': 'one'})
        self.resolve.assert_awaited_once_with(self.hass, 'one')
        self.assertEqual(original.data, {'task': 'one/42', 'assigned_to_username': 'one/alice'})
        self.assertIs(prepared.context, original.context)
        self.assertTrue(prepared.return_response)

    async def test_numeric_ids_and_anyone_are_preserved(self):
        for fields in ({'assigned_to': None}, {'assigned_to': 7}, {'completed_by': 7}):
            prepared = await self.prepare(self.hass, self.call({'task_id': 42, **fields}), self.resolve)
            self.assertEqual(prepared.data, {'task_id': 42, 'config_entry_id': 'one', **fields})
        self.client.async_get_circle_members.assert_not_awaited()

    async def test_raw_username_and_completion_username_are_supported(self):
        prepared = await self.prepare(self.hass, self.call(
            {'task_id': 42, 'completed_by_username': 'alice'}, 'complete_task'), self.resolve)
        self.assertEqual(prepared.data['completed_by'], 7)

    async def test_reward_username_resolves_in_selected_circle(self):
        for username in ("alice", "one/alice"):
            prepared = await self.prepare(self.hass, self.call(
                {"reward": "one/8", "username": username}, "redeem_reward"), self.resolve)
            self.assertEqual(prepared.data, {"reward_id": 8, "user_id": 7, "config_entry_id": "one"})

    async def test_reward_claimant_id_and_ha_user_are_preserved(self):
        for claimant in ({}, {"user_id": 7}, {"ha_user": "ha-account"}):
            prepared = await self.prepare(self.hass, self.call(
                {"reward_id": 8, **claimant}, "redeem_reward"), self.resolve)
            self.assertEqual(prepared.data, {"reward_id": 8, "config_entry_id": "one", **claimant})
        self.client.async_get_circle_members.assert_not_awaited()

    async def test_reward_picker_decodes_mapped_and_donetick_claimants(self):
        for value, expected in (
            ("one/ha_user/ha-account", {"ha_user": "ha-account"}),
            ("one/user_id/7", {"user_id": 7}),
        ):
            with self.subTest(value=value):
                original = self.call({"reward_id": 8, "claimant": value}, "redeem_reward")
                prepared = await self.prepare(self.hass, original, self.resolve)
                self.assertEqual(prepared.data, {"reward_id": 8, "config_entry_id": "one", **expected})
                self.assertEqual(original.data["claimant"], value)
                self.resolve.assert_awaited_with(self.hass, "one")

    async def test_reward_picker_rejects_invalid_values(self):
        for value in ("7", "one/ha_user/", "one/unknown/7", "one/user_id/0", "one/user_id/fraction"):
            with self.subTest(value=value), self.assertRaisesRegex(ValueError, "claimant"):
                await self.prepare(self.hass, self.call(
                    {"reward": "one/8", "claimant": value}, "redeem_reward"), self.resolve)

    async def test_reward_rejects_conflicting_or_cross_circle_claimants(self):
        for fields in ({"user_id": 7, "username": "alice"}, {"ha_user": "ha", "user_id": 7},
                       {"ha_user": "ha", "username": "alice"},
                       {"claimant": "one/user_id/7", "user_id": 7}):
            with self.subTest(fields=fields), self.assertRaisesRegex(ValueError, "only one reward claimant"):
                await self.prepare(self.hass, self.call({"reward_id": 8, **fields}, "redeem_reward"), self.resolve)
        for claimant in ({"username": "other/alice"}, {"claimant": "other/ha_user/ha"}):
            with self.assertRaisesRegex(ValueError, "same Donetick integration"):
                await self.prepare(self.hass, self.call(
                    {"reward": "one/8", **claimant}, "redeem_reward"), self.resolve)
        self.client.async_get_circle_members.assert_not_awaited()

    async def test_complete_chore_task_picker_resolves_to_task_id(self):
        prepared = await self.prepare(self.hass, self.call({
            'task': '#42 · alice · Dishes · Local (one)', 'completed_by': 7}, 'complete_chore'), self.resolve)
        self.assertEqual(prepared.data, {'task_id': 42, 'completed_by': 7, 'config_entry_id': 'one'})
        for fields in ({'completed_by': 7}, {'task': 'one/42', 'task_id': 42, 'completed_by': 7}):
            with self.subTest(fields=fields), self.assertRaisesRegex(ValueError, 'either Task or Task ID'):
                await self.prepare(self.hass, self.call(fields, 'complete_chore'), self.resolve)

    async def test_readable_search_value_keeps_a_stable_task_reference(self):
        prepared = await self.prepare(self.hass, self.call({
            'task': '#42 · alice · Previous task name · Local (one)',
            'assigned_to_username': 'alice'}), self.resolve)
        self.assertEqual(prepared.data['task_id'], 42)
        self.assertEqual(prepared.data['assigned_to'], 7)

    async def test_ambiguous_or_unloaded_picker_instance_is_rejected(self):
        self.hass.data['donetick']['other-one'] = {}
        for suffix in ('one', 'missing'):
            with self.assertRaisesRegex(ValueError, 'unavailable or ambiguous'):
                await self.prepare(self.hass, self.call({
                    'task': f'#42 · alice · Task · Local ({suffix})',
                    'assigned_to_username': 'alice'}), self.resolve)
        self.client.async_get_circle_members.assert_not_awaited()

    async def test_username_lookup_failure_is_actionable(self):
        self.client.async_get_circle_members.side_effect = OSError('offline')
        with self.assertRaisesRegex(ValueError, 'Unable to load current Donetick users'):
            await self.prepare(self.hass, self.call({
                'task_id': 42, 'assigned_to_username': 'alice'}), self.resolve)

    async def test_conflicting_or_missing_inputs_fail_before_member_lookup(self):
        for fields in ({}, {'task': 'one/42', 'task_id': 42},
                       {'task_id': 42, 'assigned_to': None, 'assigned_to_username': 'alice'},
                       {'task_id': 42, 'completed_by': 7, 'completed_by_username': 'alice'},
                       {'task_id': 42, 'completed_by_ha_user': 'ha', 'completed_by_username': 'alice'}):
            with self.subTest(fields=fields), self.assertRaises(ValueError):
                await self.prepare(self.hass, self.call(fields), self.resolve)
        self.client.async_get_circle_members.assert_not_awaited()

    async def test_cross_integration_selection_is_rejected(self):
        for data in ({'task': 'one/42', 'assigned_to_username': 'other/alice'},
                     {'task': 'other/42', 'config_entry_id': 'one'}):
            with self.assertRaisesRegex(ValueError, 'same Donetick integration|different Donetick integration'):
                await self.prepare(self.hass, self.call(data), self.resolve)
        self.client.async_get_circle_members.assert_not_awaited()

    async def test_invalid_task_selections_are_rejected(self):
        for value in ('42', 'one/zero', 'one/0', 'one/-1'):
            with self.subTest(value=value), self.assertRaises(ValueError):
                await self.prepare(self.hass, self.call({'task': value}), self.resolve)

    async def test_unavailable_inactive_and_ambiguous_usernames_are_rejected(self):
        for members in ([], [SimpleNamespace(user_id=7, username='alice', is_active=False)],
                        [*self.members, *self.members]):
            self.client.async_get_circle_members.return_value = members
            with self.assertRaisesRegex(ValueError, 'unavailable or ambiguous'):
                await self.prepare(self.hass, self.call(
                    {'task': 'one/42', 'assigned_to_username': 'alice'}), self.resolve)

    async def test_task_options_disambiguate_instances_and_hide_archived_tasks(self):
        descriptions = {'donetick': {'update_task': {'fields': {
            'task': {}, 'task_id': {'selector': {'number': {}}}, 'assigned_to_username': {}}}}}
        updates = {}
        self.namespace.update(async_get_all_descriptions=AsyncMock(return_value=descriptions),
                              async_set_service_schema=lambda hass, domain, name, schema: updates.update({name: schema}))
        for entry_id in ('one', 'two'):
            self.hass.data['donetick'][entry_id] = {'circle_members': self.members, 'coordinator': SimpleNamespace(data=[
                SimpleNamespace(id=42, name='Same task', assigned_to=7, project_id=3, is_active=True),
                SimpleNamespace(id=43, name='Archived', is_active=False)])}
        self.hass.auth = SimpleNamespace(async_get_users=AsyncMock(return_value=[]))
        self.hass.config_entries = SimpleNamespace(async_get_entry=lambda entry_id: SimpleNamespace(title='Local', data={}))
        self.hass.bus = SimpleNamespace(async_fire=Mock())
        await self.namespace['async_refresh_action_selectors'](self.hass)
        choices = updates['update_task']['fields']['task']['selector']['select']['options']
        self.assertEqual({choice['value'] for choice in choices}, {
            '#42 · alice · Same task · Project #3 · Local (one)',
            '#42 · alice · Same task · Project #3 · Local (two)'})
        self.assertEqual(len({choice['label'] for choice in choices}), 2)
        self.assertTrue(all('alice' in choice['label'] and 'Project #3' in choice['label'] for choice in choices))
        self.assertTrue(all(choice['label'].startswith('#42 · alice ·') for choice in choices))
        self.assertTrue(updates['update_task']['fields']['task']['selector']['select']['custom_value'])
        self.assertEqual(updates['update_task']['fields']['task_id'], {'selector': {'number': {}}})
        assignees = updates['update_task']['fields']['assigned_to_username']['selector']['select']['options']
        self.assertEqual(assignees, [
            {'value': 'one/alice', 'label': 'Alice · Local (one)'},
            {'value': 'two/alice', 'label': 'Alice · Local (two)'},
        ])

    async def test_reward_picker_lists_mapped_first_and_only_appends_unmapped_members(self):
        descriptions = {"donetick": {"redeem_reward": {"fields": {"claimant": {}, "user_id": {}}}}}
        update = Mock()
        self.namespace.update(async_get_all_descriptions=AsyncMock(return_value=descriptions),
                              async_set_service_schema=update)
        members = [
            SimpleNamespace(user_id=7, username="alice", display_name="Alice", is_active=True),
            SimpleNamespace(user_id=8, username="bob", display_name="Bob", is_active=True),
            SimpleNamespace(user_id=9, username="former", display_name="Former", is_active=False),
        ]
        for entry_id in ("one", "two"):
            self.hass.data["donetick"][entry_id] = {
                "coordinator": SimpleNamespace(data=[]), "circle_members": members,
            }
        entries = {
            "one": SimpleNamespace(title="First", data={"user_mapping": {
                "mapped": 7, "duplicate": 7, "inactive-ha": 8, "former": 9,
            }}),
            "two": SimpleNamespace(title="Second", data={}),
        }
        users = [
            SimpleNamespace(id=user_id, name=name, is_active=active, system_generated=False)
            for user_id, name, active in (
                ("duplicate", "ZZ duplicate", True), ("mapped", "Z mapped", True),
                ("inactive-ha", "Inactive HA", False), ("former", "Former member", True),
            )
        ]
        self.hass.auth = SimpleNamespace(async_get_users=AsyncMock(return_value=users))
        self.hass.config_entries = SimpleNamespace(async_get_entry=entries.get)
        self.hass.bus = SimpleNamespace(async_fire=Mock())
        await self.namespace["async_refresh_action_selectors"](self.hass)
        options = update.call_args.args[3]["fields"]["claimant"]["selector"]["select"]["options"]
        self.assertEqual([choice["value"] for choice in options], [
            "one/ha_user/mapped", "two/user_id/7", "one/user_id/8", "two/user_id/8",
        ])
        self.assertIn("Z mapped (Home Assistant) → Alice", options[0]["label"])
        self.assertNotIn("one/user_id/7", [choice["value"] for choice in options])

    async def test_create_task_assignees_show_display_names_without_changing_values(self):
        descriptions = {'donetick': {'create_task': {'fields': {'assigned_to_username': {}}}}}
        update = Mock()
        self.namespace.update(async_get_all_descriptions=AsyncMock(return_value=descriptions),
                              async_set_service_schema=update)
        self.hass.data['donetick']['one'] = {
            'coordinator': SimpleNamespace(data=[]),
            'circle_members': [
                SimpleNamespace(username=username, display_name=name, user_id=user_id, is_active=active)
                for user_id, (username, name, active) in enumerate([
                    ('family_jamie', ' Jamie ', True),
                    ('sam1', 'Sam', True),
                    ('sam2', 'Sam', True),
                    ('no_display_name', '  ', True),
                    ('former_member', 'Former member', False),
                ], start=1)
            ],
        }
        self.hass.auth = SimpleNamespace(async_get_users=AsyncMock(return_value=[]))
        self.hass.config_entries = SimpleNamespace(async_get_entry=lambda entry_id: SimpleNamespace(title='Local', data={}))
        self.hass.bus = SimpleNamespace(async_fire=Mock())
        await self.namespace['async_refresh_action_selectors'](self.hass)
        schema = update.call_args.args[3]
        choices = schema['fields']['assigned_to_username']['selector']['select']['options']
        self.assertEqual(choices, [
            {'value': 'one/family_jamie', 'label': 'Jamie'},
            {'value': 'one/no_display_name', 'label': 'no_display_name'},
            {'value': 'one/sam1', 'label': 'Sam (sam1)'},
            {'value': 'one/sam2', 'label': 'Sam (sam2)'},
        ])

    async def test_away_picker_prefers_mapped_ha_names_and_lists_each_member_once(self):
        descriptions = {'donetick': {action: {'fields': {'away_members': {}}}
                                     for action in ('set_away', 'end_away')}}
        update = Mock()
        self.namespace.update(async_get_all_descriptions=AsyncMock(return_value=descriptions),
                              async_set_service_schema=update)
        fallback = SimpleNamespace(user_id=8, username='fallback', display_name='Fallback', is_active=True)
        inactive = SimpleNamespace(user_id=9, username='former', display_name='Former', is_active=False)
        self.hass.data['donetick']['one'].update(
            coordinator=SimpleNamespace(data=[]), circle_members=[self.members[0], fallback, fallback, inactive])
        users = [
            SimpleNamespace(id=user_id, name=name, is_active=active, system_generated=False)
            for user_id, name, active in (
                ('ha1', 'Alice in HA', True), ('ha2', 'Other alias', True),
                ('ha3', 'Inactive HA alias', False), ('ha4', 'Former HA', True),
            )
        ]
        self.hass.auth = SimpleNamespace(async_get_users=AsyncMock(return_value=users))
        self.hass.config_entries = SimpleNamespace(async_get_entry=lambda entry_id: SimpleNamespace(
            title='Local', data={'user_mapping': {'ha1': 7, 'ha2': 7, 'ha3': 8, 'ha4': 9}},
        ))
        self.hass.bus = SimpleNamespace(async_fire=Mock())
        await self.namespace['async_refresh_action_selectors'](self.hass)
        self.assertEqual(update.call_count, 2)
        for update_call in update.call_args_list:
            choices = update_call.args[3]['fields']['away_members']['selector']['select']
            self.assertTrue(choices['multiple'])
            self.assertEqual(choices['options'], [
                {'value': 'one/7', 'label': 'Alice in HA'},
                {'value': 'one/8', 'label': 'Fallback'},
            ])

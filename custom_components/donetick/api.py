"""API client for Donetick."""
import logging
import asyncio
from datetime import date, datetime, time, timezone
import json
import re
from typing import List, Optional
import aiohttp
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.util import dt as dt_util

from .const import API_TIMEOUT
from .model import DonetickProject, DonetickTask, DonetickThing, DonetickMember, DonetickChoreHistory, DonetickReward
from .recurrence import build_recurrence_payload
from .task_properties import apply_task_properties
_LOGGER = logging.getLogger(__name__)

_DATE_ONLY_PATTERN = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def normalize_due_date(due_date: Optional[str]) -> Optional[str]:
    """Return a due date as RFC3339 text the external API stores as meant.

    The external API keeps a date on its own at the current UTC time of that
    day, which may already have passed, and refuses a date and time without an
    offset. A date on its own therefore means the end of that day in Home
    Assistant's time zone, so the task stays due on the day that was picked.
    async_update_task sends a date on its own the same way. A date and time
    without an offset is read in the same time zone; one with an offset keeps it.
    """
    if not due_date:
        return None
    text = due_date.strip()
    try:
        if _DATE_ONLY_PATTERN.fullmatch(text):
            moment = datetime.combine(date.fromisoformat(text), time(23, 59, 59))
        else:
            moment = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError as err:
        raise ValueError(f"Invalid due date {text!r}; use RFC3339 or YYYY-MM-DD") from err
    if moment.tzinfo is None:
        return moment.replace(tzinfo=dt_util.get_default_time_zone()).isoformat()
    # isoformat writes UTC as +00:00; a Z the caller gave is kept as it was.
    result = moment.isoformat()
    if text.endswith("Z") and result.endswith("+00:00"):
        return result[:-6] + "Z"
    return result

class DonetickApiClient:
    """API client for Donetick."""

    def __init__(self, base_url: str, token: str, session: aiohttp.ClientSession) -> None:
        """Initialize the API client."""
        self._base_url = base_url.rstrip('/')
        self._token = token
        self._session = session

    def _headers(self) -> dict:
        """Return headers for Donetick API requests."""
        return {
            "secretkey": f"{self._token}",
            "Content-Type": "application/json",
        }

    async def async_get_projects(self) -> List[DonetickProject]:
        """Get projects from Donetick."""
        headers = self._headers()

        try:
            async with self._session.get(
                f"{self._base_url}/api/v1/projects",
                headers=headers,
                timeout=API_TIMEOUT
            ) as response:
                response.raise_for_status()
                data = await response.json()

                if not isinstance(data, list):
                    _LOGGER.error("Unexpected response format from Donetick API")
                    return []

                return [DonetickProject.from_json(project) for project in data]

        except aiohttp.ClientError as err:
            _LOGGER.error("Error fetching projects from Donetick: %s", err)
            raise
        except (KeyError, ValueError, json.JSONDecodeError) as err:
            _LOGGER.error("Error parsing Donetick response: %s", err)
            return []

    async def async_get_tasks(self) -> List[DonetickTask]:
        """Get tasks from Donetick."""
        headers = self._headers()
        
        try:
            async with self._session.get(
                f"{self._base_url}/eapi/v1/chore",
                headers=headers,
                timeout=API_TIMEOUT
            ) as response:
                response.raise_for_status()
                data = await response.json()
                
                if not isinstance(data, list) :
                    _LOGGER.error("Unexpected response format from Donetick API")
                    return []
                
                return [DonetickTask.from_json(task) for task in data]
                
        except aiohttp.ClientError as err:
            _LOGGER.error("Error fetching tasks from Donetick: %s", err)
            raise
        except (KeyError, ValueError, json.JSONDecodeError) as err:
            _LOGGER.error("Error parsing Donetick response: %s", err)
            return []

    async def async_get_circle_members(self) -> List[DonetickMember]:
        """Get circle members from Donetick."""
        headers = self._headers()
        
        try:
            async with self._session.get(
                f"{self._base_url}/eapi/v1/circle/members",
                headers=headers,
                timeout=API_TIMEOUT
            ) as response:
                response.raise_for_status()
                data = await response.json()
                
                if not isinstance(data, list):
                    _LOGGER.error("Unexpected response format from Donetick circle members API")
                    return []
                
                return [DonetickMember.from_json(member) for member in data]
                
        except aiohttp.ClientError as err:
            _LOGGER.error("Error fetching circle members from Donetick: %s", err)
            raise
        except (KeyError, ValueError, json.JSONDecodeError) as err:
            _LOGGER.error("Error parsing Donetick circle members response: %s", err)
            return []

    async def async_get_rewards(self) -> List[DonetickReward]:
        """Fetch the active circle reward catalog."""
        async with self._session.get(f"{self._base_url}/api/v1/rewards", headers=self._headers(), timeout=API_TIMEOUT) as response:
            response.raise_for_status()
            payload = await response.json()
        if not isinstance(payload, list):
            raise ValueError("Unexpected reward catalog response")
        return [DonetickReward.from_json(item) for item in payload if item.get("isActive", True)]

    async def async_redeem_reward(self, reward_id: int, user_id: int | None = None) -> dict:
        """Request a reward for the API-token owner or an explicitly selected member."""
        async with self._session.post(f"{self._base_url}/api/v1/rewards/{reward_id}/redeem",
                                      headers=self._headers(), json={"userId": user_id} if user_id else {}, timeout=API_TIMEOUT) as response:
            await self._raise_for_status(response, "reward request")
            return await response.json()

    async def _async_away_request(self, method: str, suffix: str = "", **kwargs):
        async with self._session.request(
            method, f"{self._base_url}/api/v1/away{suffix}",
            headers=self._headers(), timeout=API_TIMEOUT, **kwargs,
        ) as response:
            if response.status >= 400:
                try:
                    error = await response.json()
                except (aiohttp.ContentTypeError, ValueError):
                    error = {}
                if isinstance(error, dict):
                    if error.get("code") == "insufficient_scope":
                        raise HomeAssistantError(
                            "Donetick denied API-token access to away mode. "
                            "Use a Donetick version that supports away mode for API tokens "
                            "and grant the token the required away permissions."
                        )
                    if error.get("error"):
                        raise HomeAssistantError(f"Donetick away mode: {error['error']}")
                response.raise_for_status()
            return (await response.json())["res"]

    async def async_set_away(
        self, user_ids: list[int], start_date: str, return_date: str | None, timezone: str,
    ) -> list[dict]:
        """Create an away period for each selected member."""
        return await self._async_away_request("POST", json={
            "userIds": user_ids, "startDate": start_date, "returnDate": return_date,
            "timezone": timezone,
        })

    async def async_get_away(self) -> list[dict]:
        """List scheduled and active away periods in the circle."""
        return await self._async_away_request("GET") or []

    async def async_end_away(self, period_id: int) -> dict:
        """End or cancel one away period."""
        return await self._async_away_request("POST", f"/{period_id}/end")

    async def async_adjust_member_points(self, circle_id: int, user_id: int, action: str, points: int) -> None:
        """Add or remove a member's points through Donetick's admin API."""
        if action not in ("add", "remove") or points <= 0:
            raise ValueError("Point adjustment must add or remove a positive whole number")
        async with self._session.post(
            f"{self._base_url}/api/v1/circles/{circle_id}/members/points/adjust",
            headers=self._headers(),
            json={"action": action, "points": points, "userId": user_id},
            timeout=API_TIMEOUT,
        ) as response:
            response.raise_for_status()

    async def async_get_things(self) -> List[DonetickThing]:
        """Get things from Donetick."""
        headers = self._headers()
        
        try:
            async with self._session.get(
                f"{self._base_url}/eapi/v1/things",
                headers=headers,
                timeout=API_TIMEOUT
            ) as response:
                response.raise_for_status()
                data = await response.json()
                
                if not isinstance(data, list):
                    _LOGGER.error("Unexpected response format from Donetick things API")
                    return []
                
                return [DonetickThing.from_json(thing) for thing in data]
                
        except aiohttp.ClientError as err:
            _LOGGER.error("Error fetching things from Donetick: %s", err)
            raise
        except (KeyError, ValueError, json.JSONDecodeError) as err:
            _LOGGER.error("Error parsing Donetick things response: %s", err)
            return []

    async def async_get_thing_state(self, thing_id: int) -> Optional[str]:
        """Get the current state of a thing."""
        headers = self._headers()
        
        try:
            async with self._session.get(
                f"{self._base_url}/eapi/v1/things/{thing_id}",
                headers=headers,
                timeout=API_TIMEOUT
            ) as response:
                response.raise_for_status()
                data = await response.json()
                return data.get("thing", {}).get("state")
                
        except aiohttp.ClientError as err:
            _LOGGER.error("Error fetching thing state from Donetick: %s", err)
            raise
        except (KeyError, ValueError, json.JSONDecodeError) as err:
            _LOGGER.error("Error parsing Donetick thing state response: %s", err)
            return None

    async def async_set_thing_state(self, thing_id: int, state: str) -> bool:
        """Set the state of a thing directly."""
        headers = self._headers()
        
        params = {"state": state}
        
        try:
            async with self._session.get(
                f"{self._base_url}/eapi/v1/things/{thing_id}/state",
                headers=headers,
                params=params,
                timeout=API_TIMEOUT
            ) as response:
                response.raise_for_status()
                return True
                
        except aiohttp.ClientError as err:
            _LOGGER.error("Error setting thing state in Donetick: %s", err)
            raise
        except Exception as err:
            _LOGGER.error("Error setting thing state: %s", err)
            return False

    async def async_change_thing_state(self, thing_id: int, new_state: str = None, increment: int = None) -> Optional[str]:
        """Change the state of a thing using the change endpoint."""
        headers = self._headers()
        
        params = {}
        if new_state is not None:
            params["set"] = new_state
        if increment is not None:
            params["op"] = increment
        
        try:
            async with self._session.get(
                f"{self._base_url}/eapi/v1/things/{thing_id}/state/change",
                headers=headers,
                params=params,
                timeout=API_TIMEOUT
            ) as response:
                response.raise_for_status()
                data = await response.json()
                return data.get("state")
                
        except aiohttp.ClientError as err:
            _LOGGER.error("Error changing thing state in Donetick: %s", err)
            raise
        except (KeyError, ValueError, json.JSONDecodeError) as err:
            _LOGGER.error("Error parsing Donetick change state response: %s", err)
            return None

    async def async_complete_task(self, choreId: int, completed_by: int = None) -> DonetickTask:
        """Complete a task"""
        headers = self._headers()

        # Add completed_by parameter if provided
        params = {}
        if completed_by:
            params["completedBy"] = completed_by
            _LOGGER.debug("Adding completedBy parameter: %d", completed_by)
        else:
            _LOGGER.debug("No completedBy parameter - using default")

        try:
            async with self._session.post(
                f"{self._base_url}/eapi/v1/chore/{choreId}/complete",
                headers=headers,
                params=params,
                timeout=API_TIMEOUT
            ) as response:
                # Relay Donetick's own refusal: the card shows this sentence on the row,
                # and a bare "400, message='Bad Request'" would not say who was refused.
                await self._raise_for_status(response, "completion")
                data = await response.json()
                return DonetickTask.from_json(data)

        except aiohttp.ClientError as err:
            _LOGGER.error("Error completing task in Donetick: %s", err)
            raise
        except (KeyError, json.JSONDecodeError) as err:
            _LOGGER.error("Error parsing Donetick complete task response: %s", err)
            raise
        except ValueError as err:
            # A refusal relayed by _raise_for_status, not a malformed response (which
            # JSONDecodeError above catches first): the caller shows it to the user.
            _LOGGER.debug("Donetick refused the completion: %s", err)
            raise

    async def async_complete_chore(self, chore_id: int, completed_by: int) -> None:
        """Complete a chore through the Full API, crediting completed_by.

        Unlike the external API, this endpoint lets a circle admin or manager credit
        any circle member, not only the chore's assignees.
        """
        try:
            async with self._session.post(
                f"{self._base_url}/api/v1/chores/{chore_id}/do",
                headers=self._headers(),
                json={"completedBy": completed_by},
                timeout=API_TIMEOUT,
            ) as response:
                # The body ({"res": <chore>}) is not needed.
                await self._raise_for_status(response, "completion")
        except aiohttp.ClientError as err:
            _LOGGER.error("Error completing chore in Donetick: %s", err)
            raise

    async def async_create_task(self, name: str, description: str = None, due_date: str = None, created_by: int = None, project_id: int = None) -> DonetickTask:
        """Create a one-time task attributed and assigned to created_by (or the token owner)."""
        headers = self._headers()

        # The task editor endpoint ignores createdBy and uses nextDueDate instead
        # of dueDate. The external API supports attribution and assigns the creator.
        payload = {"name": name}
        if description:
            payload["description"] = description
        due_date = normalize_due_date(due_date)
        if due_date:
            payload["dueDate"] = due_date
        if created_by:
            payload["createdBy"] = created_by
        if project_id:
            payload["projectId"] = project_id
        _LOGGER.debug("Creating task with payload: %s", json.dumps(payload))
        try:
            async with self._session.post(
                f"{self._base_url}/eapi/v1/chore",
                headers=headers,
                json=payload,
                timeout=API_TIMEOUT
            ) as response:
                response.raise_for_status()
                data = await response.json()
                _LOGGER.debug("New task: %s", data)
                return DonetickTask.from_json(data)

        except aiohttp.ClientError as err:
            _LOGGER.error("Error creating task in Donetick: %s", err)
            raise
        except (KeyError, ValueError, json.JSONDecodeError) as err:
            _LOGGER.error("Error parsing Donetick create task response: %s", err)
            raise

    async def _raise_for_status(self, response, operation: str) -> None:
        """Expose known server errors without echoing proxy responses."""
        if response.status in (400, 403):
            try:
                error_data = await response.json()
            except (aiohttp.ClientError, ValueError):
                error_data = None
            if isinstance(error_data, dict):
                reason = error_data.get("error")
                if isinstance(reason, str):
                    # Donetick's task editor and assignee endpoints prefix the reason.
                    reason = reason.removeprefix("You cannot edit this chore: ")
                if response.status == 400 and reason in (
                    "User is not assigned to chore",
                    "Chore is out of completion window",
                    "Not enough points to redeem this reward",
                    "Selected user is not an active member of this circle",
                ):
                    raise ValueError(f"Donetick denied the {operation} (400): {reason}")
                if response.status == 403 and reason in (
                    "Only plus members can access this endpoint",
                    "You can only update your own chores",
                    "You can only delete your own chores",
                    "user does not have permission to edit this chore",
                    "chore has been modified by another user, please refresh and try again",
                    "updatedAt is in the future and cannot be used to edit the chore",
                    "Only the chore creator or a circle admin/manager can update this chore",
                    "Only the chore creator or a circle admin/manager can delete this chore",
                    "You are not allowed to delete this history",
                    "You are not allowed to complete this action, either you are not admin or the completed by user is not in the circle",
                    "The selected user cannot see this task",
                    "Insufficient permissions for impersonation",
                    "Only admins or managers can request a reward for another member",
                ):
                    raise ValueError(f"Donetick denied the {operation} (403): {reason}")
        response.raise_for_status()

    async def async_update_task(self, task_id: int, name: str = None, description: str = None, due_date: str = None, force_unarchive: bool = False) -> DonetickTask:
        """Update an existing task"""
        headers = self._headers()

        payload = {}
        if name:
            payload["name"] = name
        if description is not None:  # Allow empty string to clear description
            payload["description"] = description
        if due_date and _DATE_ONLY_PATTERN.fullmatch(due_date.strip()):
            # The external API puts a bare date at the current UTC time of that
            # day, which may already have passed, so the task would be overdue
            # on the day it was moved to. Send the end of the day instead.
            due_date = normalize_due_date(due_date)
        if due_date:
            payload["dueDate"] = due_date
        if force_unarchive:
            payload["forceUnarchive"] = True

        if not payload:
            raise ValueError("At least one field must be provided for update")

        try:
            async with self._session.put(
                f"{self._base_url}/eapi/v1/chore/{task_id}",
                headers=headers,
                json=payload,
                timeout=API_TIMEOUT
            ) as response:
                await self._raise_for_status(response, "update")
                data = await response.json()
                task = DonetickTask.from_json(data)
                if due_date:
                    requested_date = datetime.fromisoformat(due_date.replace("Z", "+00:00"))
                    if task.next_due_date is None or task.next_due_date != requested_date:
                        raise ValueError("Donetick did not apply the requested due date")
                if force_unarchive and not task.is_active:
                    raise ValueError("Donetick did not reactivate the task; update the Donetick server")
                return task

        except aiohttp.ClientError as err:
            _LOGGER.error("Error updating task in Donetick: %s", err)
            raise
        except (KeyError, ValueError, json.JSONDecodeError) as err:
            _LOGGER.error("Error parsing Donetick update task response: %s", err)
            raise

    async def _async_get_editor_task(self, task_id: int) -> dict:
        """Fetch the complete editor model, rather than the timing-only details."""
        async with self._session.get(
            f"{self._base_url}/api/v1/chores/{task_id}",
            headers=self._headers(), timeout=API_TIMEOUT,
        ) as response:
            await self._raise_for_status(response, "recurrence update")
            data = await response.json()
        task = data.get("res", data) if isinstance(data, dict) else None
        if not isinstance(task, dict) or task.get("id") != task_id:
            raise ValueError("Unable to fetch the current task for recurrence editing")
        return task

    async def async_update_task_recurrence(self, task_id: int, recurrence: dict, default_timezone: str,
                                         name=None, description=None, due_date=None, force_unarchive=False,
                                         properties=None) -> DonetickTask:
        """Use the task editor, retaining its current values and concurrency token."""
        task = await self._async_get_editor_task(task_id)
        payload = build_recurrence_payload(task, recurrence, default_timezone, name=name,
                                           description=description, due_date=due_date,
                                           force_unarchive=force_unarchive)
        if properties:
            payload = apply_task_properties(payload, properties)
        async with self._session.put(
            f"{self._base_url}/api/v1/chores/",
            headers=self._headers(), json=payload, timeout=API_TIMEOUT,
        ) as response:
            await self._raise_for_status(response, "recurrence update")
        updated_data = await self._async_get_editor_task(task_id)
        updated = DonetickTask.from_json(updated_data)
        if properties:
            for key in ("points", "priority", "assignedTo"):
                if key in payload and updated_data.get(key) != payload[key]:
                    raise ValueError(f"Donetick did not apply {key} for task {task_id}; refresh the task")
            if "reminders" in properties:
                expected_templates = payload.get("notificationMetadata", {}).get("templates", [])
                actual_templates = (updated_data.get("notificationMetadata") or {}).get("templates", [])
                if updated_data.get("notification") != bool(expected_templates) or actual_templates != expected_templates:
                    raise ValueError(f"Donetick did not apply reminders for task {task_id}; refresh the task")
        expected_metadata = {key: value for key, value in (payload["frequencyMetadata"] or {}).items()
                             if value not in (None, "", [])}
        actual_metadata = {key: value for key, value in (updated.frequency_metadata or {}).items()
                           if value not in (None, "", [])}
        if (updated.frequency_type != payload["frequencyType"]
                or updated_data.get("frequency") != payload["frequency"]
                or updated.is_rolling != payload["isRolling"]
                or actual_metadata != expected_metadata):
            raise ValueError("Donetick did not apply the requested repeat schedule; refresh the task")
        if due_date and updated.next_due_date != datetime.fromisoformat(payload["nextDueDate"].replace("Z", "+00:00")):
            raise ValueError("Donetick did not apply the requested first due date")
        if force_unarchive and not updated.is_active:
            raise ValueError("Donetick did not reactivate the task")
        return updated

    async def async_assign_task(self, task_id: int, assigned_to: int | None) -> None:
        """Assign a task to a user, or to Anyone when assigned_to is None."""
        # The assignee endpoint cannot clear assignments. Fetch the full task for
        # the editor API so recurrence, labels, subtasks and triggers are retained.
        async with self._session.get(
            f"{self._base_url}/api/v1/chores/{task_id}",
            headers=self._headers(), timeout=API_TIMEOUT,
        ) as response:
            response.raise_for_status()
            data = await response.json()
        task = data.get("res", data)
        if not isinstance(task, dict) or task.get("id") != task_id:
            raise ValueError("Unable to fetch the current task for reassignment")

        assignees = [assignee for assignee in task.get("assignees") or [] if isinstance(assignee, dict)]
        already_eligible = any(assignee.get("userId") == assigned_to for assignee in assignees)
        if assigned_to is None or task.get("assignStrategy") == "no_assignee" or not already_eligible:
            payload = dict(task)
            payload["assignedTo"] = assigned_to
            if assigned_to is None:
                payload["assignStrategy"] = "no_assignee"
                payload["assignees"] = []
            elif task.get("assignStrategy") == "no_assignee" or not assignees:
                payload["assignStrategy"] = "keep_last_assigned"
                payload["assignees"] = [{"userId": assigned_to}]
            elif len(assignees) == 1:
                # A single-person list is replaced, keeping its strategy. Adding
                # the new member would turn it into a rotation of two.
                payload["assignees"] = [{"userId": assigned_to}]
            else:
                # The dedicated endpoint only accepts existing assignees. Add
                # the selected member without discarding the rotation's users.
                payload["assignees"] = [*assignees, {"userId": assigned_to}]
            payload["labelsV2"] = [{"id": label["id"]} for label in task.get("labelsV2") or []]
            # Use the fetched updatedAt to retain Donetick's concurrent-edit check.
            if not payload.get("updatedAt"):
                raise ValueError("Task has no update timestamp; refresh before reassigning")
            thing = task.get("thingChore")
            if thing:
                payload["thingTrigger"] = {
                    "thingID": thing["thingId"], "triggerState": thing["triggerState"],
                    "condition": thing.get("condition", ""),
                }
            async with self._session.put(
                f"{self._base_url}/api/v1/chores/",
                headers=self._headers(), json=payload, timeout=API_TIMEOUT,
            ) as response:
                await self._raise_for_status(response, "reassignment")
            return

        payload = {
            "assignee": assigned_to,
            "updatedAt": datetime.now(timezone.utc).isoformat(),
        }

        try:
            async with self._session.put(
                f"{self._base_url}/api/v1/chores/{task_id}/assignee",
                headers=self._headers(),
                json=payload,
                timeout=API_TIMEOUT,
            ) as response:
                await self._raise_for_status(response, "reassignment")
        except aiohttp.ClientError as err:
            _LOGGER.error("Error assigning Donetick task %d: %s", task_id, err)
            raise

    async def async_reschedule_task(self, task_id: int) -> DonetickTask:
        """Use Donetick's scheduler to skip to the next occurrence."""
        async with self._session.post(
            f"{self._base_url}/api/v1/chores/{task_id}/skip",
            headers=self._headers(), timeout=API_TIMEOUT,
        ) as response:
            await self._raise_for_status(response, "reschedule")
            data = await response.json()
            return DonetickTask.from_json(data["res"])

    async def async_skip_task(self, choreId: int, completed_by: int = None) -> DonetickTask:
        """Skip a task, advancing to the next scheduled occurrence without recording a completion."""
        headers = self._headers()
        if completed_by:
            # The full API records the token owner unless it is asked to act as
            # another circle member through this header.
            headers["X-Impersonate-User-ID"] = str(completed_by)

        try:
            async with self._session.post(
                f"{self._base_url}/api/v1/chores/{choreId}/skip",
                headers=headers,
                timeout=API_TIMEOUT
            ) as response:
                await self._raise_for_status(response, "skip")
                data = await response.json()
                return DonetickTask.from_json(data["res"])

        except aiohttp.ClientError as err:
            _LOGGER.error("Error skipping task in Donetick: %s", err)
            raise
        except (KeyError, ValueError, json.JSONDecodeError) as err:
            _LOGGER.error("Error parsing Donetick skip task response: %s", err)
            raise

    async def async_delete_task(self, task_id: int) -> bool:
        """Delete a task"""
        headers = self._headers()

        try:
            async with self._session.delete(
                f"{self._base_url}/eapi/v1/chore/{task_id}",
                headers=headers,
                timeout=API_TIMEOUT
            ) as response:
                await self._raise_for_status(response, "delete")
                return True

        except aiohttp.ClientError as err:
            _LOGGER.error("Error deleting task in Donetick: %s", err)
            raise
        except Exception as err:
            _LOGGER.error("Error deleting task: %s", err)
            raise

    async def async_get_task_detail(self, task_id: int) -> Optional[DonetickTask]:
        """Get detailed task timing data when the full API endpoint is available."""
        try:
            async with self._session.get(
                f"{self._base_url}/api/v1/chores/{task_id}/details",
                headers=self._headers(),
                timeout=API_TIMEOUT
            ) as response:
                if response.status in (401, 403, 404):
                    _LOGGER.debug("Donetick task detail endpoint unavailable: HTTP %s", response.status)
                    return None

                response.raise_for_status()
                data = await response.json()
                detail = data.get("res", data) if isinstance(data, dict) else data

                if not isinstance(detail, dict):
                    _LOGGER.debug("Unexpected Donetick task detail response format")
                    return None

                return DonetickTask.from_json(detail)

        except (aiohttp.ClientError, asyncio.TimeoutError) as err:
            _LOGGER.debug("Unable to fetch Donetick task detail %d: %s", task_id, err)
            return None
        except (KeyError, ValueError, json.JSONDecodeError) as err:
            _LOGGER.debug("Unable to parse Donetick task detail %d: %s", task_id, err)
            return None

    async def async_get_task_history(self, days: int = 30, include_members: bool = True) -> List[DonetickChoreHistory]:
        """Get recent chore history when the full API endpoint is available."""
        params = {
            "limit": max(days, 1),
            "members": "true" if include_members else "false",
        }

        try:
            async with self._session.get(
                f"{self._base_url}/api/v1/chores/history",
                headers=self._headers(),
                params=params,
                timeout=API_TIMEOUT
            ) as response:
                if response.status in (401, 403, 404):
                    _LOGGER.debug("Donetick task history endpoint unavailable: HTTP %s", response.status)
                    return []

                response.raise_for_status()
                data = await response.json()
                history = data.get("res", data) if isinstance(data, dict) else data

                if not isinstance(history, list):
                    _LOGGER.debug("Unexpected Donetick task history response format")
                    return []

                return DonetickChoreHistory.from_json_list(history)

        except (aiohttp.ClientError, asyncio.TimeoutError) as err:
            _LOGGER.debug("Unable to fetch Donetick task history: %s", err)
            return []
        except (KeyError, ValueError, json.JSONDecodeError) as err:
            _LOGGER.debug("Unable to parse Donetick task history: %s", err)
            return []

    async def async_get_task_history_entries(self, task_id: int) -> List[DonetickChoreHistory]:
        """Get one task's history, most recently updated first."""
        async with self._session.get(
            f"{self._base_url}/api/v1/chores/{task_id}/history",
            headers=self._headers(),
            timeout=API_TIMEOUT
        ) as response:
            response.raise_for_status()
            data = await response.json()
            history = data.get("res", data) if isinstance(data, dict) else data
            if not isinstance(history, list):
                raise ValueError("Unexpected Donetick task history response format")
            return DonetickChoreHistory.from_json_list(history)

    async def async_delete_task_history(self, task_id: int, history_id: int) -> bool:
        """Delete one history entry of a task, e.g. to undo a completion."""
        async with self._session.delete(
            f"{self._base_url}/api/v1/chores/{task_id}/history/{history_id}",
            headers=self._headers(),
            timeout=API_TIMEOUT
        ) as response:
            await self._raise_for_status(response, "history deletion")
            return True

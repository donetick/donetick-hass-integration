"""Home Assistant actions for Donetick away periods."""

from datetime import datetime
import logging
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import aiohttp
import voluptuous as vol

from homeassistant.exceptions import HomeAssistantError, ServiceValidationError
from homeassistant.helpers import config_validation as cv

from .const import CONF_USER_MAPPING, DOMAIN

SERVICE_SET_AWAY = "set_away"
SERVICE_END_AWAY = "end_away"

_LOGGER = logging.getLogger(__name__)

_AWAY_FIELDS = {
    vol.Optional("away_members"): vol.All(cv.ensure_list, [cv.string], vol.Length(min=1)),
    vol.Optional("config_entry_id"): cv.string,
}
SET_AWAY_SCHEMA = vol.Schema({
    **_AWAY_FIELDS,
    vol.Optional("start_date"): cv.date,
    vol.Optional("return_date"): cv.date,
    vol.Optional("timezone"): cv.string,
})
END_AWAY_SCHEMA = vol.Schema({
    **_AWAY_FIELDS,
    vol.Optional("period_id"): vol.All(vol.Coerce(int), vol.Range(min=1)),
})


async def async_away_action(hass, call, resolve_entry):
    """Set or end away periods using the selected integration's API token."""
    data = call.data
    member_ids = set()
    scoped_entry = None
    period_id = data.get("period_id")
    selections = data.get("away_members", [])
    if period_id is not None and selections:
        raise ServiceValidationError("Choose members or an away period ID.")

    for selection in selections:
        entry_id, separator, value = selection.partition("/")
        try:
            member_id = int(value)
        except ValueError as err:
            raise ServiceValidationError("Choose a Donetick member from the picker.") from err
        if not entry_id or not separator or member_id < 1:
            raise ServiceValidationError("Choose a Donetick member from the picker.")
        if scoped_entry is not None and scoped_entry != entry_id:
            raise ServiceValidationError("Choose members from the same Donetick integration.")
        scoped_entry = entry_id
        member_ids.add(member_id)

    selector = data.get("config_entry_id") or scoped_entry
    loaded = hass.data[DOMAIN]
    if selector is None:
        if len(loaded) != 1:
            raise ServiceValidationError("Choose the Donetick integration for this away action.")
        selector = next(iter(loaded))
    entry = await resolve_entry(hass, selector)
    if entry is None or (scoped_entry is not None and scoped_entry != entry.entry_id):
        raise ServiceValidationError("Choose the Donetick integration that contains the selected members.")

    if not member_ids and period_id is None:
        member_id = entry.data.get(CONF_USER_MAPPING, {}).get(call.context.user_id)
        if type(member_id) is not int or member_id < 1:
            raise ServiceValidationError(
                "Choose a Donetick member. This action has no mapped Home Assistant caller."
            )
        member_ids.add(member_id)

    config = loaded[entry.entry_id]
    client = config["client"]
    periods = []
    try:
        if call.service == SERVICE_SET_AWAY:
            timezone = data.get("timezone", hass.config.time_zone)
            try:
                zone = await hass.async_add_executor_job(ZoneInfo, timezone)
            except (ZoneInfoNotFoundError, ValueError) as err:
                raise ServiceValidationError(f"Unknown timezone: {timezone}") from err
            start = data.get("start_date") or datetime.now(zone).date()
            return_date = data.get("return_date")
            if return_date is not None and return_date <= start:
                raise ServiceValidationError("The return date must be after the start date.")
            periods = await client.async_set_away(
                sorted(member_ids), start.isoformat(),
                return_date.isoformat() if return_date is not None else None, timezone,
            )
        else:
            period_ids = [period_id] if period_id is not None else [
                period["id"] for period in await client.async_get_away()
                if period["userId"] in member_ids
            ]
            for away_id in period_ids:
                periods.append(await client.async_end_away(away_id))
    except (aiohttp.ClientError, TimeoutError, ValueError, KeyError) as err:
        raise HomeAssistantError(f"Donetick away request failed: {err}") from err
    finally:
        if periods:
            try:
                await config["coordinator"].async_request_refresh()
            except Exception:
                _LOGGER.warning("Away periods changed, but Donetick task refresh failed", exc_info=True)
    return {"periods": periods, "config_entry_id": entry.entry_id}

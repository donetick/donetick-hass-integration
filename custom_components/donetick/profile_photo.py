"""Serve locally stored Donetick profile photos through Home Assistant."""

import asyncio
import re

from aiohttp import ClientError, web
from homeassistant.components.http import KEY_HASS, HomeAssistantView
from homeassistant.helpers.aiohttp_client import async_get_clientsession

from .const import API_TIMEOUT, CONF_URL, DOMAIN

_MAX_PHOTO_BYTES = 5 * 1024 * 1024
_PROFILE_KEY = re.compile(r"(?:[\w.-]+/)*(profiles/(?:(?P<owner>[0-9]+)/)?[\w-]+\.(?:jpe?g|png))", re.ASCII)


class DonetickProfilePhotoView(HomeAssistantView):
    """Serve a circle member's current photo to a logged-in dashboard."""

    url = "/api/donetick/profile-photo/{entry_id}/{user_id}"
    name = "api:donetick:profile_photo"
    requires_auth = True

    async def get(self, request: web.Request, entry_id: str, user_id: str) -> web.Response:
        """Fetch a known member's image from the configured Donetick instance."""
        hass = request.app[KEY_HASS]
        config = hass.data.get(DOMAIN, {}).get(entry_id)
        if not config:
            raise web.HTTPNotFound()

        member = next((m for m in config["circle_members"] if str(m.user_id) == user_id), None)
        image = request.query.get("image")
        if not member or not image or member.image != image:
            raise web.HTTPNotFound()

        # Use the canonical key for legacy paths such as uploads/profiles/...
        match = _PROFILE_KEY.fullmatch(image)
        if not match or match["owner"] not in (None, user_id):
            raise web.HTTPNotFound()

        base_url = config[CONF_URL].rstrip("/")
        session = async_get_clientsession(hass)
        try:
            async with session.get(
                f"{base_url}/api/v1/assets/{match[1]}",
                allow_redirects=False,
                timeout=API_TIMEOUT,
            ) as response:
                if response.status != 200:
                    raise web.HTTPNotFound()
                body = bytearray()
                async for chunk in response.content.iter_chunked(64 * 1024):
                    body.extend(chunk)
                    if len(body) > _MAX_PHOTO_BYTES:
                        raise web.HTTPNotFound()
        except (ClientError, asyncio.TimeoutError) as err:
            raise web.HTTPBadGateway() from err

        if body.startswith(b"\x89PNG\r\n\x1a\n"):
            content_type = "image/png"
        elif body.startswith(b"\xff\xd8\xff"):
            content_type = "image/jpeg"
        else:
            raise web.HTTPNotFound()

        return web.Response(
            body=bytes(body),
            content_type=content_type,
            headers={"Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff"},
        )

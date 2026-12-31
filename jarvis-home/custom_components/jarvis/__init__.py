"""Zara's Jarvis inside Home Assistant, for the Echo: hearing, thinking and voice all come from the brain online.

Nothing heavy runs here. Only room commands are done on this computer, by room.py, which is the laptop's own file.
"""
import asyncio
import logging

import aiohttp
from homeassistant.components.tts import generate_media_source_id
from homeassistant.const import Platform
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.aiohttp_client import async_get_clientsession

from . import room
from .const import DOMAIN

LOG = logging.getLogger(__name__)
URL = "https://lzqwpqivyihldrikccyq.supabase.co/functions/v1/jarvis/"
PLATFORMS = [Platform.CONVERSATION, Platform.STT, Platform.TTS]
SORRY = "Something went wrong on my side. Try again in a minute."


class Brain:
    def __init__(self, hass, key):
        self.hass, self.key = hass, key
        room.call = self.home                # room.py normally goes over the network with a token; in here it doesn't need either

    async def post(self, route, **body):
        """Raises aiohttp.ClientError or TimeoutError if the brain can't be reached or refuses."""
        async with async_get_clientsession(self.hass).post(
            URL + route, json=body, headers={"Authorization": f"Bearer {self.key}"}, timeout=aiohttp.ClientTimeout(total=60)
        ) as reply:
            reply.raise_for_status()
            return await reply.json()

    async def ask(self, text):
        """What to say back, always something, and whether to keep listening for more."""
        try:
            reply = await self.post("ask", text=text)
        except aiohttp.ClientResponseError as e:
            LOG.warning("The brain answered %s", e.status)
            return ("Jarvis doesn't know this Home Assistant yet." if e.status == 401 else SORRY), False
        except (aiohttp.ClientError, TimeoutError) as e:
            LOG.warning("Can't reach the brain: %s", type(e).__name__)
            return "I can't reach the internet right now.", False
        listen = bool(reply.get("listen"))
        if not reply.get("room"):
            return reply.get("answer") or SORRY, listen
        try:
            return await self.hass.async_add_executor_job(room.do, reply["room"]), listen
        except room.Problem as e:            # a plain sentence for Zara
            return str(e), listen
        except Exception:
            LOG.exception("The room failed")
            return "Something went wrong with the room.", False

    async def speak_first(self):
        """Ask the brain now and then if there is something to say, and say it on the Echo. The brain keeps it quiet at night."""
        await asyncio.sleep(60)              # let the Echo connect after a restart
        while True:
            again = 300                      # after a problem, wait a bit longer
            try:
                news = await self.post("news", room=True)
                if news.get("room"):           # sent from Zara's phone or the hub
                    try:
                        await self.hass.async_add_executor_job(room.do, news["room"])
                    except room.Problem as e:
                        LOG.warning("A command from the phone failed: %s", e)
                again = min(3600, max(30, int(news.get("again") or 300)))
                echoes = [s.entity_id for s in self.hass.states.async_all("assist_satellite")
                          if s.state == "idle" and s.attributes.get("supported_features", 0) & 1]      # 1: it can announce
                if news.get("say") and echoes:
                    await self.hass.services.async_call("assist_satellite", "announce", {"entity_id": echoes, **self.as_sound(news["say"])}, blocking=True)
                elif news.get("say"):
                    LOG.warning("There was news, but no Echo was free to say it")
            except (aiohttp.ClientError, TimeoutError, HomeAssistantError) as e:
                LOG.warning("Speaking first failed: %s", e)
            except Exception:
                LOG.exception("Speaking first failed")
            await asyncio.sleep(again)

    def as_sound(self, words):
        """The words as a sound link. Home Assistant converts links to the sound the Echo can play, but sends plain words as MP3, which the Echo turns into noise."""
        voice = next((e.entity_id for e in er.async_get(self.hass).entities.values() if e.domain == "tts" and e.platform == DOMAIN), None)
        return {"media_id": generate_media_source_id(self.hass, words, engine=voice)} if voice else {"message": words}

    def home(self, path, body=None):
        """What room.py asks of Home Assistant. Runs in a worker thread."""
        return asyncio.run_coroutine_threadsafe(self.home_async(path, body), self.hass.loop).result(timeout=15)

    async def home_async(self, path, body):
        if path == "states":
            return [{"entity_id": s.entity_id, "state": s.state, "attributes": dict(s.attributes)}
                    for s in self.hass.states.async_all(("media_player", "switch", "light"))]
        _, domain, service = path.split("/")
        service, _, answer = service.partition("?")
        try:
            found = await self.hass.services.async_call(domain, service, body, blocking=True, return_response=bool(answer))
        except HomeAssistantError as e:
            raise room.Problem("Home Assistant couldn't do that. The device may be off.") from e
        # the same shape as Home Assistant gives the laptop over the network
        return {"service_response": {k: v.as_dict() if hasattr(v, "as_dict") else v for k, v in (found or {}).items()}}


async def async_setup_entry(hass, entry):
    entry.runtime_data = Brain(hass, entry.data["key"])
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    entry.async_create_background_task(hass, entry.runtime_data.speak_first(), "jarvis speaks first")
    return True


async def async_unload_entry(hass, entry):
    return await hass.config_entries.async_unload_platforms(entry, PLATFORMS)

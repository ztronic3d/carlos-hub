"""The voice. Home Assistant keeps each sentence it has said, so repeats like "Paused." cost nothing."""
import base64
import logging

import aiohttp
from homeassistant.components import tts

LOG = logging.getLogger(__name__)


async def async_setup_entry(hass, entry, async_add_entities):
    async_add_entities([JarvisVoice(entry)])


class JarvisVoice(tts.TextToSpeechEntity):
    _attr_name = "Jarvis"
    _attr_supported_languages = ["en"]
    _attr_default_language = "en"

    def __init__(self, entry):
        self.brain = entry.runtime_data
        self._attr_unique_id = f"{entry.entry_id}-tts"

    async def async_get_tts_audio(self, message, language, options):
        try:
            sound = await self.brain.post("say", text=message)
        except (aiohttp.ClientError, TimeoutError) as e:
            LOG.warning("The voice failed: %s", e)
            return None, None
        return sound["type"], base64.b64decode(sound["audio"])

"""Hearing: the few seconds after the wake word go to the free speech-to-text the laptop uses too."""
import base64
import io
import logging
import wave

import aiohttp
from homeassistant.components import stt

LOG = logging.getLogger(__name__)
MOST = 16000 * 2 * 30                        # 30 seconds


async def async_setup_entry(hass, entry, async_add_entities):
    async_add_entities([JarvisHearing(entry)])


class JarvisHearing(stt.SpeechToTextEntity):
    _attr_name = "Jarvis"
    supported_languages = ["en"]
    supported_formats = [stt.AudioFormats.WAV]
    supported_codecs = [stt.AudioCodecs.PCM]
    supported_bit_rates = [stt.AudioBitRates.BITRATE_16]
    supported_sample_rates = [stt.AudioSampleRates.SAMPLERATE_16000]
    supported_channels = [stt.AudioChannels.CHANNEL_MONO]

    def __init__(self, entry):
        self.brain = entry.runtime_data
        self._attr_unique_id = f"{entry.entry_id}-stt"

    async def async_process_audio_stream(self, metadata, stream):
        sound = bytearray()
        async for piece in stream:           # raw sound, without a header
            if len(sound) < MOST:
                sound += piece
        file = io.BytesIO()
        with wave.open(file, "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(16000)
            w.writeframes(bytes(sound[:MOST]))
        try:
            heard = (await self.brain.post("hear", audio=base64.b64encode(file.getvalue()).decode()))["heard"]
        except (aiohttp.ClientError, TimeoutError) as e:
            LOG.warning("Hearing failed: %s", e)
            return stt.SpeechResult(None, stt.SpeechResultState.ERROR)
        return stt.SpeechResult(heard, stt.SpeechResultState.SUCCESS)

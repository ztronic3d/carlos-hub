"""Hearing: the few seconds after the wake word go to the free speech-to-text the laptop uses too."""
import array
import asyncio
import base64
import io
import logging
import math
import time
import wave

import aiohttp
from homeassistant.components import stt

LOG = logging.getLogger(__name__)
MOST = 16000 * 2 * 30                        # 30 seconds



def clearness(sound):
    """How far a voice stands out from the room, in decibels. The laptop's copy of this in jarvis.py must stay the same."""
    samples = array.array("h", bytes(sound[:len(sound) // 2 * 2]))
    pieces = sorted(math.sqrt(sum(s * s for s in samples[i:i + 1280]) / 1280) for i in range(0, len(samples) - 1279, 1280)) or [0.0]
    return round(20 * math.log10((pieces[int(len(pieces) * 0.9)] + 1) / (pieces[int(len(pieces) * 0.1)] + 1)), 1)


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
        woke = time.monotonic()
        # the laptop may have heard "Hey Jarvis" too. The brain lets only the one that heard Zara best answer
        self.brain.hass.async_create_background_task(self.awake(), "jarvis is listening")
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
            level = await asyncio.to_thread(clearness, sound[:MOST])
            heard = (await self.brain.post("hear", audio=base64.b64encode(file.getvalue()).decode(),
                                           woke={"ago": round((time.monotonic() - woke) * 1000), "level": level}))["heard"]
        except (aiohttp.ClientError, TimeoutError) as e:
            LOG.warning("Hearing failed: %s", e)
            return stt.SpeechResult(None, stt.SpeechResultState.ERROR)
        return stt.SpeechResult(heard, stt.SpeechResultState.SUCCESS)      # nothing heard: the laptop answers, and the Echo stays quiet

    async def awake(self):
        try:
            await self.brain.post("wake")
        except (aiohttp.ClientError, TimeoutError) as e:
            LOG.warning("Couldn't say that the Echo is listening: %s", type(e).__name__)

"""Makes this Home Assistant's own key. Only its fingerprint (a hash) is shown, and that is all the brain stores."""
import hashlib
import secrets

from homeassistant.config_entries import ConfigFlow

from .const import DOMAIN


class JarvisConfigFlow(ConfigFlow, domain=DOMAIN):
    VERSION = 1
    key = None

    async def async_step_user(self, user_input=None):
        if user_input is not None and self.key:
            return self.async_create_entry(title="Jarvis", data={"key": self.key})
        self.key = self.key or secrets.token_hex(32)
        return self.async_show_form(step_id="user", description_placeholders={"fingerprint": hashlib.sha256(self.key.encode()).hexdigest()})

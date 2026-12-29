"""Thinking: Home Assistant hands Jarvis the words and gets back what to say."""
from homeassistant.components import conversation
from homeassistant.const import MATCH_ALL
from homeassistant.helpers import intent


async def async_setup_entry(hass, entry, async_add_entities):
    async_add_entities([JarvisConversation(entry)])


class JarvisConversation(conversation.ConversationEntity):
    _attr_name = "Jarvis"

    def __init__(self, entry):
        self.brain = entry.runtime_data
        self.turns = {}
        self._attr_unique_id = f"{entry.entry_id}-conversation"

    @property
    def supported_languages(self):
        return MATCH_ALL

    async def _async_handle_message(self, user_input, chat_log):
        answer, listen = await self.brain.ask(user_input.text)
        # so a TV that keeps talking can't keep Jarvis going: after six in a row, it needs "Hey Jarvis" again
        chat = chat_log.conversation_id
        self.turns = {chat: self.turns.get(chat, 0) + 1}
        listen = listen and self.turns[chat] < 6
        chat_log.async_add_assistant_content_without_tools(conversation.AssistantContent(agent_id=user_input.agent_id, content=answer))
        response = intent.IntentResponse(language=user_input.language)
        response.async_set_speech(answer)
        return conversation.ConversationResult(response=response, conversation_id=chat_log.conversation_id,
                                               continue_conversation=listen or answer.rstrip().endswith("?"))  # keep listening for more, and after a question

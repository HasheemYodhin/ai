from dabba.providers.base import ModelInfo
from dabba.providers.chat_completions_provider import ChatCompletionsProvider


def _model(model_id, name, tier, description, *, vision=True):
    return ModelInfo(
        f"freemodel/{model_id}",
        name,
        "freemodel",
        tier,
        f"{description} Included in the FreeModel free plan.",
        # The free plan caps prompts at about 128,000 tokens.
        context_window=128_000,
        supports_thinking=True,
        supports_vision=vision,
    )


MODELS = [
    _model(
        "deepseek-v4.1-flash-1017",
        "DeepSeek V4.1 Flash 1017",
        "low",
        "Everyday chat, coding, and automation.",
    ),
    _model(
        "claude-haiku-5.5",
        "Claude Haiku 5.5",
        "low",
        "Fast writing and coding assistance.",
    ),
    _model(
        "glm-5.3-flash",
        "GLM-5.3 Flash",
        "low",
        "Efficient reasoning and tool calling.",
        vision=False,
    ),
    _model("grok-4.7", "Grok 4.7", "medium", "General multimodal reasoning."),
    _model(
        "gpt-6.2-astra",
        "GPT-6.2 Astra",
        "high",
        "Complex reasoning and coding. Uses 1.5× free-plan tokens.",
    ),
]


class FreeModelProvider(ChatCompletionsProvider):
    name = "freemodel"
    base_url = "https://freemodel.in/v1"
    key_env = "FREEMODEL_API_KEY"

    def _params(self, messages, model, max_tokens, temperature, options):
        return super()._params(
            messages, model.removeprefix("freemodel/"), max_tokens, temperature, options
        )

    def list_models(self):
        return MODELS

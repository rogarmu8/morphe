// OpenRouter, through its OpenAI-compatible API. Credentials: OPENROUTER_API_KEY, else the key `morphe login` saved.
// Windows differ by model: set MORPHE_WINDOW for yours.
import { PROVIDERS, stored } from "../auth.ts";
import openai from "./openai.ts";

export default (model: string) => openai(model, { provider: "openrouter", baseURL: PROVIDERS.openrouter.baseURL,
  apiKey: process.env.OPENROUTER_API_KEY ?? stored("openrouter") });

// DeepSeek, through its OpenAI-compatible API. Credentials: DEEPSEEK_API_KEY, else the key `morphe login` saved.
import { PROVIDERS, stored } from "../auth.ts";
import openai from "./openai.ts";

export default (model: string) => openai(model, { provider: "deepseek", baseURL: PROVIDERS.deepseek.baseURL,
  apiKey: process.env.DEEPSEEK_API_KEY ?? stored("deepseek"), window: 1_048_576 });

import type { AppConfig } from '../config.js';
import { FixtureProvider } from './fixture.js';
import { OpenAiCompatibleProvider } from './openai.js';
import type { AiProvider } from './types.js';

export function createProvider(config: AppConfig): AiProvider {
  if (config.provider === 'openai') {
    return new OpenAiCompatibleProvider(config.model, config.apiKey, config.baseUrl, config.jsonMode);
  }
  return new FixtureProvider();
}

export { FixtureProvider, armFixtureGate } from './fixture.js';
export { OpenAiCompatibleProvider } from './openai.js';
export type { AiProvider, ProviderDraftInput, ProviderEmailInput } from './types.js';

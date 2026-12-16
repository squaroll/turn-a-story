import { sharedAIUrl } from './deployment.js';

export const AI_CONFIG = {
  PROXY_URL: sharedAIUrl,
  DEEPSEEK_URL: 'https://api.deepseek.com/chat/completions',
  DEEPSEEK_MODEL: 'deepseek-flash',
  TIMEOUT_MS: 45000,
};

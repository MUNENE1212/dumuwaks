const axios = require('axios');
const logger = require('../../utils/logger');

/**
 * Z.ai (GLM), OpenAI-style chat completions. One key, two surfaces:
 *   coding plan  https://api.z.ai/api/coding/paas/v4  paid models (glm-4.7 …)
 *   general      https://api.z.ai/api/paas/v4         the free glm-4.5-flash
 * A paid model asked for on the general surface answers 429 code 1113 even on
 * a paid plan, so each model is asked for where it is billed. If the first
 * answer fails, the free model on the general surface is tried once.
 *
 * Settings: ZAI_API_KEY (required), ZAI_BASE_URL, ZAI_MODEL,
 * ZAI_FALLBACK_BASE_URL, ZAI_FALLBACK_MODEL.
 */

class AiError extends Error {
  constructor(message, status = 502, code = 'AI_FAILED') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const settings = () => ({
  key: (process.env.ZAI_API_KEY || '').trim(),
  rungs: [
    { url: process.env.ZAI_BASE_URL || 'https://api.z.ai/api/coding/paas/v4', model: process.env.ZAI_MODEL || 'glm-4.7' },
    { url: process.env.ZAI_FALLBACK_BASE_URL || 'https://api.z.ai/api/paas/v4', model: process.env.ZAI_FALLBACK_MODEL || 'glm-4.5-flash' },
  ],
});

const configured = () => Boolean(settings().key);

let transport = (url, body, headers, timeout) => axios.post(url, body, { headers, timeout });

/**
 * @param {{system: string, user: string, maxTokens?: number, temperature?: number}} req
 * @returns {Promise<{text: string, model: string}>}
 */
async function complete({ system, user, maxTokens = 1200, temperature = 0.4 }) {
  const { key, rungs } = settings();
  if (!key) throw new AiError('Writing help is not set up yet: ZAI_API_KEY is missing on the server.', 503, 'AI_OFF');
  let last;
  for (const rung of rungs) {
    try {
      const res = await transport(
        `${rung.url.replace(/\/+$/, '')}/chat/completions`,
        {
          model: rung.model,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user },
          ],
          max_tokens: maxTokens,
          temperature,
          // GLM 4.5+ think first by default and can spend the whole budget doing it
          thinking: { type: 'disabled' },
        },
        { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        45000
      );
      const text = res && res.data && res.data.choices && res.data.choices[0] && res.data.choices[0].message && res.data.choices[0].message.content;
      if (typeof text === 'string' && text.trim()) return { text: text.trim(), model: rung.model };
      last = new Error('empty answer');
    } catch (e) {
      last = e;
      // Status and the provider's own code only: the request carried staff text
      const st = e.response ? e.response.status : 'none';
      const code = e.response && e.response.data && e.response.data.error ? e.response.data.error.code : '';
      logger.warn(`zai ${rung.model} failed: status ${st} ${code}`.trim());
    }
  }
  throw new AiError('The writing helper did not answer. Try again in a minute.', 502, last && last.response && last.response.status === 401 ? 'AI_KEY' : 'AI_FAILED');
}

module.exports = {
  complete,
  configured,
  AiError,
  _setTransport: (fn) => {
    transport = fn;
  },
};

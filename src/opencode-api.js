'use strict';

const DEFAULT_CATALOG_URL = 'https://opencode.ai/console/api/v2/codex/models';
const DEFAULT_INFERENCE_BASE_URL = 'https://opencode.ai/inference/openai/v1';

class OpencodeApiError extends Error {
  constructor(message, code, status) {
    super(message);
    this.name = 'OpencodeApiError';
    this.code = code || 'API_ERROR';
    this.status = status || null;
  }
}

async function fetchCodexCatalog(apiKey, options = {}) {
  const url = options.catalogUrl || process.env.OPENCODE_CATALOG_URL || DEFAULT_CATALOG_URL;
  const timeoutMs = options.timeoutMs || 20000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let response;
  try {
    response = await fetch(url, {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
        'User-Agent': 'opencode-codex-setup/1.0',
      },
      signal: controller.signal,
    });
  } catch (err) {
    const detail = err && err.name === 'AbortError' ? 'request timed out' : (err && err.message) || String(err);
    throw new OpencodeApiError(detail, 'NETWORK');
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok) {
    let detail = '';
    try {
      detail = (await response.text()).replace(/\s+/g, ' ').trim().slice(0, 240);
    } catch {
      detail = '';
    }
    if (response.status === 401) {
      throw new OpencodeApiError('invalid API key (HTTP 401)', 'INVALID_KEY', 401);
    }
    if (response.status === 403) {
      throw new OpencodeApiError(`access refused (HTTP 403)${detail ? `: ${detail}` : ''}`, 'FORBIDDEN', 403);
    }
    throw new OpencodeApiError(`HTTP ${response.status}${detail ? `: ${detail}` : ''}`, 'HTTP', response.status);
  }

  let data;
  try {
    data = await response.json();
  } catch {
    throw new OpencodeApiError('invalid JSON response from the model catalog', 'BAD_RESPONSE');
  }

  const rawModels = data && Array.isArray(data.models) ? data.models : [];
  const models = rawModels.filter((model) => model && typeof model.slug === 'string' && model.slug.length > 0);
  if (models.length === 0) {
    throw new OpencodeApiError('no models are available for this API key / workspace', 'NO_MODELS');
  }
  return { models, raw: data };
}

async function fetchCodexModels(apiKey, options = {}) {
  const catalog = await fetchCodexCatalog(apiKey, options);
  return catalog.models;
}

module.exports = {
  DEFAULT_CATALOG_URL,
  DEFAULT_INFERENCE_BASE_URL,
  OpencodeApiError,
  fetchCodexCatalog,
  fetchCodexModels,
};

/**
 * Server-side LLM gateway for ALM.
 * Default path is a self-hosted OpenAI-compatible runtime (Ollama / vLLM).
 * Third-party cloud APIs are used only when AI_LLM_PROVIDER is explicitly openai or azure-openai.
 */

const DEFAULT_TIMEOUT_MS = Number(process.env.AI_EXPLAIN_TIMEOUT_MS || 120000);

function trim(value) {
  return String(value || '').trim();
}

function getLlmConfig() {
  const providerFlag = trim(process.env.AI_LLM_PROVIDER).toLowerCase();
  const localUrl = trim(process.env.LOCAL_LLM_BASE_URL);
  const localModel = trim(process.env.LOCAL_LLM_MODEL);
  const preferLocal = !providerFlag || providerFlag === 'local';

  if (preferLocal && localUrl && localModel) {
    return {
      enabled: true,
      provider: 'local',
      model: localModel,
      apiKey: trim(process.env.LOCAL_LLM_API_KEY) || 'local',
      baseUrl: localUrl.replace(/\/+$/, ''),
    };
  }

  if (providerFlag === 'azure-openai') {
    const azureKey = trim(process.env.AZURE_OPENAI_API_KEY);
    const azureEndpoint = trim(process.env.AZURE_OPENAI_ENDPOINT).replace(/\/+$/, '');
    const azureDeployment = trim(process.env.AZURE_OPENAI_DEPLOYMENT);
    if (azureKey && azureEndpoint && azureDeployment) {
      return {
        enabled: true,
        provider: 'azure-openai',
        model: azureDeployment,
        apiKey: azureKey,
        endpoint: azureEndpoint,
        apiVersion: trim(process.env.AZURE_OPENAI_API_VERSION) || '2024-10-21',
      };
    }
  }

  if (providerFlag === 'openai') {
    const openaiKey = trim(process.env.OPENAI_API_KEY);
    if (openaiKey) {
      return {
        enabled: true,
        provider: 'openai',
        model: trim(process.env.OPENAI_MODEL) || 'gpt-4o-mini',
        apiKey: openaiKey,
        baseUrl: trim(process.env.OPENAI_BASE_URL) || 'https://api.openai.com/v1',
      };
    }
  }

  return { enabled: false, provider: preferLocal ? 'local' : providerFlag || null, model: localModel || null };
}

function isLlmEnabled() {
  const flag = trim(process.env.AI_LLM_ENABLED).toLowerCase();
  if (flag === 'false' || flag === '0' || flag === 'off') return false;
  return getLlmConfig().enabled;
}

function extractJsonObject(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch (_) {
    const start = raw.indexOf('{');
    const end = raw.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(raw.slice(start, end + 1));
      } catch (__) {
        return null;
      }
    }
    return null;
  }
}

async function postJson(url, headers, body, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg =
        payload?.error?.message ||
        payload?.error ||
        `LLM request failed (${res.status})`;
      const err = new Error(typeof msg === 'string' ? msg : JSON.stringify(msg));
      err.status = res.status;
      throw err;
    }
    return payload;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Chat completion that must return a JSON object.
 * @returns {{ json: object, provider: string, model: string, usage: object|null }}
 */
async function completeJson({ system, user, timeoutMs = DEFAULT_TIMEOUT_MS }) {
  const cfg = getLlmConfig();
  if (!cfg.enabled) {
    const err = new Error('LLM is not configured');
    err.code = 'LLM_NOT_CONFIGURED';
    throw err;
  }

  const messages = [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];

  let payload;
  if (cfg.provider === 'azure-openai') {
    const url =
      `${cfg.endpoint}/openai/deployments/${encodeURIComponent(cfg.model)}` +
      `/chat/completions?api-version=${encodeURIComponent(cfg.apiVersion)}`;
    payload = await postJson(
      url,
      {
        'Content-Type': 'application/json',
        'api-key': cfg.apiKey,
      },
      {
        messages,
        temperature: 0.2,
        max_tokens: 450,
        response_format: { type: 'json_object' },
      },
      timeoutMs,
    );
  } else {
    payload = await postJson(
      `${cfg.baseUrl.replace(/\/+$/, '')}/chat/completions`,
      {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      {
        model: cfg.model,
        messages,
        temperature: 0.2,
        max_tokens: 450,
        response_format: { type: 'json_object' },
      },
      timeoutMs,
    );
  }

  const content = payload?.choices?.[0]?.message?.content;
  const json = extractJsonObject(content);
  if (!json || typeof json !== 'object') {
    console.warn('[llmGateway] unreadable LLM content:', String(content || '').slice(0, 240));
    const err = new Error('LLM returned an unreadable response');
    err.code = 'LLM_BAD_JSON';
    throw err;
  }

  return {
    json,
    provider: cfg.provider,
    model: cfg.model,
    usage: payload?.usage || null,
  };
}

async function pingLocalRuntime() {
  const cfg = getLlmConfig();
  if (cfg.provider !== 'local' || !cfg.baseUrl) {
    return { reachable: false, models: [] };
  }
  const root = cfg.baseUrl.replace(/\/v1$/, '');
  try {
    const res = await fetch(`${root}/api/tags`, { method: 'GET' });
    if (!res.ok) return { reachable: false, models: [] };
    const payload = await res.json().catch(() => ({}));
    const models = Array.isArray(payload?.models)
      ? payload.models.map((m) => m.name || m.model).filter(Boolean)
      : [];
    return { reachable: true, models };
  } catch (_) {
    return { reachable: false, models: [] };
  }
}

module.exports = {
  getLlmConfig,
  isLlmEnabled,
  completeJson,
  pingLocalRuntime,
};

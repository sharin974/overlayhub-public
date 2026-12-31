// IA locale : serveur Ollama de la machine (OLLAMA_URL, OLLAMA_MODEL). Ni le prompt ni la réponse ne sont journalisés.
import { config } from '../config.js';
import { HttpError } from '../errors.js';

const configured = () => Boolean(config.ollamaUrl && config.ollamaModel);

// expose : message montré au panel même en 500
const fail = (message) => Object.assign(new HttpError(500, message), { expose: true });

export async function localAvailable() {
  if (!config.aiBeta || !configured()) return false;
  try {
    const res = await fetch(`${config.ollamaUrl}/api/tags`, { signal: AbortSignal.timeout(3000) });
    await res.body?.cancel();
    return res.ok;
  } catch {
    return false;
  }
}

export async function localGenerate(prompt) {
  if (!configured()) throw new HttpError(400, 'IA locale non configurée');
  try {
    const res = await fetch(`${config.ollamaUrl}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: config.ollamaModel, prompt, stream: false }),
      signal: AbortSignal.timeout(config.ollamaTimeoutMs),
    });
    const data = await res.json();
    if (res.ok && typeof data.response === 'string') return data.response;
  } catch (e) {
    // fetch a son propre délai d'en-têtes (5 min), qui peut tomber avant le nôtre
    if (e.name === 'TimeoutError' || e.cause?.code === 'UND_ERR_HEADERS_TIMEOUT') {
      throw fail('L\'IA locale n\'a pas répondu à temps');
    }
  }
  throw fail('IA locale injoignable');
}

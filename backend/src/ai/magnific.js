// Client de l'API Magnific (docs.magnific.com, lu le 2026-12-30). La clé ne doit sortir dans aucune erreur.
import { open } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';

const REQUEST_MS = 30_000;
const DOWNLOAD_MS = 300_000;
const OFFLINE = 'Génération impossible : pas d\'accès à Internet depuis le serveur';
const UNEXPECTED = 'Réponse Magnific inattendue';
const TOO_LATE = 'Magnific n\'a pas répondu à temps';

// Sans « cause » : l'erreur d'origine peut citer l'en-tête, donc la clé
const networkError = (e, otherwise) => new MagnificError(e.name === 'TimeoutError' ? TOO_LATE : otherwise);

let baseUrl = 'https://api.magnific.com';
let retryMs = 5000;

// Pour les tests : serveur local à la place de l'API
export function configure(options) {
  ({ baseUrl = baseUrl, retryMs = retryMs } = options);
}

export class MagnificError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'MagnificError';
    this.status = status;
  }
}

async function call(key, path, body, retry = true) {
  let res;
  let text;
  try {
    res = await fetch(baseUrl + path, {
      method: body ? 'POST' : 'GET',
      headers: { 'x-magnific-api-key': key, ...(body && { 'content-type': 'application/json' }) },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_MS),
    });
    text = await res.text();
  } catch (e) {
    throw networkError(e, OFFLINE);
  }
  if (res.status === 503 && retry) {
    await sleep(retryMs);
    return call(key, path, body, false);
  }
  if (res.status === 401) throw new MagnificError('Clé Magnific refusée', 401);
  let json;
  try {
    json = JSON.parse(text);
  } catch { /* traité ci-dessous */ }
  if (!res.ok) throw apiError(key, json?.message, res.status);
  if (!json) throw new MagnificError(UNEXPECTED, res.status);
  return json;
}

const apiError = (key, message, status) => {
  const text = typeof message === 'string' && message ? message.replaceAll(key, '***').slice(0, 300) : 'erreur sans détail';
  return new MagnificError(`Magnific : ${text} (HTTP ${status})`, status);
};

async function create(key, path, body) {
  const json = await call(key, path, body);
  const taskId = json.data?.task_id ?? json.task_id;
  if (!taskId) throw new MagnificError(UNEXPECTED, 200);
  return taskId;
}

export function createImage({ key, prompt }) {
  return create(key, '/v1/ai/mystic', { prompt, aspect_ratio: 'widescreen_16_9', resolution: '2k' });
}

export function createVideo({ key, firstFrame, prompt, model, seconds }) {
  return create(key, `/v1/ai/image-to-video/${encodeURIComponent(model)}`,
    { first_frame: firstFrame, prompt, duration: String(seconds), aspect_ratio: '16:9' });
}

export async function waitTask({ key, kind, model, taskId, intervalMs = 5000, timeoutMs = 900_000, cancelled }) {
  // shortcut: suivi sans le suffixe -std/-pro, d'après la doc de kling-o1 ; à vérifier si on change de modèle
  const family = kind === 'video' ? `image-to-video/${encodeURIComponent(model.replace(/-(std|pro)$/, ''))}` : 'mystic';
  const path = `/v1/ai/${family}/${encodeURIComponent(taskId)}`;
  const end = Date.now() + timeoutMs;
  for (;;) {
    if (cancelled?.()) throw new MagnificError('Génération abandonnée');
    let json;
    try {
      json = await call(key, path);
    } catch (e) {
      // La génération est déjà facturée : une panne passagère du suivi ne l'abandonne pas
      if ([401, 403, 404].includes(e.status)) throw e;
    }
    const status = json?.data?.status;
    if (status === 'COMPLETED') {
      const url = json.data.generated?.[0] ?? json.data.video_url ?? json.video_url;
      if (!url) throw new MagnificError(UNEXPECTED, 200);
      return { url };
    }
    if (status === 'FAILED') throw apiError(key, json.data.message ?? json.message ?? 'la génération a échoué', 200);
    if (Date.now() + intervalMs >= end) throw new MagnificError(TOO_LATE);
    await sleep(intervalMs);
  }
}

// Lien de résultat (sans la clé : hébergeur tiers), lu en flux pour s'arrêter à maxBytes. Avec « file » :
// écrit dans ce fichier sans garder le contenu en mémoire (à supprimer par l'appelant en cas d'erreur)
export async function download(url, maxBytes, file) {
  if (!(Number.isFinite(maxBytes) && maxBytes > 0)) throw new MagnificError('Taille maximale de téléchargement manquante');
  if (!/^https?:$/.test(URL.parse(url)?.protocol)) throw new MagnificError('Lien de résultat invalide');
  let res;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_MS) });
  } catch (e) {
    throw networkError(e, OFFLINE);
  }
  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    throw new MagnificError(`Téléchargement du résultat impossible (HTTP ${res.status})`, res.status);
  }
  const chunks = [];
  let size = 0;
  const out = file && await open(file, 'w');
  try {
    for await (const chunk of res.body ?? []) {
      size += chunk.length;
      // Sortir de la boucle par une erreur annule le flux
      if (size > maxBytes) throw new MagnificError('Fichier généré trop volumineux');
      if (out) await out.writeFile(chunk);
      else chunks.push(chunk);
    }
  } catch (e) {
    // Erreur d'écriture sur le disque (code « E… ») : laissée telle quelle
    throw e instanceof MagnificError || e.syscall ? e : networkError(e, 'Téléchargement interrompu depuis Magnific');
  } finally {
    await out?.close();
  }
  return out ? undefined : Buffer.concat(chunks);
}

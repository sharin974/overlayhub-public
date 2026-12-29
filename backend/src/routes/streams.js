// Flux caméras : état lu dans l'API de MediaMTX (en ligne, codec, résolution, débit, source, lecteurs)
import { config } from '../config.js';
import { requireServerAdmin } from '../auth.js';
import { HttpError } from '../media.js';

const CONN_LISTS = { rtmpConn: 'rtmpconns', srtConn: 'srtconns', rtspSession: 'rtspsessions', rtspsSession: 'rtspssessions' };
const KICK = { rtmpConn: 'rtmpconns', srtConn: 'srtconns', rtspSession: 'rtspsessions' };
const LABEL = { rtmpConn: 'RTMP', srtConn: 'SRT', rtspSession: 'RTSP', rtspsSession: 'RTSPS', webRTCSession: 'WebRTC' };

// Débit calculé entre deux lectures (octets reçus / temps écoulé)
const last = new Map();

async function mtx(path, method = 'GET') {
  const res = await fetch(`${config.mediamtxApi}${path}`, { method, signal: AbortSignal.timeout(3000) });
  if (!res.ok) throw new HttpError(502, `MediaMTX : erreur ${res.status}`);
  return method === 'GET' ? res.json() : null;
}

const isLocal = (ip) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|127\.|::1|fe80:)/.test(ip);

async function listStreams() {
  const paths = (await mtx('/v3/paths/list?itemsPerPage=200')).items || [];
  const types = [...new Set(paths.map((p) => p.source?.type).filter((t) => CONN_LISTS[t]))];
  const conns = new Map();
  for (const t of types) {
    const list = await mtx(`/v3/${CONN_LISTS[t]}/list?itemsPerPage=200`).catch(() => ({ items: [] }));
    for (const c of list.items || []) conns.set(c.id, c);
  }
  const now = Date.now();
  const seen = new Set();
  const streams = paths.map((p) => {
    seen.add(p.name);
    const bytes = p.inboundBytes ?? p.bytesReceived ?? 0;
    const prev = last.get(p.name);
    const kbps = prev && now > prev.t && bytes >= prev.bytes ? Math.round(((bytes - prev.bytes) * 8) / (now - prev.t)) : null;
    last.set(p.name, { bytes, t: now });
    const tracks = p.tracks2 || (p.tracks || []).map((codec) => ({ codec }));
    const video = tracks.find((t) => t.codecProps?.width || /^(H26[45]|AV1|VP[89]|MPEG-[124] Video|M-JPEG)/.test(t.codec));
    const audio = tracks.find((t) => t !== video);
    const conn = conns.get(p.source?.id);
    const ip = conn?.remoteAddr?.replace(/:\d+$/, '').replace(/^\[|\]$/g, '') || '';
    return {
      name: p.name,
      online: !!(p.online ?? p.ready),
      since: p.onlineTime || p.readyTime || null,
      source: LABEL[p.source?.type] || p.source?.type || '',
      sourceType: p.source?.type || '',
      sourceId: p.source?.id || '',
      ip,
      local: ip ? isLocal(ip) : null,
      userAgent: conn?.userAgent || '',
      video: video ? { codec: video.codec, width: video.codecProps?.width, height: video.codecProps?.height } : null,
      audio: audio ? { codec: audio.codec, sampleRate: audio.codecProps?.sampleRate, channels: audio.codecProps?.channelCount } : null,
      kbps,
      readers: p.readerCount ?? (p.readers || []).length,
      errors: p.inboundFramesInError || 0,
    };
  });
  for (const k of last.keys()) if (!seen.has(k)) last.delete(k);
  return streams.sort((a, b) => a.name.localeCompare(b.name));
}

export async function streamRoutes(app) {
  app.addHook('preHandler', requireServerAdmin);

  // Outils du serveur (preHandler requireServerAdmin ci-dessus) : seule à renvoyer le mot de passe d'envoi
  app.get('/api/streams', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const base = { ports: config.streamPorts, publishUser: config.streamPublishUser, publishPass: config.streamPublishPass };
    try {
      return { mediamtx: true, ...base, streams: await listStreams() };
    } catch (err) {
      return { mediamtx: false, ...base, streams: [], error: err.message };
    }
  });

  // Couper l'envoi d'une source (flux indésirable) ; elle peut se reconnecter
  app.post('/api/streams/kick', async (req) => {
    const { sourceType, sourceId } = req.body || {};
    if (!KICK[sourceType] || typeof sourceId !== 'string' || !/^[0-9a-f-]{36}$/.test(sourceId)) {
      throw new HttpError(400, 'Source invalide');
    }
    await mtx(`/v3/${KICK[sourceType]}/kick/${sourceId}`, 'POST');
    return { ok: true };
  });
}

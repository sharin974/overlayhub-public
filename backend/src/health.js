// Tableau d'état : relevé du serveur toutes les 5 s, gardé en mémoire (les routes ne mesurent rien).
// Chaque sonde a son délai : une sonde lente ou en erreur ne touche que sa tuile, jamais le relevé.
// Niveaux d'une tuile : ok, warn, down, absent (mesure indisponible, ignorée du niveau global).
import fs from 'node:fs';
import os from 'node:os';
import { performance } from 'node:perf_hooks';
import { config } from './config.js';
import { db } from './db/index.js';

const INTERVAL_MS = 5000;
const TIMEOUT_MS = 1500;

// Seuils : « disque » et « mémoire » en pourcentage libre (alerte en dessous), les autres au-dessus
const DISK_FREE = { warn: 15, down: 5 };
const MEMORY_FREE = { warn: 15, down: 5 };
const TEMPERATURE = { warn: 75, down: 85 }; // °C
const LOAD_PER_CORE = { warn: 1.5, down: 3 };
const SQLITE_WARN_MS = 200;
const NGINX_WARN_MS = 1000;
const WORKER_SILENT_MS = 15000; // le worker de conversion bat toutes les 5 s

// Services de docker-compose.yml : sans conteneur, un service compte comme arrêté
const EXPECTED_SERVICES = ['api', 'nginx', 'docker-proxy', 'mediamtx', 'dozzle', 'ffmpeg-worker'];
// Services dont l'arrêt met le serveur au rouge ; les autres (MediaMTX, Dozzle…) : orange
const VITAL_SERVICES = ['api', 'nginx'];

const RANK = { ok: 0, warn: 1, down: 2 };
export function levelOf(tiles) {
  return tiles.reduce((worst, t) => ((RANK[t.level] ?? 0) > RANK[worst] ? t.level : worst), 'ok');
}

const result = (level, value = null, detail = null) => ({ level, value, detail });
const unavailable = () => result('absent', 'non disponible');
const below = (v, t) => (v < t.down ? 'down' : v < t.warn ? 'warn' : 'ok');
const above = (v, t) => (v > t.down ? 'down' : v > t.warn ? 'warn' : 'ok');
const decimal = (v) => v.toFixed(1).replace('.', ',');

function duration(seconds) {
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ${minutes % 60} min`;
  return `${Math.floor(hours / 24)} j ${hours % 24} h`;
}

// Sondes ; tout ce qui touche au système est injectable (tests sans Docker, MediaMTX ni Nginx)
export function defaultProbes({
  fetchFn = fetch,
  statfs = fs.promises.statfs,
  readFile = (file) => fs.promises.readFile(file, 'utf8'),
  readdir = fs.promises.readdir,
  loadavg = os.loadavg,
  cores = os.availableParallelism,
  uptime = process.uptime,
  cfg = config,
  database = db,
} = {}) {
  const get = async (url) => {
    const res = await fetchFn(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) {
      await res.body?.cancel();
      throw new Error(`Erreur ${res.status}`);
    }
    return res;
  };
  const probe = (key, label, run, failLevel = 'down') => ({ key, label, run, failLevel });
  const notInstalled = (key, label) => probe(key, label, async () => result('absent', 'non installé'));

  return [
    probe('api', 'API', async () => result('ok', duration(uptime()), 'Durée de fonctionnement')),

    probe('sqlite', 'SQLite', async () => {
      const start = performance.now();
      database.prepare('SELECT 1').get();
      const ms = performance.now() - start;
      return result(ms > SQLITE_WARN_MS ? 'warn' : 'ok', `${Math.round(ms)} ms`);
    }),

    probe('nginx', 'Nginx', async () => {
      const start = performance.now();
      const res = await fetchFn(`${cfg.nginxUrl}/nginx-sante`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      const ms = performance.now() - start;
      await res.body?.cancel();
      // 204 exigé : une ancienne configuration sert le panel (200) à cette adresse
      if (res.status !== 204) return result('down', null, `Réponse ${res.status} inattendue : configuration nginx à recharger`);
      return result(ms > NGINX_WARN_MS ? 'warn' : 'ok', `${Math.round(ms)} ms`);
    }),

    probe('mediamtx', 'MediaMTX', async () => {
      const body = await (await get(`${cfg.mediamtxApi}/v3/paths/list?itemsPerPage=200`)).json();
      const n = (body.items || []).filter((p) => p.online ?? p.ready).length;
      return result('ok', `${n} flux actif${n > 1 ? 's' : ''}`);
    }),

    // Proxy Docker injoignable : orange seulement (on ne sait pas, mais l'antenne peut aller bien)
    probe('containers', 'Conteneurs', async () => {
      const all = await (await get(`${cfg.dockerProxyUrl}/containers/json?all=1`)).json();
      const mine = all.filter((c) => c.Labels?.['com.docker.compose.project'] === cfg.composeProject
        && c.Labels['com.docker.compose.oneoff'] !== 'True'); // « docker compose run » : ponctuel
      if (!mine.length) return result('warn', 'aucun conteneur trouvé', `Projet Compose « ${cfg.composeProject} »`);
      const broken = [];
      let level = 'ok';
      const fault = (service, reason) => {
        broken.push(`${service} : ${reason}`);
        level = levelOf([{ level }, { level: VITAL_SERVICES.includes(service) ? 'down' : 'warn' }]);
      };
      for (const c of mine) {
        const unhealthy = /\(unhealthy\)/.test(c.Status || '');
        if (c.State === 'running' && !unhealthy) continue;
        fault(c.Labels['com.docker.compose.service'], unhealthy ? 'en mauvaise santé' : 'arrêté');
      }
      const present = new Set(mine.map((c) => c.Labels['com.docker.compose.service']));
      const missing = EXPECTED_SERVICES.filter((service) => !present.has(service));
      for (const service of missing) fault(service, 'absent');
      const total = mine.length + missing.length;
      return result(level, `${total - broken.length} / ${total} en marche`, broken.join(', ') || null);
    }, 'warn'),

    probe('disk', 'Disque', async () => {
      const stats = await statfs(cfg.dataDir).catch(() => null);
      if (!stats?.blocks) return unavailable();
      const free = (stats.bavail / stats.blocks) * 100;
      return result(below(free, DISK_FREE), `${Math.floor(free)} % libre`);
    }),

    probe('memory', 'Mémoire', async () => {
      const text = await readFile('/proc/meminfo').catch(() => '');
      const field = (name) => Number(text.match(new RegExp(`^${name}:\\s+(\\d+)`, 'm'))?.[1]);
      const free = (field('MemAvailable') / field('MemTotal')) * 100;
      if (!Number.isFinite(free)) return unavailable();
      return result(below(free, MEMORY_FREE), `${Math.floor(free)} % disponible`);
    }),

    // Maximum des zones thermiques (en millidegrés) ; aucune sous Docker Desktop
    probe('temperature', 'Température', async () => {
      const root = '/sys/class/thermal';
      const zones = (await readdir(root).catch(() => [])).filter((z) => z.startsWith('thermal_zone'));
      const temps = (await Promise.all(zones.map((z) => readFile(`${root}/${z}/temp`).catch(() => ''))))
        .map((t) => Number.parseInt(t, 10) / 1000)
        .filter((t) => t > 0);
      if (!temps.length) return unavailable();
      const max = Math.max(...temps);
      return result(above(max, TEMPERATURE), `${Math.round(max)} °C`);
    }),

    probe('load', 'Charge', async () => {
      const load = loadavg()[0] / cores();
      return result(above(load, LOAD_PER_CORE), `${decimal(load)} par cœur`, 'Moyenne sur 1 min');
    }),

    // Worker de conversion : battement et tâche en cours lus dans la base
    probe('ffmpeg', 'FFmpeg', async () => {
      const beat = database.prepare('SELECT at FROM worker_heartbeat WHERE id = 1').get();
      if (!beat) return result('absent', 'non installé');
      if (Date.now() - beat.at > WORKER_SILENT_MS) return result('warn', 'Convertisseur arrêté');
      const job = database.prepare("SELECT progress FROM jobs WHERE status = 'running'").get();
      return result('ok', null, job ? `Conversion ${job.progress} %` : 'En attente');
    }, 'warn'),
    notInstalled('ontime', 'Ontime'),
  ];
}

async function runProbe({ key, label, run, failLevel = 'down' }, timeoutMs) {
  let timer;
  const timeout = new Promise((resolve) => {
    const detail = `Pas de réponse en ${String(timeoutMs / 1000).replace('.', ',')} s`;
    timer = setTimeout(() => resolve(result(failLevel, null, detail)), timeoutMs);
  });
  let measure;
  try {
    measure = await Promise.race([run(), timeout]);
  } catch {
    // Pas le message d'origine : il peut citer une adresse interne
    measure = result(failLevel, null, 'Injoignable ou en erreur');
  } finally {
    clearTimeout(timer);
  }
  const { level, value, detail } = measure;
  return { key, label, level, value, detail };
}

// Un relevé : toutes les sondes en parallèle
export async function collect(probes, { timeoutMs = TIMEOUT_MS } = {}) {
  const tiles = await Promise.all(probes.map((p) => runProbe(p, timeoutMs)));
  return { at: Date.now(), status: levelOf(tiles), tiles };
}

const nothing = () => ({ at: null, status: 'ok', tiles: [] });
let last = nothing();
let timer = null;
let generation = 0; // un relevé encore en cours après un arrêt est ignoré

export const currentHealth = () => last;

export function stopHealth() {
  clearInterval(timer);
  timer = null;
  generation += 1;
  last = nothing();
}

// Relevé immédiat puis toutes les intervalMs ; la promesse est celle du premier relevé
export function startHealth({ intervalMs = INTERVAL_MS, probes = defaultProbes(), timeoutMs } = {}) {
  stopHealth();
  const mine = generation;
  let busy = false;
  const tick = async () => {
    if (busy) return; // le relevé précédent n'est pas fini
    busy = true;
    try {
      const reading = await collect(probes, { timeoutMs });
      if (mine === generation) last = reading;
    } finally {
      busy = false;
    }
  };
  timer = setInterval(tick, intervalMs);
  timer.unref();
  return tick();
}

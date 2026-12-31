// Tous les paramètres viennent de l'environnement (.env via Compose)
import path from 'node:path';

// Valeurs d'exemple du dépôt : publiques, donc jamais acceptées comme secret
const DEFAULT_SECRETS = ['change-moi', 'changeme', 'change-me', 'password', 'motdepasse'];
const MIN_SECRET_LENGTH = 16;

// Secret facultatif ; s'il est présent : différent des valeurs d'exemple et assez long (sinon arrêt au
// démarrage). Absent ou vide : undefined.
function optionalSecret(env, name) {
  const v = env[name];
  if (!v) return undefined;
  if (DEFAULT_SECRETS.includes(v.trim().toLowerCase())) {
    throw new Error(`${name} a encore sa valeur d'exemple : lancez scripts/install.sh ou mettez un secret aléatoire dans .env`);
  }
  if (v.length < MIN_SECRET_LENGTH) {
    throw new Error(`${name} trop court (${MIN_SECRET_LENGTH} caractères minimum)`);
  }
  return v;
}

const bool = (v) => /^(1|true|yes|oui)$/i.test(String(v ?? '').trim());
const list = (v) => String(v ?? '').split(',').map((s) => s.trim()).filter(Boolean);
// Entier d'au moins 1, sinon la valeur par défaut
const positiveInt = (v, fallback) => (Number.isInteger(Number(v)) && Number(v) >= 1 ? Number(v) : fallback);

// Édition : « solo » (un compte, un projet) ou « complet » (défaut) ; autre valeur : arrêt au démarrage
function editionOf(v) {
  const mode = String(v ?? '').trim().toLowerCase() || 'complet';
  if (mode !== 'solo' && mode !== 'complet') {
    throw new Error(`OVERLAYHUB_MODE invalide (« ${v} ») : mettez solo ou complet dans .env`);
  }
  return mode;
}

const HOUR = 3600 * 1000;

export function loadConfig(env) {
  const dataDir = env.DATA_DIR || '/data';
  const sessionIdleMs = Math.max(1, Number(env.SESSION_HOURS) || 12) * HOUR;
  return {
    edition: editionOf(env.OVERLAYHUB_MODE),
    // Fonctions IA en Beta : affichées seulement si AI_BETA=true
    aiBeta: env.AI_BETA === 'true',
    // IA locale (Ollama) de l'onglet Beta ; vide : pas de bouton
    ollamaUrl: (env.OLLAMA_URL || '').trim().replace(/\/+$/, ''),
    ollamaModel: (env.OLLAMA_MODEL || '').trim(),
    ollamaTimeoutMs: 300000,
    // Session d'essai (données effacées à l'extinction) : le panel affiche un bandeau
    live: env.OVERLAYHUB_LIVE === 'true',
    // Chiffre les clés API des membres : 64 caractères hexadécimaux, sinon considéré absent
    aiSecret: /^[0-9a-f]{64}$/i.test(env.AI_SECRET ?? '') ? Buffer.from(env.AI_SECRET, 'hex') : null,
    magnificVideoModel: env.MAGNIFIC_VIDEO_MODEL || 'kling-o1-std',
    // Magnific n'accepte que 5 ou 10 secondes
    magnificVideoSeconds: Number(env.MAGNIFIC_VIDEO_SECONDS) === 10 ? 10 : 5,
    port: Number(env.PORT || 3000),
    dataDir,
    mediaDir: path.join(dataDir, 'media'),
    dbFile: path.join(dataDir, 'db.sqlite'),
    overlaysDir: env.OVERLAYS_DIR || '/overlays',
    adminUser: env.ADMIN_USER || 'admin',
    // Ne sert qu'à créer le premier compte (bootstrapAdmin s'arrête s'il manque alors)
    adminPassword: optionalSecret(env, 'ADMIN_PASSWORD'),
    // Nombre de proxies devant l'api : 1 = nginx d'OverlayHub, 2 = Nginx Proxy Manager en plus
    trustProxy: positiveInt(env.TRUST_PROXY, 1),
    // Session du panel : expire après SESSION_HOURS sans activité (12 h par défaut)
    sessionIdleMs,
    // Durée maximale absolue depuis la connexion, même avec activité (72 h par défaut, jamais
    // plus courte que SESSION_HOURS) : un jeton volé finit toujours par expirer
    sessionMaxMs: Math.max(sessionIdleMs, Math.max(1, Number(env.SESSION_MAX_HOURS) || 72) * HOUR),
    // Companion : GET accepté seulement si CONTROL_ALLOW_GET=true (sinon POST obligatoire)
    controlAllowGet: bool(env.CONTROL_ALLOW_GET),
    // WebSocket : origines acceptées en plus de celle du serveur lui-même (ex. Vite en développement)
    wsOrigins: list(env.WS_ORIGINS),
    maxUploadBytes: 20 * 1024 * 1024,
    // MediaMTX : API interne + ports publiés (pour afficher les adresses dans le panel)
    mediamtxApi: env.MEDIAMTX_API || 'http://mediamtx:9997',
    streamPorts: {
      rtmp: Number(env.RTMP_PORT || 1935),
      srt: Number(env.SRT_PORT || 8890),
      rtsp: Number(env.RTSP_PORT || 8554),
    },
    // Tableau d'état : adresses internes (réseau Compose) et projet dont on surveille les conteneurs
    dockerProxyUrl: env.DOCKER_PROXY_URL || 'http://docker-proxy:2375',
    nginxUrl: env.NGINX_URL || 'http://nginx',
    composeProject: env.COMPOSE_PROJECT_NAME || 'overlayhub',
    // Identifiant et mot de passe d'envoi des caméras : renvoyés UNIQUEMENT au panel connecté (route
    // admin /api/streams) pour afficher des adresses prêtes à copier ; jamais dans l'état public
    streamPublishUser: env.MTX_PUBLISH_USER || 'camera',
    streamPublishPass: env.MTX_PUBLISH_PASS || '',
    // Fichier .ohub téléversé : limite en Mo (nginx.conf doit suivre la même valeur)
    maxImportMb: Math.max(1, Number(env.MAX_IMPORT_MB) || 2048),
    // Vidéo source à convertir (MP4 / MOV / MKV) : limite en Mo (nginx.conf suit la même valeur)
    maxVideoSourceBytes: Math.max(1, Number(env.MAX_VIDEO_SOURCE_MB) || 2048) * 1024 * 1024,
    // Vidéos de fond (WebM) : limite en Mo, réglable dans .env
    maxVideoBytes: Math.max(1, Number(env.MAX_VIDEO_MB) || 300) * 1024 * 1024,
  };
}

export const config = loadConfig(process.env);

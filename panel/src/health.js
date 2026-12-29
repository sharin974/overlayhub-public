// Tableau d'état dans la Régie et sur le téléphone : libellés, durées, interrogation périodique.
// Les fonctions du haut sont pures (testées sous Node) ; rien ne touche au navigateur à l'import.
import { onMounted, onUnmounted, reactive } from 'vue';

export const HEALTH_INTERVAL_MS = 5000;

// Niveaux du serveur : ton (classe CSS), icône et mot, pour ne jamais compter sur la couleur seule
export const LEVELS = {
  ok: { tone: 'ok', icon: 'check', word: 'OK' },
  warn: { tone: 'warn', icon: 'alert', word: 'Attention' },
  down: { tone: 'down', icon: 'alert', word: 'Critique' },
  absent: { tone: 'idle', icon: 'minus', word: 'non disponible' },
};

// Tuile de l'administration : « En panne » ; absente : « Non installé » ou « Non disponible », selon la
// mesure reçue. stale : relevé périmé, rien n'est affiché en vert.
export function tileLevel({ level, value }, stale = false) {
  if (stale) return { ...LEVELS.absent, word: 'Inconnu' };
  if (level === 'down') return { ...LEVELS.down, word: 'En panne' };
  if (level === 'absent') return { ...LEVELS.absent, word: value === 'non installé' ? 'Non installé' : 'Non disponible' };
  return LEVELS[level] ?? { ...LEVELS.absent, word: 'Inconnu' };
}

// « 12 s », « 3 min », « 1 h 5 min »
export function formatDuration(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

// Libellé reçu du serveur (nom, sinon « page, IP ») ; dans la phrase du bandeau : « live (192.168.1.30) ». Un nom choisi n'a ni virgule ni point (nettoyé
// par le serveur) : seul le libellé « page, IP » est repris.
export const bannerName = (label) => label.replace(/^([a-z]+|\?), (.+)$/, '$1 ($2)');

export const sortOutputs = (list) => [...list].sort((a, b) => a.label.localeCompare(b.label, 'fr'));

// Sorties perdues à montrer : sans les ignorées, la plus ancienne d'abord. L'identifiant change à chaque
// perte : une sortie ignorée, revenue puis reperdue, réapparaît.
export function bannerLines(lost, ignored) {
  const hidden = new Set(ignored);
  return lost.filter((l) => !hidden.has(l.id)).sort((a, b) => a.since - b.since);
}

export const companionText = (lastCall, now) =>
  (lastCall ? `dernier appel il y a ${formatDuration(now - lastCall)}` : 'aucun appel');

// Heure du serveur estimée : celle de la réponse (« now »), avancée du temps local écoulé depuis sa
// réception. L'heure du poste, qui peut être fausse, n'intervient pas.
export const serverTime = ({ now, receivedAt }, localNow) => now + (localNow - receivedAt);

// Relevé en échec : la dernière réponse est toujours gardée (une perte affichée ne disparaît pas seule,
// « Ignorer » reste le seul moyen de la masquer) ; 401 : session expirée, plus rien ne la mettra à jour.
export function healthFailed(health, error) {
  health.failed = true;
  if (error.status === 401) health.expired = true;
}

// Appelle fn tout de suite puis toutes les ms, tant que la page est visible ; jamais deux appels à la
// fois. Renvoie la fonction d'arrêt.
export function createPolling(fn, ms, doc = document) {
  let timer = null;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try { await fn(); } catch { /* l'appelant traite ses erreurs ; on réessaie au tour suivant */ } finally {
      running = false;
    }
  };
  const stop = () => {
    clearInterval(timer);
    timer = null;
  };
  const onVisibility = () => {
    stop();
    if (doc.hidden) return;
    tick();
    timer = setInterval(tick, ms);
  };
  doc.addEventListener('visibilitychange', onVisibility);
  onVisibility();
  return () => {
    stop();
    doc.removeEventListener('visibilitychange', onVisibility);
  };
}

// createPolling le temps de vie d'un composant
export function usePolling(fn, ms = HEALTH_INTERVAL_MS) {
  let stop = null;
  onMounted(() => { stop = createPolling(fn, ms); });
  onUnmounted(() => stop?.());
}

// Pertes masquées sans attendre le relevé suivant : « Ignorer » les retire côté serveur, pour tous.
export const ignoredLost = reactive(new Set());

// Masque la ligne tout de suite, puis send(id) retire la perte sur le serveur. En cas d'échec, la ligne
// revient et l'erreur remonte ; 404 : déjà retirée (autre appareil, sortie revenue), elle reste masquée.
export async function ignoreOutput(id, send, ignored = ignoredLost) {
  ignored.add(id);
  try {
    await send(id);
  } catch (e) {
    if (e.status === 404) return;
    ignored.delete(id);
    throw e;
  }
}

// Overlay ouvert depuis le panel (« Voir l'écran ») : essai=1, il n'est pas compté comme une sortie
export const trialUrl = (url) => url && `${url}${url.includes('?') ? '&' : '?'}essai=1`;

// Dernière réponse d'une route health, relue toutes les 5 s. fetcher() : promesse de la réponse, ou null
// s'il n'y a rien à lire. En cas d'échec, la dernière réponse est gardée et « failed » le signale.
// Session refusée (401) : « expired » en plus (voir healthFailed).
// « clock » avance chaque seconde, pour les durées affichées.
export function useHealth(fetcher) {
  const health = reactive({ data: null, receivedAt: 0, clock: 0, failed: false, expired: false });
  let generation = 0; // une réponse arrivée après clear() ou le démontage est ignorée
  async function refresh() {
    const mine = generation;
    try {
      const data = await fetcher();
      if (mine !== generation || !data) return;
      const now = performance.now();
      Object.assign(health, { data, receivedAt: now, clock: now, failed: false, expired: false });
    } catch (e) {
      if (mine === generation) healthFailed(health, e);
    }
  }
  function clear() {
    generation += 1;
    Object.assign(health, { data: null, failed: false, expired: false });
  }
  usePolling(refresh);
  let second = null;
  onMounted(() => { second = setInterval(() => { health.clock = performance.now(); }, 1000); });
  onUnmounted(() => {
    clearInterval(second);
    generation += 1;
  });
  return { health, refresh, clear };
}

// Heure du serveur à l'instant affiché (0 sans réponse)
export const healthTime = (health) =>
  (health.data ? serverTime({ now: health.data.now, receivedAt: health.receivedAt }, health.clock) : 0);

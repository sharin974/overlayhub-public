// Routeur à hachage du panel (aucune librairie). Rien ne touche au navigateur à l'import (testé sous Node).
import { reactive } from 'vue';

const TABS = ['regie', 'habillage', 'medias', 'sorties', 'pilotage', 'beta'];
const ADMIN_SECTIONS = ['etat', 'comptes', 'orgs', 'projets', 'serveur'];

// Clé de pilotage (base64url, voir backend/src/keys.js)
export const PILOT_KEY = /^[A-Za-z0-9_-]{16,64}$/;

const toId = (s) => (/^[1-9]\d{0,14}$/.test(s || '') ? Number(s) : null);

// Adresse (location.hash) → route ; tout ce qui n'est pas reconnu (dont les anciens signets) → accueil
export function parseRoute(hash) {
  const home = { name: 'home' };
  if (!String(hash).startsWith('#/')) return home;
  let [head, a, b, c] = hash.slice(2).split('/');
  if (head === 'compte') return { name: 'account' };
  if (head === 'nouveau') return { name: 'new' };
  if (head === 'pilote') {
    if (!a) return { name: 'pilot', key: null };
    return PILOT_KEY.test(a) ? { name: 'pilot', key: a } : { name: 'pilot', key: null, invalid: true };
  }
  if (head === 'admin') return { name: 'admin', section: ADMIN_SECTIONS.includes(a) ? a : 'comptes' };
  const id = toId(a);
  if (head === 'org' && id) return { name: 'org', id };
  if (head === 'p' && id) {
    if (b === 'adresses') b = 'pilotage'; // anciens signets de l'onglet « Adresses »
    if (!TABS.includes(b)) return { name: 'project', id, tab: 'regie' };
    return { name: 'project', id, tab: b, ...(/^[a-z0-9-]+$/.test(c || '') ? { section: c } : {}) };
  }
  return home;
}

// Route → adresse (inverse de parseRoute)
export function routeHash(r) {
  if (r.name === 'project') return `#/p/${r.id}/${r.tab || 'regie'}${r.section ? `/${r.section}` : ''}`;
  if (r.name === 'account') return '#/compte';
  if (r.name === 'new') return '#/nouveau';
  if (r.name === 'pilot') return r.key ? `#/pilote/${r.key}` : '#/pilote';
  if (r.name === 'admin') return `#/admin/${r.section || 'comptes'}`;
  if (r.name === 'org') return `#/org/${r.id}`;
  return '#/';
}

const browser = typeof window !== 'undefined';

// Route courante
export const route = reactive(parseRoute(browser ? window.location.hash : ''));

function set(next) {
  for (const key of Object.keys(route)) if (!(key in next)) delete route[key];
  Object.assign(route, next);
}

// Change d'adresse ; replace : sans entrée d'historique (redirections, « Précédent » ne doit pas y revenir)
export function go(to, { replace = false } = {}) {
  const hash = routeHash(to);
  if (browser) {
    if (replace) window.history.replaceState(null, '', hash);
    else window.location.hash = hash;
  }
  set(parseRoute(hash)); // à jour tout de suite, sans attendre « hashchange »
}

if (browser) window.addEventListener('hashchange', () => set(parseRoute(window.location.hash)));

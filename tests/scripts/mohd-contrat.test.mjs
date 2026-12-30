// Contrat entre mohd-base (jamais mis à jour) et les scripts d'OverlayHub en service
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const RACINE = new URL('../../', import.meta.url);
const lire = (chemin) => readFileSync(new URL(chemin, RACINE), 'utf8').replaceAll('\r\n', '\n');
const BASE = 'mohd/paquets/mohd-base/';
const CONTRAT = ['completer_env', 'modifier_env', 'valeur_env', 'chemin_absolu', 'normaliser_env', 'verifier_secrets', 'charger_env', 'generer_dozzle_users'];
const code = (s) => s.replace(/^\s*#.*$/gm, '');
const appele = (s, f) => new RegExp(`(^|[\\s;(])${f}($|[\\s;)])`, 'm').test(s);

test('MOHD : les fonctions appelées par mohd-base existent dans lib-env.sh et sont listées dans son contrat', () => {
  const lib = lire('scripts/lib-env.sh');
  const base = readdirSync(new URL(BASE, RACINE)).map((f) => code(lire(BASE + f))).join('\n');
  const definies = [...lib.matchAll(/^(\w+)\(\) *\{/gm)].map((m) => m[1]);
  for (const f of CONTRAT) {
    assert.ok(definies.includes(f), `${f} absente de lib-env.sh`);
    assert.ok(appele(base, f), `${f} : plus appelée par mohd-base, contrat à mettre à jour`);
  }
  for (const f of definies.filter((f) => appele(base, f))) assert.ok(CONTRAT.includes(f), `${f} : appelée par mohd-base, à ajouter au contrat`);
});

test('MOHD : update.sh <tag> et version-en-service.txt', () => {
  assert.match(lire(BASE + 'mohd-maj'), /bash scripts\/update\.sh "\$tag"/);
  const maj = lire('scripts/update.sh');
  assert.match(maj, /\*\) \[\[ -z "\$ref" \]\] \|\| usage; ref="\$1"/);
  assert.match(maj, /^FICHIER_VERSION=backups\/version-en-service\.txt/m);
});

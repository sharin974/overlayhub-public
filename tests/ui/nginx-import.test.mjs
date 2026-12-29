// Limite d'envoi d'un .ohub : nginx la lit dans MAX_IMPORT_MB (.env), par le gabarit de l'image officielle
// (/etc/nginx/templates/*.template, passé par envsubst au démarrage vers /etc/nginx/conf.d/)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const lire = (chemin) => readFileSync(new URL(`../../${chemin}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const conf = lire('nginx/nginx.conf');
const nginx = /\n  nginx:\n([\s\S]*?)\n\n/.exec(lire('docker-compose.yml'))[1];

test('nginx.conf : la location d\'import suit MAX_IMPORT_MB, seule variable du gabarit', () => {
  assert.match(/location = \/api\/import \{([\s\S]*?)\n  \}/.exec(conf)[1], /client_max_body_size \$\{MAX_IMPORT_MB\}m;/);
  assert.deepEqual([...new Set(conf.match(/\$\{[^}]*\}/g))], ['${MAX_IMPORT_MB}']);
});

test('compose : nginx.conf monté en gabarit, envsubst limité à MAX_IMPORT_MB', () => {
  assert.match(nginx, /^ +- \.\/nginx\/nginx\.conf:\/etc\/nginx\/templates\/default\.conf\.template:ro$/m);
  assert.doesNotMatch(nginx, /conf\.d\//);
  assert.match(nginx, /^ +MAX_IMPORT_MB: \$\{MAX_IMPORT_MB:-2048\}$/m);
  // $$ : un « $ » littéral pour Compose
  assert.match(nginx, /^ +NGINX_ENVSUBST_FILTER: \^MAX_IMPORT_MB\$\$$/m);
  for (const f of ['securite', 'csp-panel', 'proxy']) {
    assert.ok(nginx.includes(`./nginx/${f}.conf:/etc/nginx/overlayhub/${f}.conf:ro`), f);
  }
});

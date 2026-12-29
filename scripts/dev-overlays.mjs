#!/usr/bin/env node
// Serveur de développement des overlays, sans dépendance : node scripts/dev-overlays.mjs [port]
// Sert overlays/ sous /o/ (« .html » facultatif), pour le mode aperçu (?preview=<style>) et les captures.
// Pas d'api ni de WebSocket : seules les pages en mode aperçu affichent quelque chose.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'overlays');
const port = Number(process.argv[2]) || 8090;
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

function resolve(urlPath) {
  if (!urlPath.startsWith('/o/')) return null;
  // Adresse par projet /o/<clé>/<page> : même page pour tous (comme la réécriture de nginx)
  urlPath = urlPath.replace(/^\/o\/[A-Za-z0-9_-]{24}\/([a-z]+)(\.html)?$/, '/o/$1');
  let rel;
  try { rel = decodeURIComponent(urlPath.slice(3)); } catch { return null; }
  const file = path.resolve(root, rel);
  if (file !== root && !file.startsWith(root + path.sep)) return null; // pas de sortie du dossier
  if (!path.extname(file)) return `${file}.html`;
  return file;
}

http.createServer((req, res) => {
  const file = resolve(new URL(req.url, 'http://localhost').pathname);
  if (!file) { res.writeHead(404).end('Introuvable'); return; }
  fs.readFile(file, (err, body) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Introuvable'); return; }
    res.writeHead(200, {
      'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(body);
  });
}).listen(port, () => {
  console.log(`Overlays : http://localhost:${port}/o/main?preview=classique&type=jeux-irl`);
});

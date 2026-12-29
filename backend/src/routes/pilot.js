// Pilotage par téléphone : la clé de pilotage ouvre une session (projet, clé publique pour le
// WebSocket « &pilot=1 », questions de quiz sans leurs réponses). La clé n'est ni renvoyée ni journalisée.
import { db } from '../db/index.js';
import { KITS } from '../kits.js';
import { controlRoute } from '../control.js';

export async function pilotRoutes(app) {
  controlRoute(app, '/session', async (req) => {
    const { id, name, type, style, publicKey } = req.project;
    const { layers } = KITS[type] ?? KITS.libre;
    const questions = db.prepare('SELECT id, question FROM quiz_questions WHERE event_id = ? ORDER BY position, id').all(id);
    return { project: { name, type, style, layers, publicKey }, questions };
  });
}

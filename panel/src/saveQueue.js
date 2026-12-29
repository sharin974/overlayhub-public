// File d'enregistrement par élément (Habillage › Positions) : une requête à la fois par clé,
// puis seulement la dernière demande en attente (flèche du clavier maintenue : pas de requêtes qui se
// chevauchent). Une demande porte le projet visé (pid), capturé quand elle est faite : elle ne part
// jamais vers un autre projet. « Revenir à la position du style » passe par la même file : envoyé après
// l'enregistrement en cours de la même clé, il gagne toujours.
// send(key, entry) → Promise ; entry = { pid, position } ou { pid, reset: true }
export function createSaveQueue(send, { onIdle = () => {} } = {}) {
  const inFlight = {};
  const queued = {};
  let generation = 0; // incrémenté par drop() : les boucles en cours s'arrêtent

  async function flush(key) {
    const gen = generation;
    inFlight[key] = true;
    while (queued[key] && gen === generation) {
      const entry = queued[key];
      delete queued[key];
      try { await send(key, entry); } catch { /* l'erreur est signalée par send ; la file continue */ }
    }
    if (gen !== generation) return;
    inFlight[key] = false;
    onIdle(key);
  }

  return {
    // Demande la plus récente pour cette clé (remplace celle en attente)
    push(key, entry) {
      queued[key] = entry;
      if (!inFlight[key]) flush(key);
    },
    busy: (key) => !!inFlight[key],
    // Abandonne tout ce qui attend (projet changé, carte démontée) ; une requête déjà partie va au bout
    drop() {
      generation += 1;
      for (const k of Object.keys(queued)) delete queued[k];
      for (const k of Object.keys(inFlight)) delete inFlight[k];
    },
  };
}

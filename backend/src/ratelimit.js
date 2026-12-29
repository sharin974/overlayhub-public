// Limitation des échecs (mots de passe, clé API) par clé (adresse IP), en mémoire, sans dépendance.
// Seuls les échecs comptent : un opérateur qui tape juste n'est jamais ralenti.
export function createFailureLimiter({ max, windowMs, blockMs, maxKeys = 10000, now = Date.now }) {
  const entries = new Map(); // clé -> { fails: [horodatages], blockedUntil }

  function purge() {
    const t = now();
    for (const [k, e] of entries) {
      if (e.blockedUntil <= t && !e.fails.some((f) => t - f < windowMs)) entries.delete(k);
    }
    // Toujours trop : on retire les plus anciennes (ordre d'insertion de la Map)
    while (entries.size >= maxKeys) entries.delete(entries.keys().next().value);
  }

  return {
    // Millisecondes de blocage restantes (0 = libre)
    blockedFor(key) {
      const e = entries.get(key);
      if (!e) return 0;
      return Math.max(0, e.blockedUntil - now());
    },
    fail(key) {
      const t = now();
      let e = entries.get(key);
      if (!e) {
        if (entries.size >= maxKeys) purge();
        e = { fails: [], blockedUntil: 0 };
        entries.set(key, e);
      }
      e.fails = e.fails.filter((f) => t - f < windowMs);
      e.fails.push(t);
      if (e.fails.length >= max) {
        e.blockedUntil = t + blockMs;
        e.fails = [];
      }
    },
    reset(key) {
      entries.delete(key);
    },
    size: () => entries.size,
  };
}

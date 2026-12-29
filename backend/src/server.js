// Point d'entrée : construit l'application et écoute sur le port configuré
import { config } from './config.js';
import { buildApp } from './app.js';

const app = await buildApp({ health: true });

const shutdown = async () => { await app.close(); process.exit(0); };
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

await app.listen({ host: '0.0.0.0', port: config.port });

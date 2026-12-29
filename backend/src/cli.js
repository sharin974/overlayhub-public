// Dépannage en ligne de commande (administrateur bloqué, ou en attendant l'interface)
//   docker compose exec api node src/cli.js <commande> ...
// Les mots de passe sont lus sur l'entrée standard (première ligne), jamais en argument
import readline from 'node:readline';
import { Writable } from 'node:stream';
import { bootstrapAdmin, db } from './db/index.js';
import { revokeSessions } from './auth.js';
import { HttpError } from './errors.js';
import { createUser, findUserByName, newPasswordHash } from './routes/users.js';
import { createOrg } from './routes/orgs.js';

const USAGE = `Usage : node src/cli.js <commande>
  user:add <identifiant> <nom affiché>   crée un compte (mot de passe sur l'entrée standard)
  user:passwd <identifiant>              change le mot de passe et coupe les sessions
  user:admin <identifiant>               donne les droits d'administrateur et réactive le compte
  org:add <nom> <identifiant admin>      crée une organisation avec son premier admin`;

// Au clavier, la saisie n'est pas affichée
function readPassword() {
  const { stdin, stderr } = process;
  const tty = Boolean(stdin.isTTY);
  if (tty) stderr.write('Mot de passe : ');
  const muted = new Writable({ write: (chunk, encoding, done) => done() });
  const rl = readline.createInterface({ input: stdin, output: tty ? muted : undefined, terminal: tty });
  return new Promise((resolve) => {
    let password = '';
    rl.once('line', (line) => {
      password = line;
      rl.close();
    });
    rl.once('close', () => {
      if (tty) stderr.write('\n');
      resolve(password);
    });
  });
}

// commande -> [nombre minimal d'arguments, action qui renvoie le message de réussite]
const COMMANDS = {
  'user:add': [2, async ([username, ...words]) => {
    const user = await createUser({ username, displayName: words.join(' '), password: await readPassword() });
    return `Compte « ${user.username} » créé`;
  }],
  'user:passwd': [1, async ([username]) => {
    const user = findUserByName(username);
    const hash = await newPasswordHash(await readPassword());
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, user.id);
    revokeSessions(user.id);
    return `Mot de passe de « ${user.username} » changé`;
  }],
  'user:admin': [1, async ([username]) => {
    const user = findUserByName(username);
    db.prepare('UPDATE users SET is_admin = 1, disabled = 0 WHERE id = ?').run(user.id);
    return `« ${user.username} » est administrateur du serveur (compte actif)`;
  }],
  'org:add': [2, async ([name, username]) => {
    const org = createOrg(name, findUserByName(username).id);
    return `Organisation « ${org.name} » créée`;
  }],
};

async function main([command, ...args]) {
  const [minArgs, run] = COMMANDS[command] ?? [];
  if (!run || args.length < minArgs) throw new HttpError(400, USAGE);
  await bootstrapAdmin(); // base neuve : l'administrateur initial d'abord, comme au démarrage de l'api
  console.log(await run(args));
}

try {
  await main(process.argv.slice(2));
} catch (err) {
  console.error(err instanceof HttpError ? err.message : `Erreur : ${err.message}`);
  process.exitCode = 1;
}

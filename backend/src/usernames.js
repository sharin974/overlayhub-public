// Règle des identifiants de compte : la même pour l'API, la ligne de commande et le premier administrateur
export const USERNAME_RE = /^[a-z0-9._-]{3,32}$/;
export const USERNAME_RULE = '3 à 32 caractères : lettres sans accent, chiffres, point, tiret';

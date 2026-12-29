// Clés de projet (adresses des overlays et pilotage) : 18 octets aléatoires -> 24 caractères base64url
import crypto from 'node:crypto';

export const newKey = () => crypto.randomBytes(18).toString('base64url');

# Gabarits

## Lower thirds — `templates/lower/<nom>.html`

Un fichier = un gabarit. Il apparaît tout seul dans le panel (liste déroulante « Gabarit »).
Nom du fichier : minuscules, chiffres, `-` ou `_` (ex. `handball-score.html`).

Contenu attendu :

```html
<div class="lt-monnom" data-out-ms="500">     <!-- 1 seul élément racine -->
  <div data-field="title"></div>              <!-- rempli avec le titre -->
  <div data-field="subtitle"></div>           <!-- rempli avec le sous-titre (masqué si vide) -->
</div>

<style>
  .lt-monnom { position: absolute; left: calc(var(--safe-x) + 48px); bottom: calc(var(--safe-y) + 130px); }   /* 96 / 170 px dans 1920×1080 */
  .lt-monnom.is-in  { /* état affiché (entrée animée par transition) */ }
  .lt-monnom.is-out { /* sortie animée */ }
</style>
```

Règles :
- Préfixer toutes les classes par le nom du gabarit (les styles de tous les gabarits cohabitent).
- `is-in` est ajoutée après l'insertion → utiliser des `transition` (ou des `animation` déclenchées par `.is-in`).
- `data-out-ms` : durée de la sortie avant suppression (défaut 500 ms).
- Couleur d'accent de l'événement : `var(--accent)`.
- Le texte est inséré en texte brut (pas de HTML).
- Images / polices : les mettre dans `overlays/` et les appeler en `/o/...` (aucun CDN, le NUC est hors Internet).
- Marges : `var(--safe-x)` / `var(--safe-y)` (48 / 40 px, ou 96 / 54 px en « Écran TV » dans le thème).
- Le calque entier remonte tout seul au-dessus du bandeau partenaires et du quiz quand ils sont à l'antenne : placer le gabarit comme si le bas était libre.
- Textes : 20 px au minimum (lisibles une fois le stream regardé sur téléphone).

Tester : modifier le fichier puis réafficher le lower third (vMix : clic droit sur l'input → Refresh pour vider le cache).

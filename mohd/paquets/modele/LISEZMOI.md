# Modèle de composant

Ce dossier n'est jamais compilé. Pour créer un composant, suivez la section « 4. Ajouter un composant » de
[`mohd/MAINTENANCE.md`](../../MAINTENANCE.md) :

```bash
cp -r mohd/paquets/modele mohd/paquets/mohd-<nom>
mv mohd/paquets/mohd-<nom>/mohd-modele.install mohd/paquets/mohd-<nom>/mohd-<nom>.install
rm mohd/paquets/mohd-<nom>/LISEZMOI.md
```

Puis remplacez « modele » par le nom du composant dans `PKGBUILD` et dans le fichier `.install`.

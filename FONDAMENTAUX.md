# Publications mensuelles et cotations FOB publiques

`fundamentals-feed.json` ajoute aux séries historiques du site les chiffres publiés chaque mois, sans modifier le code. Le site compare la copie de la branche `news-live` (`docs/terminal/fundamentals-feed.json`) et la copie intégrée, puis applique la plus récente (`updatedAt`) si elle passe les contrôles.

| Bloc | Source | Publication | Champs |
| --- | --- | --- | --- |
| `mpob` | MPOB (Malaisie) | vers le 10 | `stocks`, `production`, `exports` en tonnes ; `change` = variations officielles en % (facultatif) |
| `india` | SEA India | vers le 15 | `palm`, `sun`, `soy` en tonnes, brut et raffiné |
| `nopa` | NOPA (États-Unis) | vers le 15 | `crushMbu` en millions de boisseaux, `stocksMlb` en millions de livres |
| `china` | Douanes chinoises | vers le 8 | `soybeans` en millions de tonnes |
| `eia` | EIA | fin de mois | `soybean`, `canola` en millions de livres (`null` si non publié) |
| `worldBank` | Banque mondiale, Pink Sheet | début de mois | `values` par série : `wb-sbo`, `wb-palm`, `wb-pko`, `wb-soy`, `wb-sm`, `brent`, `wti` |
| `fob` | Presse spécialisée | en continu | dernière cotation publique par route (`ukr`, `rus`, `bgr`, `col`) : `product`, `date`, `low`, `high`, `basis` |
| `arFob` | Prix FOB officiels argentins repris par [PampaIA](https://pampaia.ar/en/agrodata/fob-prices/all) | jours ouvrés, seulement si le serveur du ministère ne répond pas | `series`, `date`, `value` en USD/t |

Positions suivies par `arFob` : `arSoyOil` 15071000100Q, `arSunOil` 15121110310E, `arSoyMeal` 23040010100B, `arSoySeed` 12019000190C, `arSunSeed` 12060090910Y, `arSunMeal` 23063010310V. Relever la position exacte, jamais une autre. Une date déjà fournie par la source officielle n’est pas remplacée.

Règles :

- Chaque ligne porte `month`, `published`, `source` et un lien `https://` vers la page qui donne le chiffre. Ne jamais estimer ni reporter une valeur.
- Une révision remplace la ligne du même mois. Une ligne par mois et par bloc.
- `fob` : indiquer la base exacte dans `basis` (port, FOB ou prix acheteur, mois de livraison). Garder seulement la dernière cotation par route et par huile.
- Mettre `updatedAt` à l’heure de la modification (UTC), puis contrôler : `node scripts/check-fundamentals.mjs <fichier>`.
- Publier uniquement sur `news-live`.

Les bilans GAPKI suivent [GAPKI.md](GAPKI.md), les bilans WASDE sont dans `data.js` et `balance-data.mjs`.

## Chaque matin : FOB argentins

1. Lire `docs/terminal/live/price-status.json` sur la branche `prices-live` : `git show origin/prices-live:docs/terminal/live/price-status.json` (après `git fetch origin prices-live:refs/remotes/origin/prices-live`).
2. Si `sources.magyp.ok` vaut `true`, ne rien faire dans `arFob`.
3. Sinon, ouvrir les pages PampaIA (`1507-aceite-de-soja`, `1512-aceite-de-girasol`, `2304-harina-y-pellets-de-soja`, `2306` pour les pellets de tournesol, `1201-soja`, `1206-girasol`) et ajouter à `arFob` le dernier prix de chaque position ci-dessus, avec sa date, si cette date manque encore. Garder les lignes précédentes.
4. Signaler dans le compte rendu depuis quand le serveur officiel ne répond plus.

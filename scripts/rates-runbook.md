# Relevé quotidien des contrats de taux et du dirham sur TradingView

Cette marche à suivre complète `scripts/futures-runbook.md`. Elle met à jour `docs/terminal/live/rates-futures.json` sur la branche `futures-live`, que la rubrique **Macro & taux** lit au chargement : probabilités des décisions de la Fed (contrats Fed Funds 30 jours) et de la BCE (contrats €STR 3 mois), cours du dirham. Elle se fait dans la même session que le relevé des contrats à terme, après l’étape 4 de `futures-runbook.md` et avant sa publication.

## Règles

- Publier uniquement sur la branche `futures-live`, et uniquement `docs/terminal/live/rates-futures.json` en plus des deux fichiers du relevé des contrats à terme. Ne jamais pousser sur `main` ni modifier le code.
- Copier la réponse de l’outil telle quelle. Ne jamais corriger, arrondir, compléter ou inventer une valeur.

## 1. Liste des symboles

Depuis le clone de `main` :

```bash
python3 scripts/update-rates.py --symbols
```

La commande affiche la liste JSON des symboles du jour (15 contrats Fed Funds, 7 contrats €STR, 3 cours de change).

## 2. Interroger TradingView

Un seul appel à l’outil `get_symbol_data_batch` du connecteur TradingView (`mcp__TRADINGVIEW__mcp-tv-get-symbol-data-batch`), avec :

- `symbols` : la liste affichée à l’étape 1, telle quelle ;
- `columns` : `["name", "description", "close", "change", "update_mode"]`.

## 3. Écrire le relevé

Créer `releve-taux.json` hors du dépôt en y copiant l’objet `data` de la réponse, sans le modifier :

```json
{"CBOT:ZQZ2026": {"close": 95.93, "description": "30 Day Federal Funds Futures (Dec 2026)", "name": "ZQZ2026", "change": 0.0026, "update_mode": "streaming"}, "…": {}}
```

## 4. Contrôler

```bash
python3 scripts/update-rates.py "$TMPDIR/futures-live/docs/terminal/live" --input releve-taux.json
```

| Résultat | Action |
| --- | --- |
| Code 0 | Publier avec les autres fichiers de `futures-live`. |
| « échéance décrite … différente du symbole » | Erreur de copie : recopier l’objet `data` et relancer une seule fois. |
| « écart de … avec le dernier cours publié » | Ne rien corriger : la cotation est écartée, les autres sont publiées. Le signaler. |
| Code 2, relevé rejeté | Ne rien corriger. Publier l’état écrit par le script et le signaler. |
| TradingView ne répond pas | `python3 scripts/update-rates.py "$TMPDIR/futures-live/docs/terminal/live" --unavailable "motif"`, puis publier. |

## 5. Publier

Ajouter le fichier au commit du relevé des contrats à terme :

```bash
cd "$TMPDIR/futures-live"
git add docs/terminal/live/rates-futures.json
```

Puis suivre l’étape 5 de `futures-runbook.md`. Le compte rendu indique, pour la Fed et la BCE, le cours du premier contrat et le nombre de cotations retenues.

## Calendriers

Les dates des réunions du FOMC et de la BCE sont dans `docs/terminal/macro-model.mjs` (`FOMC_MEETINGS`, `ECB_MEETINGS`). Elles couvrent les réunions jusqu’en janvier 2028 pour la Fed et décembre 2027 pour la BCE : ajouter les dates suivantes quand les banques centrales les publient.

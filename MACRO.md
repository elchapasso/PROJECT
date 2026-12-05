# Macro & taux

La rubrique **Macro & taux** d’Oléa Terminal suit la politique monétaire américaine et européenne et le risque de change du dirham. Elle a trois pages :

- [Fed · États-Unis](https://elchapasso.github.io/PROJECT/#fed) : probabilités des décisions du FOMC (méthode CME FedWatch), trajectoire attendue face aux projections du FOMC, tableau de bord du double mandat, règles de Taylor ;
- [BCE · Zone euro](https://elchapasso.github.io/PROJECT/#bce) : probabilités des décisions de la BCE tirées des contrats €STR, indicateurs d’inflation, d’activité, de monnaie et de stress, règle de Taylor paramétrable ;
- [Risque de change MAD](https://elchapasso.github.io/PROJECT/#change) : EUR/USD, EUR/MAD et USD/MAD, mécanique du panier, cours à terme théoriques, cônes de risque, scénarios Fed / BCE, exposition d’un cargo en dirhams, taux directeurs comparés.

## Données et mises à jour

| Données | Source officielle | Mise à jour | Fichier |
|---|---|---|---|
| Taux directeurs, inflation, emploi, activité, anticipations, marchés et projections du FOMC (34 séries) | [FRED](https://fred.stlouisfed.org/), Réserve fédérale de Saint-Louis | workflow `update-macro.yml`, 4 fois par jour | `macro-live` : `docs/terminal/live/macro-feed.json` |
| Taux de la BCE, €STR, IPCH (jeu HICP), chômage, PIB, M3, crédit, courbe AAA, CISS, SPF, EUR/USD (19 séries) | [Portail de données de la BCE](https://data.ecb.europa.eu/) | même workflow | même fichier |
| Cours de référence EUR/MAD et USD/MAD | [Bank Al-Maghrib](https://www.bkam.ma/Marches/Principaux-indicateurs/Marche-des-changes/Cours-de-change/Cours-de-reference) | même workflow, quand le site répond (il refuse souvent les serveurs de GitHub) | même fichier |
| Contrats Fed Funds 30 jours (ZQ), €STR 3 mois (FST3), cours FX_IDC du dirham | TradingView (CBOT, Eurex) | tâche planifiée du matin, `scripts/rates-runbook.md` | `futures-live` : `docs/terminal/live/rates-futures.json` |

`scripts/macro_lib.py` décrit chaque série (identifiant, fréquence, unité, bornes de contrôle). Une série BCE peut avoir plusieurs clés candidates : la première qui renvoie une observation récente est retenue (l’IPCH est passé au jeu `HICP` le 4 février 2026, avec l’entrée de la Bulgarie). Une série en échec garde sa dernière version. Le workflow n’échoue (courriel de GitHub) que si FRED ou la BCE restent indisponibles plus de 48 heures, ou une série obligatoire plus de 72 heures ; Bank Al-Maghrib n’alerte jamais.

La page lit d’abord les branches de données, puis les copies intégrées `docs/terminal/macro/macro-feed.json` et `docs/terminal/macro/rates-futures.json`. Elle se relit toutes les 30 minutes tant qu’elle reste ouverte.

Lancer à la main : onglet **Actions** › **Actualiser la macro et les taux** › **Run workflow**, ou `python3 scripts/update-macro.py DOSSIER`. Tests : `python3 -m unittest tests.test_macro tests.test_rates` et `node --test tests/macro-model.test.mjs`.

## Méthodes

**Probabilités du FOMC** (`fedPath`, `meetingTree` dans `docs/terminal/macro-model.mjs`). Chaque contrat ZQ se règle sur la moyenne mensuelle du taux effectif (100 − cours). Pour une réunion le jour *d* d’un mois de *N* jours, le nouveau taux s’applique le lendemain : moyenne = (*d* × taux de début + (*N* − *d*) × taux de fin) / *N*. Le taux de fin est lu sur le mois suivant s’il n’a pas de réunion, sinon déduit du mois de la réunion ; le taux de début est celui du mois précédent sans réunion, ou la fin de la réunion précédente (taux effectif publié pour la première). La variation attendue est répartie entre les deux pas de 25 pb qui l’encadrent, et les probabilités se cumulent d’une réunion à l’autre, comme l’arbre binaire de [CME FedWatch](https://www.cmegroup.com/markets/interest-rates/cme-fedwatch-tool.html). Le recalcul peut différer de quelques points de l’outil officiel (cours retenus, arrondis).

**Probabilités de la BCE** (`ecbPath`). Chaque contrat €STR 3 mois couvre la période allant de sa date IMM à la date IMM trois mois plus tard. Le taux de dépôt change aux dates d’entrée en vigueur (début de la période de réserves qui suit la réunion) ; €STR = taux de dépôt + écart moyen des 20 derniers fixings. Les contrats étant trimestriels, la trajectoire retenue est la plus régulière qui reproduit exactement tous les prix (variations de norme minimale) : la moyenne de chaque trimestre est observée, sa répartition entre réunions est estimée. Un contrat déjà entré dans sa période est ramené à sa partie à venir grâce aux fixings publiés.

**Règles de Taylor.** i = r* + π + a(π − 2 %) + b × écart de production, écart ≈ −2 × (chômage − chômage d’équilibre). Fed : π = PCE sous-jacent, chômage d’équilibre du CBO, r* proposé = médiane long terme du FOMC − 2 %. BCE : π = IPCH sous-jacent, r* et chômage d’équilibre à fixer par l’utilisateur.

**Panier du dirham.** Le dirham est ancré à un panier 60 % euro, 40 % dollar, bande de ±5 %. À position constante dans la bande, EUR/MAD varie de 0,4 fois et USD/MAD de −0,6 fois la variation de l’EUR/USD. La page mesure ces élasticités sur 156 semaines et suit la position du dirham face au panier (0,6 ln EUR/MAD + 0,4 ln USD/MAD, base janvier 2022). Bank Al-Maghrib ne publie pas le cours central : la marge restante dans la bande n’est pas connue.

**Cours à terme et cônes.** Terme théorique par parité des taux (exact/360) : trajectoires implicites des fed funds et de l’€STR, taux directeur de Bank Al-Maghrib pour le dirham. Volatilité EUR/USD : EWMA (λ = 0,94) des variations quotidiennes de la référence BCE ; paires MAD : élasticité × volatilité EUR/USD, plus le bruit propre au dirham (indépendant). Fourchettes lognormales à 68 % et 95 % centrées sur le terme. Elles ne couvrent pas une révision de la bande ou du panier.

**Scénarios.** Une surprise de la Fed ou de la BCE (en pb, au-delà de ce que le marché anticipe) est supposée se transmettre entièrement au taux à 2 ans ; l’EUR/USD réagit selon la sensibilité à l’écart 2 ans estimée sur des variations hebdomadaires (2 ans). Si l’estimation est peu fiable (signe positif ou R² < 0,05), −2,5 % par point est retenu ; la valeur est modifiable.

## Calendriers à tenir à jour

`FOMC_MEETINGS` et `ECB_MEETINGS` (`docs/terminal/macro-model.mjs`) couvrent les réunions jusqu’en janvier 2028 (Fed) et décembre 2027 (BCE). `BAM_DECISIONS` liste les décisions de Bank Al-Maghrib. Ajouter les nouvelles dates à leur publication, avec la source.

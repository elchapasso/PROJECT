"""Indicateurs macroéconomiques et de change d’Oléa Terminal : lecture des sources officielles, contrôles, fusion.

Sources, toutes en accès libre et sans clé :
- FRED (Réserve fédérale de Saint-Louis) : taux directeurs américains, inflation, emploi, activité, anticipations,
  marchés et projections médianes du FOMC (fichiers fredgraph.csv) ;
- Portail de données de la BCE (data-api.ecb.europa.eu) : taux directeurs, €STR, IPCH (jeu HICP depuis le 4 février 2026), chômage, PIB, salaires
  négociés, M3, crédit, courbe des taux AAA, indice de stress CISS, EUR/USD ;
- Bank Al-Maghrib : cours de référence EUR/MAD et USD/MAD du jour (page officielle « Cours de référence »).

Chaque lecteur renvoie des lignes [date ISO, valeur]. Une série BCE peut avoir plusieurs clés candidates (changement
de composition de la zone euro) : la première qui renvoie des données récentes est retenue et notée dans l’état.
"""
from __future__ import annotations

import csv
import io
import math
import re
from datetime import date, datetime, timedelta
from html import unescape
from urllib.parse import urlencode
from urllib.request import Request, urlopen

USER_AGENT = "Mozilla/5.0 (compatible; OleaTerminal-MacroData/1.0; +https://github.com/elchapasso/PROJECT)"
FRED = "https://fred.stlouisfed.org/graph/fredgraph.csv"
FRED_PAGE = "https://fred.stlouisfed.org/series/"
ECB = "https://data-api.ecb.europa.eu/service/data/"
ECB_PAGE = "https://data.ecb.europa.eu/data/datasets/"
BAM_RATES = "https://www.bkam.ma/Marches/Principaux-indicateurs/Marche-des-changes/Cours-de-change/Cours-de-reference"

DAILY_START = date(2022, 1, 1)
WEEKLY_START = date(2018, 1, 1)
MONTHLY_START = date(2010, 1, 1)


def spec(source, ids, freq, unit, label, bounds, required=False, digits=3, start=None, steps=False):
    """`steps` : taux administré publié chaque jour mais modifié rarement ; seuls les changements sont conservés."""
    starts = {"d": DAILY_START, "w": WEEKLY_START}
    return {"source": source, "ids": ids if isinstance(ids, list) else [ids], "freq": freq, "unit": unit, "label": label,
            "bounds": bounds, "required": required, "digits": digits, "start": start or starts.get(freq, MONTHLY_START), "steps": steps}


# clé : spécification. Les bornes sont des garde-fous de format (unité, échelle), pas des prévisions.
SERIES = {
    # ---------- États-Unis · Fed ----------
    "usTargetHigh": spec("fred", "DFEDTARU", "d", "%", "Fed funds · borne haute", (0, 15), True, start=date(2015, 1, 1), steps=True),
    "usTargetLow": spec("fred", "DFEDTARL", "d", "%", "Fed funds · borne basse", (0, 15), True, start=date(2015, 1, 1), steps=True),
    "usEffr": spec("fred", "EFFR", "d", "%", "Taux effectif des fed funds (EFFR)", (0, 15), True),
    "usSofr": spec("fred", "SOFR", "d", "%", "SOFR", (0, 15)),
    "usIorb": spec("fred", "IORB", "d", "%", "Taux des réserves (IORB)", (0, 15), steps=True),
    "usPce": spec("fred", "PCEPI", "m", "indice", "Déflateur PCE", (50, 400), True),
    "usCorePce": spec("fred", "PCEPILFE", "m", "indice", "PCE sous-jacent", (50, 400), True),
    "usCpi": spec("fred", "CPIAUCSL", "m", "indice", "IPC", (100, 600), True),
    "usCoreCpi": spec("fred", "CPILFESL", "m", "indice", "IPC sous-jacent", (100, 600)),
    "usUnrate": spec("fred", "UNRATE", "m", "%", "Taux de chômage", (1, 30), True, 1),
    "usPayrolls": spec("fred", "PAYEMS", "m", "milliers", "Emplois non agricoles (NFP)", (100000, 250000), True, 0),
    "usWages": spec("fred", "CES0500000003", "m", "USD/heure", "Salaire horaire moyen", (10, 100), digits=2),
    "usJolts": spec("fred", "JTSJOL", "m", "milliers", "Offres d’emploi (JOLTS)", (1000, 20000), digits=0),
    "usClaims": spec("fred", "ICSA", "w", "personnes", "Inscriptions hebdomadaires au chômage", (100000, 7000000), digits=0),
    "usSahm": spec("fred", "SAHMREALTIME", "m", "pt", "Règle de Sahm (temps réel)", (-2, 15), digits=2),
    "usNairu": spec("fred", "NROU", "q", "%", "Chômage non inflationniste (CBO)", (2, 10), digits=2),
    "usGdp": spec("fred", "A191RL1Q225SBEA", "q", "% an.", "PIB réel, t/t annualisé", (-40, 40), digits=1),
    "usIndpro": spec("fred", "INDPRO", "m", "indice", "Production industrielle", (50, 200), digits=2),
    "usRetail": spec("fred", "RSAFS", "m", "M USD", "Ventes au détail", (100000, 2000000), digits=0),
    "usBreakeven5": spec("fred", "T5YIE", "d", "%", "Point mort d’inflation 5 ans", (-3, 8), digits=2),
    "us5y5y": spec("fred", "T5YIFR", "d", "%", "Inflation anticipée 5 ans dans 5 ans", (-3, 8), digits=2),
    "usMichigan": spec("fred", "MICH", "m", "%", "Inflation attendue à 1 an (Michigan)", (-5, 20), digits=1),
    "us2y": spec("fred", "DGS2", "d", "%", "Treasury 2 ans", (0, 15), True, 2),
    "us10y": spec("fred", "DGS10", "d", "%", "Treasury 10 ans", (0, 15), True, 2),
    "us10y3m": spec("fred", "T10Y3M", "d", "pt", "Pente 10 ans − 3 mois", (-6, 6), digits=2),
    "usReal10": spec("fred", "DFII10", "d", "%", "Taux réel 10 ans (TIPS)", (-4, 8), digits=2),
    "usHighYield": spec("fred", "BAMLH0A0HYM2", "d", "pt", "Spread high yield (ICE BofA)", (0, 30), digits=2),
    "usNfci": spec("fred", "NFCI", "w", "indice", "Conditions financières (Chicago Fed)", (-3, 10), digits=3),
    "usDollar": spec("fred", "DTWEXBGS", "d", "indice", "Dollar large (Fed)", (50, 200), digits=2),
    "sepRate": spec("fred", "FEDTARMD", "a", "%", "Projection médiane du FOMC · fed funds", (0, 15), digits=3, start=date(2015, 1, 1)),
    "sepRateLongRun": spec("fred", "FEDTARMDLR", "a", "%", "Projection médiane du FOMC · long terme", (0, 15), digits=3, start=date(2015, 1, 1)),
    "sepCorePce": spec("fred", "JCXFEMD", "a", "%", "Projection médiane du FOMC · PCE sous-jacent", (-2, 15), digits=1, start=date(2015, 1, 1)),
    "sepUnrate": spec("fred", "UNRATEMD", "a", "%", "Projection médiane du FOMC · chômage", (1, 20), digits=1, start=date(2015, 1, 1)),
    "sepGdp": spec("fred", "GDPC1MD", "a", "%", "Projection médiane du FOMC · PIB réel", (-15, 15), digits=1, start=date(2015, 1, 1)),
    # ---------- Zone euro · BCE ----------
    "eaDfr": spec("ecb", "FM/D.U2.EUR.4F.KR.DFR.LEV", "d", "%", "Taux de la facilité de dépôt", (-2, 10), True, start=date(2015, 1, 1), steps=True),
    "eaMro": spec("ecb", "FM/D.U2.EUR.4F.KR.MRR_FR.LEV", "d", "%", "Taux des opérations principales", (-2, 10), True, start=date(2015, 1, 1), steps=True),
    "eaMlf": spec("ecb", "FM/D.U2.EUR.4F.KR.MLFR.LEV", "d", "%", "Taux de la facilité de prêt marginal", (-2, 10), start=date(2015, 1, 1), steps=True),
    "eaEstr": spec("ecb", "EST/B.EU000A2X2A25.WT", "d", "%", "€STR", (-2, 10), True),
    "eaEuribor3m": spec("ecb", "FM/M.U2.EUR.RT.MM.EURIBOR3MD_.HSTA", "m", "%", "Euribor 3 mois (moyenne mensuelle)", (-2, 10)),
    "eaHicp": spec("ecb", ["HICP/M.U2.N.000000.4D0.ANR", "HICP/M.I10.N.000000.4D0.ANR", "ICP/M.U2.N.000000.4.ANR"], "m", "% a/a", "IPCH", (-5, 20), True, 1),
    "eaCoreHicp": spec("ecb", ["HICP/M.U2.N.XEF000.4D0.ANR", "HICP/M.I10.N.XEF000.4D0.ANR", "ICP/M.U2.N.XEF000.4.ANR"], "m", "% a/a", "IPCH hors énergie et alimentation", (-5, 20), True, 1),
    "eaServices": spec("ecb", ["HICP/M.U2.N.SERV00.4D0.ANR", "HICP/M.I10.N.SERV00.4D0.ANR", "ICP/M.U2.N.SERV00.4.ANR"], "m", "% a/a", "IPCH services", (-5, 20), digits=1),
    "eaEnergy": spec("ecb", ["HICP/M.U2.N.NRGY00.4D0.ANR", "HICP/M.I10.N.NRGY00.4D0.ANR", "ICP/M.U2.N.NRGY00.4.ANR"], "m", "% a/a", "IPCH énergie", (-60, 80), digits=1),
    "eaUnemployment": spec("ecb", ["LFSI/M.U2.S.UNEHRT.TOTAL0.15_74.T", "LFSI/M.I10.S.UNEHRT.TOTAL0.15_74.T", "LFSI/M.I9.S.UNEHRT.TOTAL0.15_74.T"],
                           "m", "%", "Taux de chômage", (2, 20), True, 1),
    "eaGdp": spec("ecb", ["MNA/Q.Y.I10.W2.S1.S1.B.B1GQ._Z._Z._Z.EUR.LR.GY", "MNA/Q.Y.I9.W2.S1.S1.B.B1GQ._Z._Z._Z.EUR.LR.GY",
                          "MNA/Q.Y.U2.W2.S1.S1.B.B1GQ._Z._Z._Z.EUR.LR.GY"], "q", "% a/a", "PIB réel, glissement annuel", (-20, 20), digits=1),
    "eaWages": spec("ecb", ["STS/Q.U2.N.INWR.000000.3.ANR", "STS/Q.I10.N.INWR.000000.3.ANR", "STS/Q.I9.N.INWR.000000.3.ANR"],
                    "q", "% a/a", "Salaires négociés", (-5, 20), digits=1),
    "eaM3": spec("ecb", "BSI/M.U2.Y.V.M30.X.I.U2.2300.Z01.A", "m", "% a/a", "Masse monétaire M3", (-10, 30), digits=1),
    "eaLoansNfc": spec("ecb", "BSI/M.U2.Y.U.A20T.A.I.U2.2240.Z01.A", "m", "% a/a", "Crédit aux entreprises (ajusté)", (-15, 30), digits=1),
    "ea2y": spec("ecb", "YC/B.U2.EUR.4F.G_N_A.SV_C_YM.SR_2Y", "d", "%", "Taux souverain AAA 2 ans", (-2, 10), True, 2),
    "ea10y": spec("ecb", "YC/B.U2.EUR.4F.G_N_A.SV_C_YM.SR_10Y", "d", "%", "Taux souverain AAA 10 ans", (-2, 10), digits=2),
    "eaCiss": spec("ecb", "CISS/D.U2.Z0Z.4F.EC.SS_CIN.IDX", "d", "indice", "Indice de stress systémique (CISS)", (0, 1), digits=3),
    "eaSpfLongTerm": spec("ecb", ["SPF/Q.U2.HICP.POINT.LT.Q.AVG", "SPF/Q.U2.HICP.POINT.P60M.Q.AVG"], "q", "%",
                          "Inflation attendue à long terme (SPF)", (-2, 10), digits=2),
    "eurUsd": spec("ecb", "EXR/D.USD.EUR.SP00.A", "d", "USD/EUR", "EUR/USD · référence BCE", (.7, 1.8), True, 4, date(2018, 1, 1)),
    # ---------- Maroc · Bank Al-Maghrib ----------
    "madEur": spec("bam", "EUR", "d", "MAD/EUR", "EUR/MAD · cours de référence", (8, 14), digits=4),
    "madUsd": spec("bam", "USD", "d", "MAD/USD", "USD/MAD · cours de référence", (7, 13), digits=4),
}

# Délai (jours calendaires) au-delà duquel la dernière observation est jugée ancienne, par fréquence.
STALE_DAYS = {"d": 8, "w": 21, "m": 80, "q": 200, "a": 800}
# Délai avant alerte (passage en échec, courriel GitHub) d’une source ou d’une série obligatoire indisponible.
# Bank Al-Maghrib refuse les serveurs de GitHub (HTTP 403) : sa lecture est tentée sans jamais alerter ; les cours MAD
# quotidiens viennent du relevé TradingView de la tâche planifiée (scripts/rates-runbook.md).
ALERT_HOURS = {"fred": 48, "ecb": 48, "bam": None, "series": 72}


class SourceError(ValueError):
    """La source ne répond pas, ou sa réponse n’a pas le format attendu."""


def get(url, timeout=40):
    request = Request(url, headers={"User-Agent": USER_AGENT, "Accept": "*/*"})
    try:
        with urlopen(request, timeout=timeout) as response:
            return response.read().decode("utf-8-sig", "replace")
    except Exception as error:  # réseau, HTTP, délai
        raise SourceError(f"{url} : {error}") from error


def clean(value, digits):
    value = round(float(value), digits)
    return int(value) if value.is_integer() else value


def page_url(key, used_id=None):
    item = SERIES[key]
    ident = used_id or item["ids"][0]
    if item["source"] == "fred":
        return FRED_PAGE + ident
    if item["source"] == "ecb":
        flow, rest = ident.split("/", 1)
        return f"{ECB_PAGE}{flow}/{flow}.{rest}"
    return BAM_RATES


# ---------- FRED ----------
def fred_rows(raw, start, digits):
    """Observations d’un fichier fredgraph.csv (valeurs négatives admises ; « . » = pas d’observation)."""
    lines = list(csv.reader(io.StringIO(raw)))
    if not lines or len(lines[0]) < 2 or "date" not in lines[0][0].lower():
        raise SourceError("FRED : en-tête CSV inattendu")
    rows = []
    for line in lines[1:]:
        try:
            observation, value = date.fromisoformat(line[0]), float(line[1])
        except (IndexError, ValueError):
            continue
        if observation >= start and math.isfinite(value):
            rows.append([observation.isoformat(), clean(value, digits)])
    return rows


def fetch_fred(key, today):
    item = SERIES[key]
    ident = item["ids"][0]
    end = date(today.year + 5, 12, 31) if item["freq"] == "a" else today  # projections du FOMC : années à venir
    query = urlencode({"id": ident, "cosd": item["start"].isoformat(), "coed": end.isoformat()})
    rows = fred_rows(get(f"{FRED}?{query}"), item["start"], item["digits"])
    if not rows:
        raise SourceError(f"FRED {ident} : aucune observation")
    return rows, ident


# ---------- BCE ----------
def ecb_period(text):
    """Date ISO d’une période SDMX : 2026-11-28, 2026-11 (fin de mois → 1er du mois), 2026-Q3, 2026."""
    text = text.strip()
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", text):
        return text
    if re.fullmatch(r"\d{4}-\d{2}", text):
        return text + "-01"
    quarter = re.fullmatch(r"(\d{4})-?Q([1-4])", text)
    if quarter:
        return f"{quarter[1]}-{3 * int(quarter[2]) - 2:02d}-01"
    if re.fullmatch(r"\d{4}", text):
        return text + "-01-01"
    raise ValueError(text)


def ecb_rows(raw, start, digits):
    reader = csv.DictReader(io.StringIO(raw))
    if not reader.fieldnames or "TIME_PERIOD" not in reader.fieldnames or "OBS_VALUE" not in reader.fieldnames:
        raise SourceError("BCE : colonnes TIME_PERIOD / OBS_VALUE absentes")
    rows = {}
    for row in reader:
        try:
            observation, value = ecb_period(row["TIME_PERIOD"]), float(row["OBS_VALUE"])
        except (TypeError, ValueError):
            continue
        if observation >= start.isoformat() and math.isfinite(value):
            rows[observation] = clean(value, digits)
    return [[d, rows[d]] for d in sorted(rows)]


def fetch_ecb(key, today):
    """Essaie les clés candidates dans l’ordre ; retient la première dont la dernière observation est récente."""
    item = SERIES[key]
    params = urlencode({"startPeriod": item["start"].isoformat(), "format": "csvdata"})
    best, errors = None, []
    for ident in item["ids"]:
        try:
            rows = ecb_rows(get(f"{ECB}{ident}?{params}", timeout=60), item["start"], item["digits"])
        except SourceError as error:
            errors.append(str(error)[:140])
            continue
        if not rows:
            errors.append(f"{ident} : aucune observation")
            continue
        if not is_stale(rows[-1][0], item["freq"], today):
            return rows, ident
        best = best or (rows, ident)
    if best:
        return best
    raise SourceError(f"BCE {item['ids'][0]} : " + " ; ".join(errors[-2:]))


# ---------- Bank Al-Maghrib ----------
def bam_rows(html):
    """Cours de référence du tableau « Cours de référence » : {"EUR": [[date, cours]], "USD": [...]}.

    Le tableau donne les deux dernières dates de fixing (colonnes « Moyen »), dans l’ordre des en-têtes.
    """
    text = re.sub(r"<(script|style)[^>]*>.*?</\1>", " ", html, flags=re.S | re.I)
    text = unescape(re.sub(r"<[^>]+>", " ", text))
    text = re.sub(r"\s+", " ", text)
    anchor = re.search(r"Devises?", text, flags=re.I)
    if not anchor:
        raise SourceError("Bank Al-Maghrib : tableau des cours de référence introuvable")
    table = text[anchor.start():anchor.start() + 6000]
    dates = []
    for d, m, y in re.findall(r"(\d{2})/(\d{2})/(\d{4})", table[:400]):
        iso = date(int(y), int(m), int(d)).isoformat()
        if iso not in dates:
            dates.append(iso)
    if not dates:
        raise SourceError("Bank Al-Maghrib : dates de fixing introuvables")
    number = r"(\d{1,2},\d{2,5})"
    patterns = {"EUR": rf"\bEURO?\b\s+{number}(?:\s+{number})?", "USD": rf"DOLLAR\s+U\.?\s?S\.?\s?A\.?\s+{number}(?:\s+{number})?"}
    out = {}
    for code, pattern in patterns.items():
        match = re.search(pattern, table, flags=re.I)
        if not match:
            raise SourceError(f"Bank Al-Maghrib : ligne {code} introuvable")
        values = [float(v.replace(",", ".")) for v in match.groups() if v]
        out[code] = sorted([[dates[i], values[i]] for i in range(min(len(values), len(dates)))])
    for (d1, eur), (d2, usd) in zip(out["EUR"], out["USD"]):
        if d1 == d2 and not .85 <= eur / usd <= 1.6:
            raise SourceError(f"Bank Al-Maghrib : EUR/USD implicite incohérent le {d1} ({eur / usd:.3f})")
    return out


def fetch_bam():
    return bam_rows(get(BAM_RATES, timeout=60))


# ---------- Contrôles et fusion ----------
def is_stale(last, freq, today):
    return (today - date.fromisoformat(last)).days > STALE_DAYS[freq]


def check_rows(key, rows):
    """Erreurs de structure ou de vraisemblance d’une série complète."""
    low, high = SERIES[key]["bounds"]
    errors, previous = [], ""
    for d, v in rows:
        try:
            date.fromisoformat(d)
        except (TypeError, ValueError):
            errors.append(f"{key} : date invalide {d!r}")
            continue
        if d <= previous:
            errors.append(f"{key} : dates non triées ou en double ({d})")
        previous = d
        if not isinstance(v, (int, float)) or not math.isfinite(v) or not low <= v <= high:
            errors.append(f"{key} : valeur hors bornes {v} le {d} (attendu {low}–{high})")
    return errors[:3]


def compress_steps(rows):
    """Garde la première observation, chaque changement de niveau et la dernière observation."""
    out = []
    for i, (d, v) in enumerate(rows):
        if not out or out[-1][1] != v or i == len(rows) - 1:
            out.append([d, v])
    return out


def merge_append(current, fetched):
    """Fusion par date (Bank Al-Maghrib : la page ne donne que les deux derniers fixings). La source l’emporte."""
    rows = {d: v for d, v in current}
    rows.update({d: v for d, v in fetched})
    return [[d, rows[d]] for d in sorted(rows)]


def parse_instant(text):
    return datetime.fromisoformat(text.replace("Z", "+00:00")) if text else None

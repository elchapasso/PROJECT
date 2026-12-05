"""Relevé quotidien des contrats de taux et des cours du dirham pour la rubrique « Macro & taux » d’Oléa Terminal.

Usage :
  python3 scripts/update-rates.py --symbols [--today AAAA-MM-JJ]
      Affiche la liste JSON des symboles TradingView à demander aujourd’hui.
  python3 scripts/update-rates.py DOSSIER --input RELEVE.json [--today AAAA-MM-JJ]
      Contrôle le relevé (réponse de l’outil get_symbol_data_batch) et l’ajoute à DOSSIER/rates-futures.json.
  python3 scripts/update-rates.py DOSSIER --unavailable "motif"
      Enregistre que TradingView n’a pas répondu (les cours publiés restent en place).

DOSSIER est le dossier docs/terminal/live de la branche futures-live. Contrats suivis :
- Fed Funds 30 jours (CBOT:ZQ…) du mois en cours aux 14 mois suivants : probabilités des décisions du FOMC ;
- €STR 3 mois Eurex (EUREX:FST3…) : sept échéances trimestrielles non échues : trajectoire implicite de la BCE ;
- cours interbancaires indicatifs FX_IDC:EURMAD, FX_IDC:USDMAD et FX_IDC:EURUSD.
Le fichier garde l’historique de chaque symbole ; le jeu intégré docs/terminal/macro/rates-futures.json sert de base.
Code de sortie 2 : relevé rejeté (plus de la moitié des symboles absents ou invalides) ou TradingView indisponible.
La marche à suivre complète figure dans scripts/rates-runbook.md.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from datetime import date, datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BUNDLED = ROOT / "docs/terminal/macro/rates-futures.json"
SCHEMA = 1
CODES = "FGHJKMNQUVXZ"
MONTHS_EN = {m: i + 1 for i, m in enumerate(["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"])}
FX = {"FX_IDC:EURMAD": (8, 14), "FX_IDC:USDMAD": (7, 13), "FX_IDC:EURUSD": (.7, 1.8)}
MAX_JUMP = {"future": .75, "fx": .08}  # 75 pb sur un contrat de taux, 8 % sur un cours de change


def add_months(year, month, n):
    index = year * 12 + month - 1 + n
    return index // 12, index % 12 + 1


def third_wednesday(year, month):
    first = date(year, month, 1).weekday()  # lundi = 0
    return date(year, month, 1 + (2 - first) % 7 + 14)


def symbols_for(today):
    """Contrats à relever : 15 mois de Fed Funds et 7 trimestres d’€STR dont la période n’est pas échue."""
    out = []
    for n in range(15):
        y, m = add_months(today.year, today.month, n)
        out.append(f"CBOT:ZQ{CODES[m - 1]}{y}")
    y, m = today.year, (today.month - 1) // 3 * 3 + 3
    y, m = add_months(y, m, -3)
    while len([s for s in out if "FST3" in s]) < 7:
        end = third_wednesday(*add_months(y, m, 3))
        if end > today:
            out.append(f"EUREX:FST3{CODES[m - 1]}{y}")
        y, m = add_months(y, m, 3)
    return out + list(FX)


def kind(symbol):
    return "fx" if symbol in FX else "future"


def contract_month(symbol):
    match = re.search(r"([FGHJKMNQUVXZ])(\d{4})$", symbol)
    return (int(match[2]), CODES.index(match[1]) + 1) if match else None


def check_quote(symbol, quote, previous):
    """Erreur de format ou de vraisemblance d’une cotation, ou None."""
    close = quote.get("close") if isinstance(quote, dict) else None
    if not isinstance(close, (int, float)) or close != close:
        return "cours absent"
    if kind(symbol) == "fx":
        low, high = FX[symbol]
    else:
        low, high = (90, 100.5) if ":ZQ" in symbol else (90, 101)
        described = re.search(r"\((\w{3})\w* (\d{4})\)", quote.get("description", ""))
        if described and (int(described[2]), MONTHS_EN.get(described[1].lower())) != contract_month(symbol):
            return f"échéance décrite « {quote.get('description')} » différente du symbole"
    if not low <= close <= high:
        return f"cours {close} hors bornes ({low}–{high})"
    if previous:
        jump = abs(close - previous) if kind(symbol) == "future" else abs(close / previous - 1)
        if jump > MAX_JUMP[kind(symbol)]:
            return f"écart de {jump:.3f} avec le dernier cours publié ({previous}) : à vérifier"
    return None


def load(path):
    try:
        return json.loads(path.read_text())
    except (OSError, ValueError):
        return None


def merged_state(out):
    """Historique publié : jeu intégré complété par la branche futures-live (la branche l’emporte)."""
    state = {k: {d: v for d, v in rows} for k, rows in (load(BUNDLED) or {}).get("series", {}).items()}
    live = load(out / "rates-futures.json") or {}
    for key, rows in live.get("series", {}).items():
        state.setdefault(key, {}).update({d: v for d, v in rows})
    return state, live


def write(out, state, status, as_of):
    series = {k: sorted([d, v] for d, v in rows.items()) for k, rows in sorted(state.items()) if rows}
    body = ",\n".join(f"  {json.dumps(k)}: " + json.dumps(v, separators=(",", ":")) for k, v in series.items())
    stamp = datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    (out / "rates-futures.json").write_text(
        '{"schema": %d, "updatedAt": "%s", "asOf": %s, "source": "TradingView (CBOT, Eurex, FX_IDC)",\n "status": %s,\n "series": {\n%s\n}}\n'
        % (SCHEMA, stamp, json.dumps(as_of), json.dumps(status, ensure_ascii=False), body))


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("out", nargs="?")
    parser.add_argument("--symbols", action="store_true")
    parser.add_argument("--input")
    parser.add_argument("--unavailable")
    parser.add_argument("--today", type=date.fromisoformat)
    args = parser.parse_args()
    today = args.today or datetime.now(timezone.utc).date()
    expected = symbols_for(today)
    if args.symbols:
        print(json.dumps(expected))
        return 0
    if not args.out or not (args.input or args.unavailable):
        parser.error("DOSSIER et --input ou --unavailable sont requis")
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    state, live = merged_state(out)
    if args.unavailable:
        write(out, state, {"ok": False, "checkedAt": today.isoformat(), "message": "TradingView indisponible : " + args.unavailable}, live.get("asOf"))
        print("État « indisponible » enregistré ; cours publiés inchangés.")
        return 2
    raw = json.loads(Path(args.input).read_text())
    quotes = raw.get("data", raw)
    accepted, rejected = {}, {}
    for symbol in expected:
        previous = state.get(symbol, {})
        last = previous[max(previous)] if previous else None
        error = check_quote(symbol, quotes.get(symbol), last)
        if error:
            rejected[symbol] = error
        else:
            accepted[symbol] = quotes[symbol]["close"]
    ok = len(accepted) >= len(expected) / 2
    if ok:
        for symbol, close in accepted.items():
            state.setdefault(symbol, {})[today.isoformat()] = close
    status = {"ok": ok and not rejected, "checkedAt": today.isoformat(), "accepted": len(accepted), "rejected": rejected}
    write(out, state, status, today.isoformat() if ok else live.get("asOf"))
    for symbol in expected:
        print(f"  {symbol:20} " + (f"{accepted[symbol]}" if symbol in accepted else "REJETÉ · " + rejected[symbol]))
    print(f"{len(accepted)}/{len(expected)} cotations retenues" + ("" if ok else " : relevé rejeté, rien n’a été ajouté."))
    return 0 if ok else 2


if __name__ == "__main__":
    sys.exit(main())

"""Actualisation des indicateurs macroéconomiques et de change d’Oléa Terminal (rubrique « Macro & taux »).

Usage : python3 scripts/update-macro.py DOSSIER [--today AAAA-MM-JJ] [--only CLÉ,CLÉ]

DOSSIER est le dossier docs/terminal/live de la branche macro-live. Le script lit, s’ils existent,
DOSSIER/macro-feed.json et DOSSIER/macro-status.json (résultats précédents), interroge FRED, la BCE et
Bank Al-Maghrib (scripts/macro_lib.py), contrôle chaque série et écrit dans DOSSIER :
- macro-feed.json : séries complètes [date, valeur], avec source, identifiant, unité et lien ;
- macro-status.json : état de chaque source et de chaque série.
Une série en échec garde sa dernière version publiée. Les cours de Bank Al-Maghrib s’ajoutent jour après jour.
Code de sortie 2 : FRED ou la BCE indisponible depuis plus de 48 heures, ou une série obligatoire en échec depuis
plus de 72 heures. Bank Al-Maghrib (qui refuse souvent les serveurs de GitHub) n’alerte jamais.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import macro_lib as lib  # noqa: E402

SCHEMA = 1
SOURCE_NAMES = {"fred": "FRED · Réserve fédérale de Saint-Louis", "ecb": "Portail de données de la BCE", "bam": "Bank Al-Maghrib"}


def load_json(path):
    try:
        return json.loads(path.read_text())
    except (OSError, ValueError):
        return None


def iso_now():
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def older_than(stamp, hours):
    instant = lib.parse_instant(stamp)
    return instant is not None and instant < datetime.now(timezone.utc) - timedelta(hours=hours)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("out")
    parser.add_argument("--today", type=date.fromisoformat)
    parser.add_argument("--only", help="clés à interroger, séparées par des virgules (essais)")
    args = parser.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    today = args.today or datetime.now(timezone.utc).date()
    now = iso_now()
    previous = load_json(out / "macro-feed.json") or {}
    prev_status = load_json(out / "macro-status.json") or {}
    prev_series = previous.get("series", {})
    keys = [k for k in lib.SERIES if not args.only or k in args.only.split(",")]

    results, source_calls = {}, {"fred": [0, 0], "ecb": [0, 0], "bam": [0, 0]}
    bam = None
    for key in keys:
        item = lib.SERIES[key]
        started = time.time()
        try:
            if item["source"] == "fred":
                rows, used = lib.fetch_fred(key, today)
                time.sleep(.4)
            elif item["source"] == "ecb":
                rows, used = lib.fetch_ecb(key, today)
                time.sleep(.3)
            else:
                if bam is None:
                    try:
                        bam = lib.fetch_bam()
                    except lib.SourceError as error:
                        bam = error
                if isinstance(bam, Exception):
                    raise bam
                fetched = bam[item["ids"][0]]
                rows, used = lib.merge_append(prev_series.get(key, {}).get("rows", []), fetched), item["ids"][0]
            if item["steps"]:
                rows = lib.compress_steps(rows)
            errors = lib.check_rows(key, rows)
            if errors:
                raise lib.SourceError("; ".join(errors))
            results[key] = {"ok": True, "rows": rows, "id": used, "seconds": round(time.time() - started, 1)}
            source_calls[item["source"]][0] += 1
        except Exception as error:  # une série en échec n’empêche pas les autres
            results[key] = {"ok": False, "error": str(error)[:300], "seconds": round(time.time() - started, 1)}
            source_calls[item["source"]][1] += 1

    series, report, alerts = {}, {}, []
    for key, item in lib.SERIES.items():
        before = prev_series.get(key)
        result = results.get(key)
        prev_entry = prev_status.get("series", {}).get(key, {})
        if result and result["ok"]:
            rows, used = result["rows"], result["id"]
        elif before:
            rows, used = before["rows"], before.get("id", item["ids"][0])
        else:
            rows, used = [], item["ids"][0]
        if rows:
            series[key] = {"source": {"fred": "FRED", "ecb": "BCE", "bam": "Bank Al-Maghrib"}[item["source"]], "id": used,
                           "label": item["label"], "unit": item["unit"], "freq": item["freq"], "url": lib.page_url(key, used), "rows": rows}
        entry = {"source": item["source"], "id": used, "count": len(rows), "last": rows[-1][0] if rows else None,
                 "lastValue": rows[-1][1] if rows else None}
        if result is None:
            entry.update(prev_entry, count=len(rows))
        elif result["ok"]:
            entry["status"] = "stale" if lib.is_stale(rows[-1][0], item["freq"], today) else "ok"
            entry["lastSuccess"] = now
        else:
            entry.update(status="error", message=result["error"], failingSince=prev_entry.get("failingSince") or now,
                         lastSuccess=prev_entry.get("lastSuccess"))
            if item["required"] and older_than(entry["failingSince"], lib.ALERT_HOURS["series"]):
                alerts.append(f"{key} ({used}) en échec depuis {entry['failingSince']} : {result['error']}")
        report[key] = entry

    sources = {}
    for name, (ok, failed) in source_calls.items():
        before = prev_status.get("sources", {}).get(name, {})
        if ok + failed == 0:
            if before:
                sources[name] = before
            continue
        item = {"name": SOURCE_NAMES[name], "ok": ok > 0, "series": ok, "failed": failed}
        if ok:
            item["lastSuccess"] = now
        else:
            item.update(failingSince=before.get("failingSince") or now, lastSuccess=before.get("lastSuccess"),
                        error=next((r["error"] for k, r in results.items() if lib.SERIES[k]["source"] == name and not r["ok"]), ""))
            if lib.ALERT_HOURS[name] and older_than(item["failingSince"], lib.ALERT_HOURS[name]):
                alerts.append(f"{SOURCE_NAMES[name]} indisponible depuis {item['failingSince']} : {item['error']}")
        sources[name] = item

    changed = series != prev_series
    feed = {"schema": SCHEMA, "generatedAt": now if changed else previous.get("generatedAt", now), "series": series}
    status = {"schema": SCHEMA, "checkedAt": now, "today": today.isoformat(), "sources": sources, "series": report}
    if changed or not previous:
        body = ",\n".join(f"  {json.dumps(k)}: " + json.dumps(v, ensure_ascii=False, separators=(",", ":")) for k, v in series.items())
        (out / "macro-feed.json").write_text('{"schema": %d, "generatedAt": "%s", "series": {\n%s\n}}\n' % (SCHEMA, feed["generatedAt"], body))
    (out / "macro-status.json").write_text(json.dumps(status, ensure_ascii=False, indent=1) + "\n")

    for name, item in sources.items():
        print(f"[{name}] {'OK' if item['ok'] else 'ÉCHEC'} · {item.get('series', 0)} série(s) lue(s), {item.get('failed', 0)} en échec")
    for key, entry in report.items():
        line = f"  {key:16} {entry.get('status', '—'):6} {entry['count']:5} obs. · dernière {entry['last']} = {entry['lastValue']} · {entry['id']}"
        if entry.get("message"):
            line += " · " + entry["message"][:160]
        print(line)
    print("Données " + ("mises à jour." if changed else "inchangées."))
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as summary:
            summary.write("## Macro & taux · Oléa Terminal\n\n| Série | État | Dernière observation | Identifiant |\n|---|---|---|---|\n")
            for key, entry in report.items():
                summary.write(f"| {key} | {entry.get('status', '—')} | {entry['last']} = {entry['lastValue']} | {entry['id']} |\n")
            for line in alerts:
                summary.write(f"\n- ⚠️ {line}")
    if alerts:
        print("ALERTE :\n- " + "\n- ".join(alerts))
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())

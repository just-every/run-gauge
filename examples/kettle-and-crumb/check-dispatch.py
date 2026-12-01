"""Compare a Gauge directory download to the bakery's fictional opening roster."""

import argparse
import csv
from collections import Counter
from pathlib import Path


def check(directory):
    expected = {}
    with Path(__file__).with_name("clockify-detailed.csv").open(encoding="utf-8", newline="") as source:
        for entry in csv.DictReader(source):
            expected[entry["Client"]] = entry["Tags"]
    expected["Maungawhau Counter"] = "Isthmus AM"  # Signed after the source window.

    seen = {}
    ids = set()
    with directory.open(encoding="utf-8-sig", newline="") as download:
        reader = csv.DictReader(download)
        if not {"Client ID", "Client", "Delivery run"}.issubset(reader.fieldnames or []):
            raise ValueError("Use Download all active clients (CSV) after defining Delivery run.")
        for row in reader:
            name, client_id = row["Client"], row["Client ID"]
            if not client_id or client_id in ids or name in seen:
                raise ValueError(f"Missing or duplicate client identity for {name!r}")
            ids.add(client_id)
            seen[name] = row["Delivery run"]
    if seen != expected:
        errors = [f"{name}: expected {expected.get(name)!r}, got {seen.get(name)!r}"
                  for name in sorted(seen.keys() | expected.keys())
                  if expected.get(name) != seen.get(name)]
        raise ValueError("\n".join(errors))
    counts = Counter(seen.values())
    return f"{len(seen)} cafés reconciled. " + ", ".join(f"{run}: {counts[run]}" for run in sorted(counts))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path, help="CSV from Download all active clients")
    try:
        print(check(parser.parse_args().directory))
    except (OSError, ValueError, csv.Error) as error:
        parser.exit(1, f"{error}\n")

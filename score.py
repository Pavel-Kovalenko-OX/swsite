"""Score a katana run on swsite: which pages and API calls it got an answer for.

usage: python3 -I score.py KATANA_JSONL
"""
import json
import os
import sys
from urllib.parse import urlsplit

with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "truth.json")) as f:
    truth = json.load(f)
with open(sys.argv[1]) as f:
    head = f.read(1)
    f.seek(0)
    rows = json.load(f) if head == "[" else [json.loads(line) for line in f if line.strip()]

answered, errors = {}, {}
for r in rows:
    path = urlsplit(r.get("request", {}).get("endpoint", "")).path
    if r.get("error"):
        errors.setdefault(r["error"], []).append(path)
    status = (r.get("response") or {}).get("status_code")
    if status:
        answered.setdefault(path, set()).add(status)
for kind in ("pages", "api"):
    ok = [p for p in truth[kind] if 200 in answered.get(p, ())]
    print(f"{kind}: {len(ok)}/{len(truth[kind])}  missing: {[p for p in truth[kind] if p not in ok]}")
print("rows:", len(rows))
for e, paths in errors.items():
    print(f"error x{len(paths)}: {e}  {sorted(set(paths))[:5]}")

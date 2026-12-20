"""Calibration: scores every sample-patent pair with the exact production formula.

Similar pairs must score >= 0.45, unrelated pairs <= 0.10 (default threshold 0.40).
Usage: python calibrate.py [--markdown]
"""
import itertools
import json
import os
import sys

from scoring import evaluate

SIMILAR_MIN = 0.45
UNRELATED_MAX = 0.10
THRESHOLD = 0.40
SIMILAR_PAIRS = [("P1", "P2"), ("P1B", "P2B"), ("Q1", "Q2"), ("Q1B", "Q2B")]


def main():
    path = os.path.join(os.path.dirname(__file__), "..", "demo", "patents.json")
    with open(path, encoding="utf-8") as f:
        patents = {p["key"]: {**p, "id": p["key"]} for p in json.load(f)}

    similar = {frozenset(p) for p in SIMILAR_PAIRS}
    rows, failures = [], []
    for a, b in itertools.combinations(patents, 2):
        r = evaluate(patents[a], [patents[b]])["matches"][0]
        kind = "SIMILAR" if frozenset((a, b)) in similar else "unrelated"
        ok = r["score"] >= SIMILAR_MIN if kind == "SIMILAR" else r["score"] <= UNRELATED_MAX
        rows.append((a, b, kind, r["score"], r["claimOverlap"], ok))
        if not ok:
            failures.append((a, b, kind, r["score"]))

    md = "--markdown" in sys.argv
    if md:
        print("| Pair | Type | Score | Claim overlap | Expected | Result |")
        print("|---|---|---|---|---|---|")
    for a, b, kind, score, claim, ok in rows:
        if kind == "SIMILAR" or "--all" in sys.argv or not ok or score > 0.05:
            exp = f">= {SIMILAR_MIN}" if kind == "SIMILAR" else f"<= {UNRELATED_MAX}"
            res = "PASS" if ok else "FAIL"
            if md:
                print(f"| {a} vs {b} | {kind} | {score:.4f} | {claim:.4f} | {exp} | {res} |")
            else:
                print(f"{a:>4} vs {b:<4} {kind:<9} score={score:.4f} claimOverlap={claim:.4f} expect {exp:<8} {res}")
    unrelated = [r for r in rows if r[2] == "unrelated"]
    print(f"\nThreshold: {THRESHOLD}")
    print(f"Pairs checked: {len(rows)} ({len(SIMILAR_PAIRS)} similar, {len(unrelated)} unrelated)")
    print(f"Max unrelated score: {max(r[3] for r in unrelated):.4f}")
    print(f"Min similar score:   {min(r[3] for r in rows if r[2] == 'SIMILAR'):.4f}")
    if failures:
        print("CALIBRATION FAILED:", failures)
        sys.exit(1)
    print("CALIBRATION PASSED")


if __name__ == "__main__":
    main()

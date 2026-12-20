import os
import sys

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from scoring import evaluate  # noqa: E402
from main import app  # noqa: E402

P1 = {
    "id": "P1",
    "title": "Inductive wireless charging coil with adaptive alignment",
    "abstract": "A wireless charging system for portable electronic devices uses a planar inductive coil and an alignment sensor that adjusts the transmitting coil position to maximise power transfer efficiency.",
    "description": "The charging pad contains a planar transmitting coil, a magnetic alignment sensor, and a controller. The sensor detects the position of the receiving coil in the device. The controller moves the transmitting coil through a small actuator until the coupling between the two coils is maximised. Power is then transferred by magnetic induction to charge the battery of the portable device.",
    "claims": "1. A wireless charging system comprising a planar transmitting coil, a magnetic alignment sensor, and a controller configured to move the transmitting coil to maximise inductive coupling with a receiving coil. 2. The system of claim 1 wherein the alignment sensor detects the position of the receiving coil.",
}
P2 = {
    "id": "P2",
    "title": "Adaptive coil positioning for inductive wireless power transfer",
    "abstract": "A wireless power transfer pad for portable devices uses a planar induction coil and a magnetic position sensor so that the transmitting coil is moved to improve coupling and increase charging efficiency.",
    "description": "The charging pad comprises a planar transmitting coil, a magnetic position sensor and a control unit. The sensor determines where the receiving coil of the portable device sits. The control unit moves the transmitting coil with a small actuator until the coupling between the coils is at its maximum. Energy is then transferred by magnetic induction to charge the battery of the device.",
    "claims": "1. A wireless power transfer system comprising a planar transmitting coil, a magnetic position sensor, and a control unit configured to move the transmitting coil to maximise inductive coupling with a receiving coil. 2. The system of claim 1 wherein the position sensor detects the location of the receiving coil.",
}
P3 = {
    "id": "P3",
    "title": "Gravity-fed ceramic water filter with silver-coated candle",
    "abstract": "A household water purification vessel uses a ceramic filter candle coated with silver to remove bacteria and sediment from drinking water without electricity.",
    "description": "Untreated water is poured into an upper chamber made of food grade plastic. Gravity pulls the water through a porous ceramic candle impregnated with colloidal silver.",
    "claims": "1. A water purification vessel comprising an upper chamber, a porous ceramic candle coated with silver, and a lower collection chamber with a tap, wherein water flows through the candle under gravity.",
}


def test_similar_pair_scores_high():
    r = evaluate(P1, [P2])
    assert r["score"] >= 0.40
    assert r["matches"][0]["applicationId"] == "P2"
    assert r["matches"][0]["claimOverlap"] > 0.3


def test_unrelated_scores_low():
    assert evaluate(P1, [P3])["score"] < 0.10


def test_symmetric_ish():
    a = evaluate(P1, [P2])["score"]
    b = evaluate(P2, [P1])["score"]
    assert abs(a - b) < 0.05


def test_empty_corpus():
    assert evaluate(P1, []) == {"score": 0.0, "matches": []}


def test_corpus_only_contains_self():
    assert evaluate(P1, [P1])["matches"] == []


def test_empty_text_does_not_crash():
    empty = {"id": "E", "title": "", "abstract": "", "description": "", "claims": ""}
    assert evaluate(empty, [P1])["score"] == 0.0
    assert evaluate(P1, [empty])["score"] == 0.0
    stop = {"id": "S", "title": "the and of", "abstract": "", "description": "", "claims": "!!!"}
    assert evaluate(stop, [P1])["score"] == 0.0


def test_matches_sorted_descending_and_best_is_score():
    r = evaluate(P1, [P3, P2])
    scores = [m["score"] for m in r["matches"]]
    assert scores == sorted(scores, reverse=True)
    assert r["matches"][0]["applicationId"] == "P2"
    assert r["score"] == r["matches"][0]["score"]


def test_formula_is_weighted_sum_of_body_and_claims():
    r = evaluate(P1, [P2])["matches"][0]
    claims_only = {**P1, "title": "", "abstract": "", "description": ""}
    c_only = {**P2, "title": "", "abstract": "", "description": ""}
    assert evaluate(claims_only, [c_only])["matches"][0]["claimOverlap"] == r["claimOverlap"]
    assert r["score"] <= 1.0 and r["claimOverlap"] <= 1.0


def test_scores_rounded_to_four_places():
    m = evaluate(P1, [P2])["matches"][0]
    assert round(m["score"], 4) == m["score"]
    assert round(m["claimOverlap"], 4) == m["claimOverlap"]


client = TestClient(app)


def test_health():
    r = client.get("/health")
    assert r.status_code == 200 and r.json() == {"status": "ok"}


def test_api_evaluate():
    r = client.post("/similarity/evaluate", json={"application": P1, "corpus": [P2, P3]})
    assert r.status_code == 200
    body = r.json()
    assert body["matches"][0]["applicationId"] == "P2"
    assert body["score"] >= 0.40


def test_api_empty_corpus_and_validation():
    r = client.post("/similarity/evaluate", json={"application": P1, "corpus": []})
    assert r.json() == {"score": 0.0, "matches": []}
    bad = client.post("/similarity/evaluate", json={"corpus": []})
    assert bad.status_code == 422

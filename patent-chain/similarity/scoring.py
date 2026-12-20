"""Pure TF-IDF similarity scoring for patent applications.

AI suggests, humans decide: this score only routes applications, it never approves,
rejects or invalidates anything.
"""
from __future__ import annotations

from typing import Any, Dict, Iterable, List

import numpy as np
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity

BODY_WEIGHT = 0.4
CLAIMS_WEIGHT = 0.6


def _body_text(app: Dict[str, Any]) -> str:
    parts = [app.get("title") or "", app.get("abstract") or "", app.get("description") or ""]
    return " ".join(p for p in parts if p).strip()


def _claims_text(app: Dict[str, Any]) -> str:
    return (app.get("claims") or "").strip()


def _cosines(target: str, others: List[str]) -> np.ndarray:
    """Cosine similarity of `target` to each text in `others` (TF-IDF fitted on all of them)."""
    if not others:
        return np.zeros(0)
    if not target.strip():
        return np.zeros(len(others))
    vectorizer = TfidfVectorizer(stop_words="english", ngram_range=(1, 2), sublinear_tf=True)
    try:
        matrix = vectorizer.fit_transform([target] + list(others))
    except ValueError:
        # empty vocabulary (e.g. only stop words / punctuation): treat as no similarity
        return np.zeros(len(others))
    sims = cosine_similarity(matrix[0:1], matrix[1:])[0]
    return np.nan_to_num(sims, nan=0.0)


def evaluate(application: Dict[str, Any], corpus: Iterable[Dict[str, Any]]) -> Dict[str, Any]:
    """Score `application` against every patent in `corpus`.

    score = 0.4 * cos(body) + 0.6 * cos(claims); claimOverlap = cos(claims).
    Returns {"score": best score, "matches": [{applicationId, score, claimOverlap}] sorted desc}.
    """
    others = [c for c in corpus if c.get("id") != application.get("id")]
    if not others:
        return {"score": 0.0, "matches": []}

    body_sims = _cosines(_body_text(application), [_body_text(o) for o in others])
    claim_sims = _cosines(_claims_text(application), [_claims_text(o) for o in others])

    matches = []
    for other, b, c in zip(others, body_sims, claim_sims):
        matches.append(
            {
                "applicationId": other.get("id"),
                "score": round(float(BODY_WEIGHT * b + CLAIMS_WEIGHT * c), 4),
                "claimOverlap": round(float(c), 4),
            }
        )
    matches.sort(key=lambda m: m["score"], reverse=True)
    return {"score": matches[0]["score"], "matches": matches}

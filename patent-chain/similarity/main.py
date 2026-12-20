"""FastAPI wrapper around scoring.evaluate (port 8000)."""
from typing import List, Optional

from fastapi import FastAPI
from pydantic import BaseModel

from scoring import evaluate

app = FastAPI(title="Patent Chain similarity service", version="1.0.0")


class PatentText(BaseModel):
    id: str
    title: str = ""
    abstract: str = ""
    description: str = ""
    claims: str = ""
    filingTimestamp: Optional[str] = None


class EvaluateRequest(BaseModel):
    application: PatentText
    corpus: List[PatentText] = []


@app.get("/health")
def health():
    return {"status": "ok"}


@app.post("/similarity/evaluate")
def similarity_evaluate(req: EvaluateRequest):
    return evaluate(req.application.model_dump(), [c.model_dump() for c in req.corpus])

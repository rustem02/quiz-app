from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from typing import List, Dict, Optional
from datetime import datetime, timezone

app = FastAPI(title="Mini Quiz API")


app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class Question(BaseModel):
    id: int
    body: str
    options: List[str]
    correctIndex: int

class Answer(BaseModel):
    questionId: int
    selectedIndex: int

class AttemptState(BaseModel):
    answers: List[Answer] = []
    remainingSec: int = 60
    finished: bool = False
    updatedAt: Optional[datetime] = None

class AttemptSaveRequest(BaseModel):
    attemptId: str = Field(min_length=1)
    answers: List[Answer] = []
    remainingSec: int = Field(ge=0)

class AttemptFinishRequest(BaseModel):
    attemptId: str = Field(min_length=1)


ATTEMPTS: Dict[str, AttemptState] = {}


BASE_QUESTIONS = [
    {"id": 1, "body": "2 + 2 = ?", "options": ["1", "2", "3", "4"], "correctIndex": 3},
    {"id": 2, "body": "Столица Казахстана?", "options": ["Алматы", "Астана", "Шымкент", "Караганда"], "correctIndex": 1},
]


QUESTIONS: List[Question] = []
for i in range(10):
    base = BASE_QUESTIONS[i % len(BASE_QUESTIONS)]
    q = Question(
        id=i + 1,
        body=base["body"] + (" (вариант " + str(i + 1) + ")" if i >= len(BASE_QUESTIONS) else ""),
        options=base["options"],
        correctIndex=base["correctIndex"],
    )
    QUESTIONS.append(q)


@app.get("/api/quiz", response_model=List[Question])
def get_quiz():
    return QUESTIONS

@app.post("/api/attempt/save")
def save_attempt(payload: AttemptSaveRequest):

    existing = ATTEMPTS.get(payload.attemptId)
    finished = existing.finished if existing else False
    ATTEMPTS[payload.attemptId] = AttemptState(
        answers=payload.answers,
        remainingSec=payload.remainingSec,
        finished=finished,
        updatedAt=datetime.now(timezone.utc),
    )
    return {"ok": True}

@app.get("/api/attempt/{attemptId}", response_model=AttemptState)
def get_attempt(attemptId: str):
    state = ATTEMPTS.get(attemptId)
    if state:
        return state

    return AttemptState()

@app.post("/api/attempt/finish")
def finish_attempt(payload: AttemptFinishRequest):
    state = ATTEMPTS.get(payload.attemptId)
    if not state:

        state = AttemptState()
        ATTEMPTS[payload.attemptId] = state
    state.finished = True
    state.remainingSec = max(0, state.remainingSec)
    state.updatedAt = datetime.now(timezone.utc)
    return {"ok": True}

@app.get("/")
def root():
    return {"status": "ok"}
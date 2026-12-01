from contextlib import asynccontextmanager
from pathlib import Path
from typing import AsyncIterator

from dotenv import load_dotenv
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

load_dotenv(Path(__file__).resolve().parents[2] / ".env")

from app.ai import (
    ANTHROPIC_MODEL,
    ChatRequest,
    chat_with_board,
    check_anthropic_connectivity,
)
from app.board_api import router as board_router
from app.database import initialize_database


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    initialize_database()
    yield


app = FastAPI(title="Project Management MVP", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:3000",
        "http://127.0.0.1:3000",
    ],
    allow_methods=["GET", "POST", "PATCH", "DELETE"],
    allow_headers=["Content-Type"],
)

STATIC_DIR = Path(__file__).resolve().parent.parent / "static"

app.include_router(board_router)


@app.get("/api/hello")
def hello():
    return {"message": "Hello from FastAPI"}


@app.get("/api/ai/connectivity")
async def ai_connectivity():
    answer = await check_anthropic_connectivity()
    return {
        "provider": "anthropic",
        "model": ANTHROPIC_MODEL,
        "answer": answer,
    }


@app.post("/api/users/{user_id}/board/chat")
async def ai_chat(user_id: str, request: ChatRequest):
    return await chat_with_board(user_id, request)


app.mount("/", StaticFiles(directory=STATIC_DIR, html=True), name="frontend")

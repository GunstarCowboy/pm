from pathlib import Path

from dotenv import load_dotenv
from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

load_dotenv(Path(__file__).resolve().parents[2] / ".env")

app = FastAPI(title="Project Management MVP")

STATIC_DIR = Path(__file__).resolve().parent.parent / "static"


@app.get("/api/hello")
def hello():
    return {"message": "Hello from FastAPI"}


app.mount("/", StaticFiles(directory=STATIC_DIR, html=True), name="frontend")

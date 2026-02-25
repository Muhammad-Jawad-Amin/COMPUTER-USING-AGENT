import os
from fastapi import FastAPI
from sqlalchemy import update as sa_update
from contextlib import asynccontextmanager
from fastapi.staticfiles import StaticFiles
from fastapi.middleware.cors import CORSMiddleware

from backend.db.models import Session
from backend.api import agent, health, sessions
from backend.db.database import init_db, AsyncSessionLocal


async def _cleanup_stale_statuses() -> None:
    """Reset leftover active/running statuses from a previous server run."""
    async with AsyncSessionLocal() as db:
        await db.execute(
            sa_update(Session)
            .where(Session.status.not_in(["new", "switched"]))
            .values(status="switched")
        )
        await db.commit()


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Initialize the database and clean stale session states on startup."""
    await init_db()
    await _cleanup_stale_statuses()
    yield


app = FastAPI(title="Computer Use Agent API", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(health.router)
app.include_router(sessions.router)
app.include_router(agent.router)

_frontend = os.path.join(os.path.dirname(__file__), "..", "frontend")
if os.path.isdir(_frontend):
    app.mount("/", StaticFiles(directory=_frontend, html=True), name="frontend")

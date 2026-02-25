import json
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession
from sse_starlette.sse import EventSourceResponse
from fastapi import APIRouter, Depends, HTTPException, Request

from backend.db.models import Session
from backend.db.database import get_db
from backend.services.agent_manager import agent_manager

router = APIRouter(prefix="/api/v1/agent", tags=["agent"])


class TaskRequest(BaseModel):
    """Request body for submitting a task to the agent."""

    message: str


@router.post("/{session_id}/task")
async def submit_task(
    session_id: str,
    body: TaskRequest,
    db: AsyncSession = Depends(get_db),
):
    """Start an agent task for the given session."""
    session = await db.get(Session, session_id)
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
    await agent_manager.submit_task(session_id, body.message)
    return {"status": "started"}


@router.get("/{session_id}/stream")
async def stream_events(
    session_id: str, request: Request, db: AsyncSession = Depends(get_db)
):
    """SSE endpoint streaming agent events to the frontend."""
    session = await db.get(Session, session_id)
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")

    async def generator():
        async for event in agent_manager.get_event_stream(session_id):
            if await request.is_disconnected():
                break
            yield json.dumps(event)

    return EventSourceResponse(generator())


@router.post("/{session_id}/stop")
async def stop_task(session_id: str, db: AsyncSession = Depends(get_db)):
    """Cancel the running agent task for a session."""
    session = await db.get(Session, session_id)
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
    await agent_manager.stop_task(session_id)
    return {"status": "stopped"}

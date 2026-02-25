import uuid
import logging
from datetime import datetime, timezone
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, update as sa_update
from fastapi import APIRouter, Depends, HTTPException

from backend.db.database import get_db
from backend.db.models import Message, Session
from backend.db.schemas import (
    ActivateRequest,
    MessageOut,
    SessionCreate,
    SessionDetail,
    SessionSummary,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/v1/sessions", tags=["sessions"])


@router.post("", response_model=SessionDetail, status_code=201)
async def create_session(
    body: SessionCreate = SessionCreate(), db: AsyncSession = Depends(get_db)
):
    """Create a new session in 'new' state."""
    session = Session(id=str(uuid.uuid4()), title=body.title, status="new", messages=[])
    db.add(session)
    await db.commit()
    await db.refresh(session)
    return session


@router.get("", response_model=list[SessionSummary])
async def list_sessions(db: AsyncSession = Depends(get_db)):
    """Return all sessions ordered by most recently updated."""
    result = await db.execute(select(Session).order_by(Session.updated_at.desc()))
    return result.scalars().all()


@router.get("/{session_id}", response_model=SessionDetail)
async def get_session(session_id: str, db: AsyncSession = Depends(get_db)):
    """Return full details for a single session."""
    session = await db.get(Session, session_id)
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
    return session


@router.get("/{session_id}/messages", response_model=list[MessageOut])
async def get_session_messages(session_id: str, db: AsyncSession = Depends(get_db)):
    """Return all persisted messages for a session in order."""
    session = await db.get(Session, session_id)
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
    result = await db.execute(
        select(Message).where(Message.session_id == session_id).order_by(Message.id)
    )
    return result.scalars().all()


@router.delete("/{session_id}", status_code=204)
async def delete_session(session_id: str, db: AsyncSession = Depends(get_db)):
    """Delete a session and all its messages, stopping the agent if running."""
    session = await db.get(Session, session_id)
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")

    try:
        from backend.services.agent_manager import agent_manager

        await agent_manager.stop_task(session_id)
    except Exception:
        pass

    result = await db.execute(select(Message).where(Message.session_id == session_id))
    for msg in result.scalars().all():
        await db.delete(msg)

    await db.delete(session)
    await db.commit()


@router.post("/{session_id}/activate", response_model=SessionDetail)
async def activate_session(
    session_id: str,
    body: ActivateRequest = ActivateRequest(),
    db: AsyncSession = Depends(get_db),
):
    """Activate a session, deactivating any currently active/running one.

    Stops the agent on any previously running session and optionally
    resets the shared display.
    """
    target = await db.get(Session, session_id)
    if not target:
        raise HTTPException(status_code=404, detail="Session not found")

    result = await db.execute(
        select(Session).where(
            Session.status.in_(["active", "running"]),
            Session.id != session_id,
        )
    )
    prev_sessions = result.scalars().all()

    for prev in prev_sessions:
        if prev.status == "running":
            try:
                from backend.services.agent_manager import agent_manager

                await agent_manager.stop_task(prev.id)
            except Exception:
                pass

        has_messages = prev.messages and len(prev.messages) > 0
        revert_status = "switched" if has_messages else "new"
        await db.execute(
            sa_update(Session).where(Session.id == prev.id).values(status=revert_status)
        )

    if body.reset_display:
        from backend.services import display_manager

        try:
            await display_manager.reset_display()
        except Exception:
            logger.exception("Failed to reset display")

    has_messages = target.messages and len(target.messages) > 0
    update_values = {"updated_at": datetime.now(timezone.utc)}
    if has_messages:
        update_values["status"] = "active"
    await db.execute(
        sa_update(Session).where(Session.id == session_id).values(**update_values)
    )
    await db.commit()

    await db.refresh(target)
    return target

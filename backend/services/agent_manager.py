import asyncio
import logging
from sqlalchemy import update
from datetime import datetime, timezone
from collections.abc import AsyncGenerator

from backend.db.models import Session
from backend.db.database import AsyncSessionLocal
from backend.services.agent_worker import AgentWorker

logger = logging.getLogger(__name__)


class AgentManager:
    """Singleton managing agent tasks, event queues, and SSE streams for all sessions."""

    def __init__(self) -> None:
        self._sessions: dict[str, dict] = {}

    async def _persist_messages(
        self, session_id: str, messages: list, status: str
    ) -> None:
        """Save the full message list and final status to the database."""
        async with AsyncSessionLocal() as db:
            await db.execute(
                update(Session)
                .where(Session.id == session_id)
                .values(
                    messages=messages,
                    status=status,
                    updated_at=datetime.now(timezone.utc),
                )
            )
            await db.commit()

    async def submit_task(self, session_id: str, user_message: str) -> None:
        """Spawn an asyncio task for this session. Returns immediately."""
        if session_id not in self._sessions:
            queue: asyncio.Queue = asyncio.Queue()
            worker = AgentWorker(session_id, queue)
            self._sessions[session_id] = {
                "queue": queue,
                "worker": worker,
                "task": None,
            }

        entry = self._sessions[session_id]
        existing = entry.get("task")

        if existing and not existing.done():
            existing.cancel()
            try:
                await existing
            except (asyncio.CancelledError, Exception):
                pass

        task = asyncio.create_task(
            entry["worker"].run(user_message, self._persist_messages)
        )
        entry["task"] = task

    async def get_event_stream(self, session_id: str) -> AsyncGenerator[dict, None]:
        """Yield events from the session queue, with heartbeats on timeout."""
        if session_id not in self._sessions:
            queue: asyncio.Queue = asyncio.Queue()
            self._sessions[session_id] = {"queue": queue, "worker": None, "task": None}

        queue = self._sessions[session_id]["queue"]

        yield {"type": "connected", "session_id": session_id}
        await asyncio.sleep(0)

        TERMINAL = {"completed", "error", "cancelled"}

        while True:
            try:
                event = await asyncio.wait_for(queue.get(), timeout=15.0)
                yield event
                await asyncio.sleep(0)
                if event.get("type") in TERMINAL:
                    break
            except asyncio.TimeoutError:
                yield {"type": "heartbeat"}
                await asyncio.sleep(0)

    async def stop_task(self, session_id: str) -> None:
        """Cancel the running agent task and wait for it to finish."""
        entry = self._sessions.get(session_id)
        if not entry:
            return
        task = entry.get("task")
        if task and not task.done():
            task.cancel()
            try:
                await task
            except (asyncio.CancelledError, Exception):
                pass


agent_manager = AgentManager()

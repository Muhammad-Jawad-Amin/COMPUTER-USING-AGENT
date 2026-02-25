# Computer Using Agent

A FastAPI-based backend for Anthropic's computer-use-demo that replaces the Streamlit UI with multi-session concurrency, real-time SSE streaming, and SQLite persistence.

## Features

- **Multi-session support** — Create and switch between multiple agent sessions
- **Real-time streaming** — SSE-based live output from the Claude agent
- **Persistent storage** — SQLite-backed session and message history
- **Virtual desktop** — Xvfb + noVNC for in-browser desktop access
- **Docker-ready** — Single container with all dependencies included

## Prerequisites

- [Docker](https://docs.docker.com/get-docker/) and Docker Compose
- An [Anthropic API key](https://console.anthropic.com/)

## Setup

**1. Clone and configure**

```bash
git clone https://github.com/muhammad65muneeb-create/COMPUTER-USING-AGENT.git
cd computer-using-agent
cp .env.example .env
```

**2. Set your API key** in `.env`:

```
ANTHROPIC_API_KEY=sk-ant-...
```

**3. Build and run**

```bash
docker compose up --build
```

**4. Open in browser**

| Service  | URL                                                           |
|----------|---------------------------------------------------------------|
| Frontend | [localhost:8000](http://localhost:8000)                        |
| API      | [localhost:8000/health](http://localhost:8000/health)          |
| noVNC    | [localhost:6080/vnc.html](http://localhost:6080/vnc.html?resize=scale&autoconnect=true) |

## Local Development (without Docker)

Requires Python 3.12 or lower, plus system packages (`xvfb`, `x11vnc`, `scrot`, `xdotool`).

```bash
./setup.sh              # creates venv and installs dependencies
source .venv/bin/activate
cp .env.example .env    # set ANTHROPIC_API_KEY
uvicorn backend.main:app --reload --port 8000
```

## Project Structure

```
backend/
├── main.py              # FastAPI app factory (uvicorn entrypoint)
├── config.py            # Pydantic settings
├── api/                 # Route handlers
│   ├── health.py        #   GET /health
│   ├── sessions.py      #   CRUD + activate sessions
│   └── agent.py         #   Task submission, SSE stream, stop
├── db/                  # SQLAlchemy models, schemas, engine
├── services/            # Core business logic
│   ├── agent_manager.py #   Session registry, task spawning, SSE
│   ├── agent_worker.py  #   Wraps sampling loop with queue callbacks
│   ├── display_manager.py # Display reset (Xvfb restart)
│   └── sampling_loop.py #   Claude API interaction loop
└── tools/               # Computer-use tools (bash, computer, edit)

frontend/                # Plain HTML/CSS/JS UI
image/                   # Container startup scripts (Xvfb, VNC, mutter)
sessiondb/               # SQLite database (created at runtime)
```

## API Reference

### Sessions

| Method   | Path                              | Description               |
|----------|-----------------------------------|---------------------------|
| `POST`   | `/api/v1/sessions`                | Create a new session      |
| `GET`    | `/api/v1/sessions`                | List all sessions         |
| `GET`    | `/api/v1/sessions/{id}`           | Get session details       |
| `GET`    | `/api/v1/sessions/{id}/messages`  | Get session messages      |
| `POST`   | `/api/v1/sessions/{id}/activate`  | Activate session          |
| `DELETE` | `/api/v1/sessions/{id}`           | Delete session            |

### Agent

| Method | Path                           | Description                  |
|--------|--------------------------------|------------------------------|
| `POST` | `/api/v1/agent/{id}/task`      | Submit task `{"message":"…"}`|
| `GET`  | `/api/v1/agent/{id}/stream`    | SSE event stream             |
| `POST` | `/api/v1/agent/{id}/stop`      | Cancel running task          |

### SSE Event Types

`connected` · `user_message` · `assistant_text` · `tool_use` · `tool_result` · `api_response` · `heartbeat` · `completed` · `error` · `cancelled`

## Environment Variables

| Variable           | Default                                       | Description          |
|--------------------|-----------------------------------------------|----------------------|
| `ANTHROPIC_API_KEY`| —                                             | Required. API key    |
| `DATABASE_URL`     | `sqlite+aiosqlite:///./sessiondb/sessions.db` | Database connection  |
| `HOST`             | `0.0.0.0`                                     | Server bind address  |
| `PORT`             | `8000`                                        | Server port          |

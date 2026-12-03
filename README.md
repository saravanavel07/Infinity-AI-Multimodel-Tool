# INFINITY AI

**Intelligence Without Boundaries.**

INFINITY AI is a full-stack multimodal intelligence and agentic orchestration platform powered by **LangGraph**, **React + TypeScript**, **Node/Express**, and a modular **Python + FastAPI + LangChain + Hugging Face** backend. It unifies text reasoning, image inspection, PDF/document analysis, speech-to-text transcription, neural text-to-speech synthesis, CSV statistical profiling, controlled code execution, and user-isolated vector memory behind a restrained dark-navy enterprise interface.

---

## Core Capabilities

- **LangGraph StateGraph Orchestration**: Typed state transitions (`input_processing` → `intent_detection` → `context_retrieval` → `model_selection` → `task_planning` → conditional agent execution → `response_validation` → `final_response`) with checkpointing and automatic single-retry validation.
- **Specialized Autonomous Agents**:
  - **Research Agent**: Evidence synthesis, semantic memory retrieval, and Google Search grounding with URL citations.
  - **Coding Agent**: Code generation, root-cause debugging, and isolated Node VM JavaScript evaluation.
  - **Data Analysis Agent**: CSV profiling (min, max, mean, missing counts, top categories) and inline SVG bar chart rendering.
  - **Document Agent**: Native multimodal PDF reading and text/code document Q&A.
  - **Multimodal Agent**: Image inspection, audio transcription (`gemini-3.5-transcribe`), text-to-speech (`gemini-3.8-flash-lite-tts`), and video analysis.
  - **Workflow Coordinator Agent**: Sub-agent extraction and multi-step synthesis.
- **Dual-Layer Memory & Vector Retrieval**:
  - **Short-Term Memory**: Conversation history, uploaded session files, and LangGraph `MemorySaver` checkpoints.
  - **Long-Term Memory**: User-isolated persistent knowledge embedded with `gemini-embedding-2` (plus optional Qdrant synchronization), supporting semantic search and explicit deletion.
- **Modular Model Registry**: Honest adapter system exposing active Gemini models and optional environment-configured OpenAI, Anthropic, Hugging Face, and local Ollama adapters.
- **Live Workspace Experience**: Real-time SSE stage updates and token streaming, stop generation, message editing, response regeneration, markdown/GFM tables, copyable code blocks, voice recording, and audio playback.
- **Evaluation & Security**: Real latency and validation pass-rate tracking, controlled VM sandbox, HMAC-signed Bearer tokens held in React memory, `scrypt` password hashing, path traversal confinement, rate limiting, and audit logs.

---

## System Architecture

```mermaid
flowchart TB
    UI[React + TypeScript Workspace] -->|HTTPS / SSE + Bearer Auth| API[Express API & Vite Server]
    API --> AUTH[HMAC Auth + Scrypt + Rate Limiter]
    API --> LG[LangGraph StateGraph Engine]
    LG --> MEM[Vector Memory Store / Qdrant]
    LG --> TOOLS[CSV Profiler · VM Sandbox · Web Grounding]
    LG --> ADAPTERS[Model Registry & Adapters]
    ADAPTERS --> GEMINI[Google Gemini 4 / Transcribe / TTS / Embeddings]
    ADAPTERS --> EXT[Optional: OpenAI · Anthropic · Hugging Face · Ollama]
    PY[Python FastAPI + LangGraph Service] -.->|Optional Microservice| ADAPTERS
```

---

## LangGraph Workflow

```mermaid
stateDiagram-v2
    [*] --> InputProcessing
    InputProcessing --> IntentDetection
    IntentDetection --> ContextRetrieval
    ContextRetrieval --> ModelSelection
    ModelSelection --> TaskPlanning
    TaskPlanning --> ResearchAgent: research
    TaskPlanning --> CodingAgent: coding
    TaskPlanning --> DataAnalysisAgent: data_analysis
    TaskPlanning --> DocumentAgent: document
    TaskPlanning --> MultimodalAgent: multimodal
    TaskPlanning --> WorkflowAgent: multi_agent
    TaskPlanning --> DirectChatAgent: conversational
    ResearchAgent --> ResponseValidation
    CodingAgent --> ResponseValidation
    DataAnalysisAgent --> ResponseValidation
    DocumentAgent --> ResponseValidation
    MultimodalAgent --> ResponseValidation
    WorkflowAgent --> ResponseValidation
    DirectChatAgent --> ResponseValidation
    ResponseValidation --> TaskPlanning: incomplete & retry < 1
    ResponseValidation --> FinalResponse: valid
    FinalResponse --> [*]
```

---

## Project Structure

```text
├── server.ts                         # Express + Vite full-stack server (port 3000)
├── server/
│   ├── config.ts                     # Env config, upload limits, provider checks
│   ├── store.ts                      # Atomic JSON persistence for sessions, memory, evals
│   ├── core/security.ts              # HMAC Bearer auth, scrypt, path confinement, VM sandbox
│   ├── api/routes.ts                 # REST + SSE endpoints (/api/*)
│   └── ai/
│       ├── graph/workflow.ts         # LangGraph StateGraph orchestration
│       ├── memory/vectorStore.ts     # Cosine similarity + Qdrant sync
│       ├── models/registry.ts        # Dynamic model catalog
│       ├── models/adapters.ts        # Gemini, OpenAI, Anthropic, HF, Ollama adapters
│       └── tools/workspaceTools.ts   # CSV statistical profiler
├── src/
│   ├── components/                   # SVG logo, particles, auth modal, markdown, charts
│   ├── pages/                        # Dashboard, Workspace, Agents, Memory, Evaluation
│   ├── services/api.ts               # In-memory Bearer token API + SSE client
│   └── types/infinity.ts             # TypeScript domain interfaces
├── backend/                          # Modular Python FastAPI + LangGraph service
│   ├── app/
│   │   ├── main.py
│   │   ├── config.py
│   │   └── ai/
│   │       ├── graph/workflow.py
│   │       ├── graph/state.py
│   │       ├── models/registry.py
│   │       └── memory/vector_store.py
│   ├── tests/test_workflow.py
│   ├── requirements.txt
│   └── Dockerfile
├── tests/security_and_tools.test.mjs # Node test suite
├── Dockerfile
└── docker-compose.yml
```

---

## Installation & Local Development

### Prerequisites
- Node.js 22+
- Python 3.12+ (for the standalone FastAPI backend)
- `GEMINI_API_KEY` environment secret

### 1. Run Full-Stack Web Platform (Port 3000)

```bash
npm install
cp .env.example .env
# Set GEMINI_API_KEY in .env or environment
npm run dev
```

Open `http://localhost:3000`.

### 2. Run Standalone Python FastAPI Backend (Optional Port 8000)

```bash
cd backend
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```

### 3. Docker Compose Deployment

```bash
docker compose up --build
```

This starts `infinity-web` (port 3000), `infinity-python-backend` (port 8000), and `qdrant` (port 6333).

---

## Key API Endpoints

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Service health and configured provider flags |
| `GET` | `/api/models` | Registered models and active multimodal pipelines |
| `POST` | `/api/auth/workspace-session` | Issues scoped Bearer session token |
| `POST` | `/api/auth/login` | Authenticates user credentials or admin passcode |
| `POST` | `/api/auth/register` | Registers a new user account with `scrypt` |
| `POST` | `/api/chat/stream` | Streams LangGraph stage events and response tokens (SSE) |
| `POST` | `/api/files/upload` | Validates and processes images, PDFs, CSVs, audio, code |
| `POST` | `/api/audio/transcribe` | Transcribes audio via `gemini-3.5-transcribe` |
| `POST` | `/api/audio/tts` | Synthesizes WAV speech via `gemini-3.8-flash-lite-tts` |
| `GET` / `POST` / `DELETE` | `/api/memory` | User-isolated vector memory CRUD & semantic search |
| `POST` | `/api/agents/sandbox` | Executes pure JS in timeout-bounded Node `vm` |
| `POST` | `/api/agents/compare` | Side-by-side multi-model prompt benchmark |
| `GET` / `POST` | `/api/evaluate` | Runs and queries pipeline evaluation metrics |

---

## Testing

```bash
# TypeScript type-checking & production build
npm run lint
npm run build

# Node unit & security tests
node --test tests/security_and_tools.test.mjs

# Python LangGraph tests (inside backend/)
pytest tests/test_workflow.py
```

---

## Troubleshooting

- **Models appear as `Unconfigured`**: External adapters (OpenAI, Anthropic, Hugging Face, Ollama) only activate when their server-side environment variables (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `HUGGINGFACE_API_KEY`, `OLLAMA_BASE_URL`) are present.
- **401 Unauthorized on direct API calls**: All workspace API routes require an `Authorization: Bearer <token>` header obtained via `/api/auth/*`.
- **Upload rejected**: Maximum file size is 15 MB and only supported document, image, audio, video, CSV, JSON, and source code MIME types are permitted.

---

## License

Apache-2.0

# INFINITY AI

<p align="center">
  <img src="https://capsule-render.vercel.app/api?type=waving&height=180&text=INFINITY%20AI&fontSize=52&fontAlignY=38&animation=twinkling&desc=Intelligence%20Without%20Boundaries&descAlignY=58&color=0:090B1A,50:3A1C71,100:00C2FF" alt="INFINITY AI animated particle banner" />
</p>

INFINITY AI is a full-stack multimodal intelligence and agentic orchestration platform powered by **LangGraph**, **React + TypeScript**, **Node/Express**, and a modular **Python + FastAPI + LangChain + Hugging Face** backend. It unifies text reasoning, image inspection, PDF/document analysis, speech-to-text transcription, neural text-to-speech synthesis, CSV statistical profiling, controlled code execution, and user-isolated vector memory behind a restrained dark-navy enterprise interface.

---

## 🧰 Tech Stack

<p align="center">
  <a href="https://react.dev/" title="React"><img src="https://cdn.jsdelivr.net/gh/devicons/devicon@latest/icons/react/react-original.svg" alt="React" width="72" height="72" /></a>
  &nbsp;&nbsp;
  <a href="https://www.typescriptlang.org/" title="TypeScript"><img src="https://cdn.jsdelivr.net/gh/devicons/devicon@latest/icons/typescript/typescript-original.svg" alt="TypeScript" width="72" height="72" /></a>
  &nbsp;&nbsp;
  <a href="https://nodejs.org/" title="Node.js"><img src="https://cdn.jsdelivr.net/gh/devicons/devicon@latest/icons/nodejs/nodejs-original.svg" alt="Node.js" width="72" height="72" /></a>
  &nbsp;&nbsp;
  <a href="https://expressjs.com/" title="Express"><img src="https://cdn.jsdelivr.net/gh/devicons/devicon@latest/icons/express/express-original.svg" alt="Express" width="72" height="72" /></a>
  &nbsp;&nbsp;
  <a href="https://vite.dev/" title="Vite"><img src="https://cdn.jsdelivr.net/gh/devicons/devicon@latest/icons/vitejs/vitejs-original.svg" alt="Vite" width="72" height="72" /></a>
</p>

<p align="center">
  <a href="https://www.python.org/" title="Python"><img src="https://cdn.jsdelivr.net/gh/devicons/devicon@latest/icons/python/python-original.svg" alt="Python" width="72" height="72" /></a>
  &nbsp;&nbsp;
  <a href="https://fastapi.tiangolo.com/" title="FastAPI"><img src="https://cdn.jsdelivr.net/gh/devicons/devicon@latest/icons/fastapi/fastapi-original.svg" alt="FastAPI" width="72" height="72" /></a>
  &nbsp;&nbsp;
  <a href="https://www.langchain.com/" title="LangChain"><img src="https://cdn.jsdelivr.net/gh/simple-icons/simple-icons@latest/icons/langchain.svg" alt="LangChain" width="72" height="72" /></a>
  &nbsp;&nbsp;
  <a href="https://huggingface.co/" title="Hugging Face"><img src="https://cdn.jsdelivr.net/gh/huggingface/transformers@main/docs/source/en/_static/img/hf-logo.svg" alt="Hugging Face" width="72" height="72" /></a>
  &nbsp;&nbsp;
  <a href="https://qdrant.tech/" title="Qdrant"><img src="https://cdn.jsdelivr.net/gh/qdrant/qdrant@master/docs/logo.svg" alt="Qdrant" width="72" height="72" /></a>
  &nbsp;&nbsp;
  <a href="https://www.docker.com/" title="Docker"><img src="https://cdn.jsdelivr.net/gh/devicons/devicon@latest/icons/docker/docker-original.svg" alt="Docker" width="72" height="72" /></a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/TypeScript-77.8%25-3178C6?style=for-the-badge&logo=typescript&logoColor=white" alt="TypeScript 77.8 percent" />
  <img src="https://img.shields.io/badge/Python-14.8%25-3776AB?style=for-the-badge&logo=python&logoColor=white" alt="Python 14.8 percent" />
  <img src="https://img.shields.io/badge/JavaScript-6.2%25-F7DF1E?style=for-the-badge&logo=javascript&logoColor=black" alt="JavaScript 6.2 percent" />
  <img src="https://img.shields.io/badge/Apache-2.0-D22128?style=for-the-badge&logo=apache&logoColor=white" alt="Apache 2.0 License" />
</p>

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
  - **Long-Term Memory**: User-isolated persistent knowledge embedded with `gemini-embedding-2`, plus optional Qdrant synchronization, semantic search, and explicit deletion.
- **Modular Model Registry**: Active Gemini models and optional environment-configured OpenAI, Anthropic, Hugging Face, and local Ollama adapters.
- **Live Workspace Experience**: Real-time SSE stage updates and token streaming, generation controls, message editing/regeneration, GFM tables, copyable code blocks, voice recording, and audio playback.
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
    ADAPTERS --> GEMINI[Google Gemini Models / Transcribe / TTS / Embeddings]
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
├── server.ts                         # Express + Vite full-stack server
├── server/
│   ├── config.ts                     # Environment configuration
│   ├── store.ts                      # Atomic JSON persistence
│   ├── core/security.ts              # Authentication and sandbox security
│   ├── api/routes.ts                 # REST and SSE endpoints
│   └── ai/
│       ├── graph/workflow.ts         # LangGraph orchestration
│       ├── memory/vectorStore.ts     # Vector memory and Qdrant sync
│       ├── models/registry.ts        # Model registry
│       ├── models/adapters.ts        # Gemini and optional providers
│       └── tools/workspaceTools.ts   # CSV statistical profiler
├── src/
│   ├── components/                   # Logo, particles, auth, markdown, charts
│   ├── pages/                        # Dashboard and workspace pages
│   ├── services/api.ts               # API and SSE client
│   └── types/infinity.ts             # TypeScript domain interfaces
├── backend/                          # Python FastAPI + LangGraph service
├── tests/security_and_tools.test.mjs
├── Dockerfile
└── docker-compose.yml
```

---

## Installation & Local Development

### Prerequisites

- Node.js 22+
- Python 3.12+ for the standalone FastAPI backend
- `GEMINI_API_KEY` environment secret

### Run the Full-Stack Platform

```bash
npm install
cp .env.example .env
# Set GEMINI_API_KEY in .env or the environment
npm run dev
```

Open `http://localhost:3000`.

### Run the Python Backend

```bash
cd backend
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```

### Docker Compose

```bash
docker compose up --build
```

This starts `infinity-web` on port 3000, `infinity-python-backend` on port 8000, and `qdrant` on port 6333.

---

## Key API Endpoints

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Service health and provider flags |
| `GET` | `/api/models` | Registered models and pipelines |
| `POST` | `/api/auth/workspace-session` | Creates a scoped Bearer session |
| `POST` | `/api/auth/login` | Authenticates credentials |
| `POST` | `/api/auth/register` | Registers a user with `scrypt` |
| `POST` | `/api/chat/stream` | Streams stages and response tokens |
| `POST` | `/api/files/upload` | Processes images, PDFs, CSVs, audio, code |
| `POST` | `/api/audio/transcribe` | Transcribes audio |
| `POST` | `/api/audio/tts` | Synthesizes speech |
| `GET` / `POST` / `DELETE` | `/api/memory` | Vector memory CRUD and search |
| `POST` | `/api/agents/sandbox` | Executes sandboxed JavaScript |
| `POST` | `/api/agents/compare` | Benchmarks multiple models |
| `GET` / `POST` | `/api/evaluate` | Runs and queries evaluation metrics |

---

## Testing

```bash
npm run lint
npm run build
node --test tests/security_and_tools.test.mjs
pytest tests/test_workflow.py
```

---

## Troubleshooting

- **Models appear as `Unconfigured`**: External adapters require their corresponding server-side API keys or base URLs.
- **401 Unauthorized**: Obtain a Bearer token through `/api/auth/*` and send it as `Authorization: Bearer <token>`.
- **Upload rejected**: The maximum file size is 15 MB; unsupported MIME types are rejected.

---

## License

Apache-2.0

<div align="center">

<img src="./docs/images/banner.svg" alt="Dabba AI — one workspace for chat, code and automation" width="100%"/>

# 🍱 Dabba AI

### One workspace for chat, code and automation. Every major model, running on your own server.

**43 AI models · 8 providers · Claude, GPT, Gemini & NVIDIA in one chat · Agents · Connectors · Scheduled skills · Self-hosted**

<br/>

[![Try Dabba](https://img.shields.io/badge/▶_Try_Dabba-Live_demo-CF4419?style=for-the-badge&labelColor=141414)](https://ai-x8ud.onrender.com/try)
[![Create an account](https://img.shields.io/badge/Create_an_account-↗-141414?style=for-the-badge&labelColor=CF4419)](https://ai-x8ud.onrender.com/signup)

<br/>

![Python](https://img.shields.io/badge/Python-3.11.5+-CF4419?style=for-the-badge&logo=python&logoColor=FFFFFF&labelColor=141414)
![FastAPI](https://img.shields.io/badge/API-FastAPI-CF4419?style=for-the-badge&logo=fastapi&logoColor=FFFFFF&labelColor=141414)
![React](https://img.shields.io/badge/UI-React_18-CF4419?style=for-the-badge&logo=react&logoColor=FFFFFF&labelColor=141414)
![Docker](https://img.shields.io/badge/Deploy-Docker_·_Helm-CF4419?style=for-the-badge&logo=docker&logoColor=FFFFFF&labelColor=141414)

![Stars](https://img.shields.io/github/stars/HasheemYodhin/ai?style=flat-square&color=CF4419&labelColor=141414)
![Last commit](https://img.shields.io/github/last-commit/HasheemYodhin/ai?style=flat-square&color=CF4419&labelColor=141414)
[![Platform CI](https://img.shields.io/github/actions/workflow/status/HasheemYodhin/ai/platform-ci.yml?style=flat-square&label=CI&labelColor=141414)](.github/workflows/platform-ci.yml)
![Node](https://img.shields.io/badge/Node.js-22+-CF4419?style=flat-square&labelColor=141414)

<br/>

**[Overview](#-overview)** · **[Features](#-key-features)** · **[Screenshots](#-screenshots)** · **[Architecture](#-architecture)** · **[Quick Start](#-quick-start)** · **[Providers](#-connect-a-model-provider)** · **[Deploy](#-deploy)** · **[Development](#-development)** · **[Docs](#-documentation)**

</div>

<br/>
<div align="center"><img src="./docs/images/divider.svg" width="100%" alt=""/></div>
<br/>

## ⚡ Overview

> **🌐 Live demo:** <https://ai-x8ud.onrender.com>. Try the guest chat at **[/try](https://ai-x8ud.onrender.com/try)** without an account.

Dabba is a **self-hosted AI workspace** for chat, code, documents, image generation, and automation. You can choose from **43 models from 8 providers** and switch at any time. You can run the web app and API locally, or deploy them together with Docker. Hosted model providers handle inference remotely, so a small server can run Dabba without loading a large model.

One FastAPI backend serves **four clients**: the web app, a terminal TUI, a VS Code extension, and a Chrome extension. Behind it sit a pluggable **provider gateway** (Anthropic, OpenAI, Google, NVIDIA, VyceAI, Hugging Face, Ollama, and local GGUF), an **agent runtime** with MCP connectors, and a **RAG pipeline** for your own documents.

<br/>
<div align="center"><img src="./docs/images/divider.svg" width="100%" alt=""/></div>
<br/>

## ✨ Key Features

<table>
<tr>
<td width="50%" valign="top">

### 💬 Chat

- **Streaming replies** with Markdown, code highlighting, and KaTeX math
- Upload **files and images**, with **voice** input where supported
- **Branch** conversations, and **save or share** messages
- In-browser **Python** runner, plus Java through JavaFiddle

</td>
<td width="50%" valign="top">

### 📄 Documents

- Generate **PDF, Word, Excel, PowerPoint, and Markdown** files
- **Templates**, including selectable resume layouts
- Live **progress updates** and a short **summary in chat**
- Edit and re-export drafts in `DocumentStudio`

</td>
</tr>
<tr>
<td width="50%" valign="top">

### 🗂️ Workspace

- Organize chats into **Projects**
- Reuse prompts from the **Prompt Library**
- Account preferences, **usage limits**, saved **memory**, and accent colors
- The **first account becomes the workspace owner**

</td>
<td width="50%" valign="top">

### 🔌 Tools & MCP

- Connect **MCP servers** from **Connectors** or **Settings → Tools (MCP)**
- **Scoped approval** requests before tools run
- **Hooks**, **scheduled skills**, and skill import
- File, shell, web, Docker, and SSH tools for agents

</td>
</tr>
<tr>
<td width="50%" valign="top">

### 🤖 Agents & Cowork

- An **agent loop** with a planner, executor, and tool registry
- **Subagents** and permission modes
- **Cowork**: describe the result you need, and Dabba works on it and reports back
- A task board for long-running work

</td>
<td width="50%" valign="top">

### 🛡️ Platform & Admin

- **Session auth**, **rate limiting**, and **encrypted** provider keys
- **SQLite** by default, or **PostgreSQL** (Neon supported)
- Runtime and **database monitors** in the admin dashboard
- A **guest mode** on `/try` with per-IP daily limits

</td>
</tr>
</table>

<br/>
<div align="center"><img src="./docs/images/divider.svg" width="100%" alt=""/></div>
<br/>

## 🖼️ Screenshots

> Captured from the live deployment at [ai-x8ud.onrender.com](https://ai-x8ud.onrender.com).

<div align="center">
<a href="https://ai-x8ud.onrender.com"><img src="./docs/screenshots/live-landing.png" alt="Dabba AI landing page" width="95%"/></a>
<br/><sub><b>Landing page:</b> 43 models from 8 providers, with Claude, GPT, Gemini, and NVIDIA in one chat</sub>
</div>

<br/>

<table>
<tr>
<td width="50%" align="center"><a href="https://ai-x8ud.onrender.com/try"><img src="./docs/screenshots/live-chat.png" alt="Live AI reply with a runnable Python code block"/></a><br/><sub><b>Live AI reply:</b> a code block you can run</sub></td>
<td width="50%" align="center"><a href="https://ai-x8ud.onrender.com/try"><img src="./docs/screenshots/live-try.png" alt="Try Dabba guest chat"/></a><br/><sub><b>Try Dabba:</b> guest chat, no account needed</sub></td>
</tr>
<tr>
<td width="50%" align="center"><a href="https://ai-x8ud.onrender.com/login"><img src="./docs/screenshots/live-login.png" alt="Log in"/></a><br/><sub><b>Log in</b></sub></td>
<td width="50%" align="center"><img src="./docs/screenshots/live-mobile.png" alt="Mobile guest chat" width="45%"/><br/><sub><b>Mobile</b></sub></td>
</tr>
</table>

### Inside the workspace

<table>
<tr>
<td width="50%" align="center"><img src="./docs/screenshots/cowork.png" alt="Cowork"/><br/><sub><b>Cowork</b></sub></td>
<td width="50%" align="center"><img src="./docs/screenshots/projects.png" alt="Projects"/><br/><sub><b>Projects</b></sub></td>
</tr>
<tr>
<td width="50%" align="center"><img src="./docs/screenshots/connectors.png" alt="MCP connectors"/><br/><sub><b>MCP Connectors</b></sub></td>
<td width="50%" align="center"><img src="./docs/screenshots/agents.png" alt="Agents"/><br/><sub><b>Agents</b></sub></td>
</tr>
<tr>
<td width="50%" align="center"><img src="./docs/screenshots/subagents.png" alt="Subagents"/><br/><sub><b>Subagents</b></sub></td>
<td width="50%" align="center"><img src="./docs/screenshots/scheduled-skills.png" alt="Scheduled skills"/><br/><sub><b>Scheduled Skills</b></sub></td>
</tr>
</table>

<details>
<summary><b>More screenshots</b></summary>
<br/>

| Prompt Library | Hooks | Earlier landing page |
| :---: | :---: | :---: |
| <img src="./docs/screenshots/prompt-library.png" alt="Prompt library" width="260"/> | <img src="./docs/screenshots/hooks.png" alt="Hooks" width="260"/> | <img src="./docs/screenshots/landing.png" alt="Earlier landing page" width="260"/> |

</details>

<br/>
<div align="center"><img src="./docs/images/divider.svg" width="100%" alt=""/></div>
<br/>

## 🏗️ Architecture

<div align="center">
<img src="./docs/images/architecture-flow.svg" alt="Dabba architecture: clients connect to the API layer, which feeds the agent loop, which drives the provider gateway, MCP connectors, RAG pipeline, document generation, and storage" width="100%"/>
</div>

<br/>

```mermaid
%%{init: {'theme':'base','themeVariables':{'fontSize':'14px','primaryColor':'#1a120e','primaryTextColor':'#ffffff','primaryBorderColor':'#CF4419','lineColor':'#FF7A45','clusterBkg':'#120f0e','clusterBorder':'#8a3a1c','titleColor':'#FF7A45','edgeLabelBackground':'#120f0e'}}}%%
flowchart TB
    subgraph CLIENTS["📥 Clients"]
        direction LR
        WEB["🌐 Web App<br/>(React · Vite)"]
        CHR["🧩 Chrome<br/>Extension<br/>(Sidebar)"]
        VSC["🧑‍💻 VS Code<br/>Extension<br/>(Side panel)"]
        TUI["⌨️ Terminal TUI<br/>(bin/dabba)"]
        SDK["🔗 API Clients<br/>(SDK · curl)"]
    end

    subgraph API["⚙️ API Layer · FastAPI"]
        direction LR
        CHAT["Chat & Platform API<br/>REST · SSE streaming"]
        AGAPI["Agent API<br/>Tool calling · Approvals"]
        V1["OpenAI-compatible<br/>/v1"]
    end

    subgraph CORE["🧠 Core Engine · Agent Loop"]
        PLAN["Planner<br/>Task breakdown"]
        EXEC["Executor<br/>Tool Registry · Permissions"]
        CTX["Context Manager<br/>Memory · Subagents · Hooks"]
        PLAN --> EXEC --> CTX
    end

    subgraph OUT["📤 Models · Tools · Data"]
        direction LR
        PROV["🤖 Provider Gateway<br/>43 models · 8 providers"]
        MCP["🔌 MCP<br/>Connectors"]
        RAG["📚 RAG<br/>Pipeline"]
        DOC["📄 Documents<br/>PDF · DOCX<br/>XLSX · PPTX"]
        DB[("🗄️ SQLite /<br/>PostgreSQL")]
    end

    WEB --> CHAT
    CHR --> CHAT
    VSC --> AGAPI
    TUI --> AGAPI
    SDK --> V1
    CHAT --> PLAN
    AGAPI --> PLAN
    V1 --> PLAN
    CTX --> PROV
    CTX --> MCP
    CTX --> RAG
    CTX --> DOC
    CTX --> DB

    classDef box fill:#1a120e,stroke:#CF4419,stroke-width:1.5px,color:#ffffff
    classDef core fill:#2a1408,stroke:#FF7A45,stroke-width:2px,color:#ffffff
    class WEB,CHR,VSC,TUI,SDK,CHAT,AGAPI,V1,PROV,MCP,RAG,DOC,DB box
    class PLAN,EXEC,CTX core
    style CLIENTS fill:#120f0e,stroke:#8a3a1c,color:#FF7A45
    style API fill:#120f0e,stroke:#8a3a1c,color:#FF7A45
    style CORE fill:#1d1210,stroke:#CF4419,stroke-width:2px,color:#FF7A45
    style OUT fill:#120f0e,stroke:#8a3a1c,color:#FF7A45
```

<details>
<summary><b>🗺️ Layered system diagram</b></summary>
<br/>

<div align="center">
<img src="./docs/images/architecture.svg" alt="Dabba system architecture" width="90%"/>
</div>

</details>

| Path | What lives there |
| --- | --- |
| [`frontend/`](frontend/) | React web client (Vite, Tailwind, Vitest, Playwright) |
| [`dabba/api/`](dabba/api/) | FastAPI server, endpoints, auth, streaming, rate limiting |
| [`dabba/agent/`](dabba/agent/) | Agent loop, planner, executor, MCP client, tool registry |
| [`dabba/providers/`](dabba/providers/) | Model provider integrations |
| [`dabba/platform/`](dabba/platform/) | Accounts, admin, storage (SQLite/Postgres), monitors |
| [`dabba/rag/`](dabba/rag/) | Document indexing, embeddings, hybrid search, reranker |
| [`dabba/model/`](dabba/model/) · [`dabba/trainer/`](dabba/trainer/) | Dabba's own transformer and training code |
| [`vscode-extension/`](vscode-extension/) · [`chrome-extension/`](chrome-extension/) | Editor and browser clients |
| [`helm/dabba/`](helm/dabba/) · [`deploy/`](deploy/) | Kubernetes chart, entrypoint, Litestream backups |

<br/>
<div align="center"><img src="./docs/images/divider.svg" width="100%" alt=""/></div>
<br/>

## 🚀 Quick Start

> **Requirements:** Python **3.11.5+** and Node.js **22+**

**1. Start the API** in one terminal, from the repository root:

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements-server.txt
DABBA_MODEL_PATH=rule_based DABBA_DATA_DIR="$PWD/.dabba-data" \
  python -m dabba.api.server --host 127.0.0.1 --port 8080
```

**2. Check API and storage readiness:**

```bash
curl --fail http://127.0.0.1:8080/ready
```

**3. Start the web app** in a second terminal:

```bash
cd frontend
npm ci
npm run dev
```

**4. Create the first account** at <http://localhost:5173/signup>. It becomes the **workspace owner** and can manage provider keys and connectors.

> [!NOTE]
> Vite proxies API requests to port `8080`. If your backend uses another address, set `VITE_API_URL` before starting Vite.

<br/>
<div align="center"><img src="./docs/images/divider.svg" width="100%" alt=""/></div>
<br/>

## 🔑 Connect a Model Provider

Add a provider key under **Settings → API Keys**, or set the matching environment variable on the API server. Then refresh the model picker.

> **Key precedence:** saved model-specific key → saved provider key → environment variable

| Provider | Environment variable | Typical use |
| --- | --- | --- |
| 🟩 NVIDIA | `NVIDIA_API_KEY` | Nemotron chat and FLUX.1-dev image generation |
| 🔷 Google | `GEMINI_API_KEY` | Gemini chat, reasoning, and vision on supported models |
| 🌀 VyceAI | `VYCEAI_API_KEY` | GLM 5.3 Flash, Nemotron 3.5 Super VL, GPT-OSS 120B, and Wave |
| FreeModel | `FREEMODEL_API_KEY` | Five [free-plan chat models](https://freemodel.in/docs/free-plan), with a shared quota and one-time Telegram verification |
| ⚫ OpenAI | `OPENAI_API_KEY` | GPT chat and optional hosted transcription |
| 🟠 Anthropic | `ANTHROPIC_API_KEY` | Claude chat and tool use |
| 🤗 Hugging Face | `HF_TOKEN` | Supported hosted models |

**🎨 Image generation.** Select **FLUX.1-dev (Image)**, or choose **Create an image** from the composer. FLUX uses NVIDIA credentials.

For AI Horde, set `HORDE_API_KEY` in your server environment or in the Render service’s **Environment** page. Restart Dabba, then select **AI Horde (Image)** in the chat model picker. AI Horde sends prompts to community workers, and wait times depend on the queue.

**🌀 VyceAI.** Use **Test key** in Settings. If the provider rejects the request, verify your VyceAI account. Promotional access and quotas depend on the provider account.

Use [`.env.example`](.env.example) as a configuration reference.

> [!WARNING]
> Keep real keys and database URLs in your host's secret settings. Never commit them.

### 📊 Usage limits

These server variables set rolling chat token limits for each account. Set a window to `0` for unlimited usage in that window. Provider spend and rate limits are configured in each provider's dashboard.

| Window | Variable | Default |
| --- | --- | ---: |
| 5 hours | `DABBA_CHAT_TOKEN_LIMIT_5H` | 250,000 |
| Daily | `DABBA_CHAT_TOKEN_LIMIT_DAILY` | 1,000,000 |
| Weekly | `DABBA_CHAT_TOKEN_LIMIT_WEEKLY` | 4,000,000 |

<br/>
<div align="center"><img src="./docs/images/divider.svg" width="100%" alt=""/></div>
<br/>

## 📦 Deploy

<details open>
<summary><b>🐳 Docker</b></summary>
<br/>

The production image builds the web app and serves it from the API. Mount `/data` for persistent files and local databases.

```bash
docker build -t dabba .
docker run --name dabba --rm -p 127.0.0.1:8080:8080 \
  -e DABBA_LOW_MEMORY=true \
  -v dabba-data:/data dabba
```

Open <http://127.0.0.1:8080>. Use `/health` to check the API process, and `/ready` to check whether it can reach platform storage.

</details>

<details>
<summary><b>☁️ Render (512 MB) with optional Neon Postgres</b></summary>
<br/>

1. Use the [Render Blueprint](render.yaml), or a Docker web service built from the [Dockerfile](Dockerfile). The Blueprint listens on port `10000` and checks `/ready`.
2. Keep **one** API worker, and set `DABBA_LOW_MEMORY=true` and `DABBA_MODEL_PATH=rule_based`. Add the keys for the hosted models you use.
3. For Neon, add its pooled PostgreSQL connection string as the secret `DATABASE_URL`, keeping the TLS settings that come with the URL. SQLite is used when this variable is unset.
4. Keep `/data` on persistent storage for uploaded files and artifact binaries. Keep `DABBA_MASTER_KEY` **stable across restarts**, so that saved provider keys can still be decrypted.

For an existing SQLite deployment, back up and migrate the data before you switch the live service. Follow the [storage migration and deployment guide](docs/cloudflare-render-deployment.md#optional-postgresql-storage-neon).

</details>

<details>
<summary><b>☸️ Kubernetes (Helm)</b></summary>
<br/>

The [Helm chart](helm/dabba) uses port `8080`, probes `/health` and `/ready`, and mounts a 10 GiB persistent volume by default. Use an image repository and tag that you have published.

```bash
helm upgrade --install dabba ./helm/dabba \
  --set image.repository=YOUR_IMAGE_REPOSITORY \
  --set image.tag=YOUR_IMAGE_TAG
```

Configure private registry credentials through `image.pullSecrets`, and external access through `ingress`, in [the chart values](helm/dabba/values.yaml).

</details>

<br/>
<div align="center"><img src="./docs/images/divider.svg" width="100%" alt=""/></div>
<br/>

## 🧰 Tools, Code, and Voice

| | Feature | Details |
| :---: | --- | --- |
| 🔌 | **MCP connectors** | The workspace owner manages them under **Connectors** or **Settings → Tools (MCP)**. Dabba starts MCP servers as local subprocesses. Presets that use `npx` need a runtime with Node.js, such as the Dockerfile's `developer-runtime` target. The connection test checks that the MCP process responds. To check account access, run a read-only tool call. |
| 🐍 | **Code** | Python snippets run in the browser. Hosted Java opens in JavaFiddle with the snippet preloaded. The local Java runner needs a JDK and the owner's local code-execution setting. |
| 🎙️ | **Voice** | Check `/v1/audio/status` for server capabilities. Supported browsers provide speech fallbacks. For hosted transcription, set `DABBA_HOSTED_TRANSCRIPTION=openai` and add an OpenAI key. |

<br/>
<div align="center"><img src="./docs/images/divider.svg" width="100%" alt=""/></div>
<br/>

## 🛠️ Tech Stack

<div align="center">

![Python](https://img.shields.io/badge/Python-141414?style=for-the-badge&logo=python&logoColor=FFFFFF)
![FastAPI](https://img.shields.io/badge/FastAPI-141414?style=for-the-badge&logo=fastapi&logoColor=FFFFFF)
![React](https://img.shields.io/badge/React-141414?style=for-the-badge&logo=react&logoColor=FFFFFF)
![TypeScript](https://img.shields.io/badge/TypeScript-141414?style=for-the-badge&logo=typescript&logoColor=FFFFFF)
![Vite](https://img.shields.io/badge/Vite-141414?style=for-the-badge&logo=vite&logoColor=FFFFFF)
![Tailwind](https://img.shields.io/badge/Tailwind-141414?style=for-the-badge&logo=tailwindcss&logoColor=FFFFFF)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-141414?style=for-the-badge&logo=postgresql&logoColor=FFFFFF)
![SQLite](https://img.shields.io/badge/SQLite-141414?style=for-the-badge&logo=sqlite&logoColor=FFFFFF)
![Docker](https://img.shields.io/badge/Docker-141414?style=for-the-badge&logo=docker&logoColor=FFFFFF)
![Kubernetes](https://img.shields.io/badge/Helm-141414?style=for-the-badge&logo=helm&logoColor=FFFFFF)

</div>

- **Backend:** FastAPI, Uvicorn, Pydantic v2, httpx, MCP SDK, OpenTelemetry
- **Storage:** SQLite (default) or PostgreSQL via `psycopg`, with Litestream backups
- **Documents:** PyMuPDF, ReportLab, python-docx, openpyxl, python-pptx
- **Frontend:** React 18, Vite 6, Tailwind CSS 3, react-markdown, KaTeX, Tesseract.js
- **Terminal:** Textual, Rich, prompt-toolkit
- **Testing:** pytest, Vitest, Playwright
- **CI/CD:** GitHub Actions, CodeQL, Trivy, Gitleaks, SonarQube

<br/>
<div align="center"><img src="./docs/images/divider.svg" width="100%" alt=""/></div>
<br/>

## 👩‍💻 Development

Run the frontend checks from `frontend/`:

```bash
npm run lint
npx tsc --noEmit
npm test
npx playwright install chromium
npm run test:e2e
```

See the [backend CI workflow](.github/workflows/platform-ci.yml) for the slim server test suite and the separate model tests. The model tests need the larger [training dependencies](requirements.txt).

### 🧩 Other clients

| Client | How to run |
| --- | --- |
| ⌨️ **Terminal** | Run [`bin/dabba`](bin/dabba) from the repository root |
| 🧑‍💻 **VS Code** | See the [extension architecture guide](VSCODE_EXTENSION_ARCHITECTURE.md) |
| 🌐 **Chrome** | Add PNG icons `icon16.png`, `icon48.png`, and `icon128.png` (at those sizes) under `chrome-extension/icons/`, then load [`chrome-extension/`](chrome-extension/) as an unpacked extension |
| 🔗 **API clients** | Start with the [API guide](dabba/docs/api.md). The API is OpenAI-compatible (`/v1/models`, `/v1/embeddings`) |

<br/>
<div align="center"><img src="./docs/images/divider.svg" width="100%" alt=""/></div>
<br/>

## 📚 Documentation

| Guide | Description |
| --- | --- |
| 📖 [How to use Dabba](HOW_TO_USE_DABBA.md) | Day-to-day usage, slash commands, and troubleshooting |
| 🏛️ [Architecture](DABBA_ARCHITECTURE.md) | System design in depth |
| ⚙️ [Installation, configuration, and training](dabba/docs/index.md) | Backend docs index |
| 🔗 [API reference](dabba/docs/api.md) | REST and OpenAI-compatible endpoints |
| 🚢 [Deployment](dabba/docs/deployment.md) · [Render & Neon](docs/cloudflare-render-deployment.md) | Production setup |
| 🔁 [CI/CD pipeline](docs/ci-cd-pipeline.md) · [PR automation](docs/pull-request-automation.md) | How changes are checked and shipped |
| 🤝 [Contributing](CONTRIBUTING.md) · 🔒 [Security](SECURITY.md) · 📜 [Code of Conduct](CODE_OF_CONDUCT.md) · 📝 [Changelog](CHANGELOG.md) | Project policies |

<br/>
<div align="center"><img src="./docs/images/divider.svg" width="100%" alt=""/></div>
<br/>

<div align="center">

### Built with 🧡 by **Hasheem**

[![GitHub](https://img.shields.io/badge/GitHub-HasheemYodhin-CF4419?style=for-the-badge&logo=github&logoColor=FFFFFF&labelColor=141414)](https://github.com/HasheemYodhin)
[![Live demo](https://img.shields.io/badge/Live-ai--x8ud.onrender.com-CF4419?style=for-the-badge&logo=render&logoColor=FFFFFF&labelColor=141414)](https://ai-x8ud.onrender.com)
[![Issues](https://img.shields.io/badge/Report-Issues-CF4419?style=for-the-badge&logo=github&logoColor=FFFFFF&labelColor=141414)](https://github.com/HasheemYodhin/ai/issues)

<sub>© 2026 Dabba. All rights reserved.</sub>

</div>

<div align="center">

# 📝 Changelog

**All notable changes to Dabba (API, web app, and platform).**

![Keep a Changelog](https://img.shields.io/badge/Format-Keep_a_Changelog-CF4419?style=for-the-badge&labelColor=141414)

</div>

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). VS Code extension changes are tracked separately in [`vscode-extension/CHANGELOG.md`](vscode-extension/CHANGELOG.md).

<br/>
<div align="center"><img src="./docs/images/divider.svg" width="100%" alt=""/></div>
<br/>

## [Unreleased]

### ✨ Added

- **Platform admin:** unified platform endpoints, a runtime monitor, a database monitor with PostgreSQL host metrics, and an admin dashboard in the web app.
- **Agents:** agent orchestration with a real MCP client, a **Connectors** UI, subagents, and scoped MCP approvals.
- **Documents:** `DocumentStudio` for editing and re-exporting drafts, selectable resume templates, retry and per-format downloads, progress updates, and summaries in chat.
- **Code:** a local Java runner, JavaFiddle hand-off with preloaded code, and an in-browser Python runner.
- **Providers:** VyceAI provider and a shared `ChatCompletionsProvider` base class.
- **Storage:** PostgreSQL support alongside SQLite, with a SQLite migration path.
- **Chat:** message timestamps, saving, recovery, and sharing.
- **Accounts:** profile bio and display name, per-account rolling token budgets, and a usage summary API.
- **Voice:** hosted transcription through the OpenAI API.
- **Personalization:** custom accent colours with presets and a live preview.
- **Public site:** landing page, public routes, a 404 page, and a **guest chat** on `/try` with rate limits.
- **Operations:** Litestream backups, lazy conversation loading, and CSP headers.
- **Settings:** test endpoints for API keys and MCP servers, with verification in the UI.

### 🔧 Changed

- Improved workspace reliability and onboarding.
- Better routing and provider error handling for image generation.
- Optimized database connection pooling and async task handling in the chat API.
- Provider keys fall back to environment variables. This replaces `DABBA_ADMIN_EMAILS`, and the first registered account now becomes the workspace owner.
- Improved agent permission modes and endpoint configuration.

### 🐛 Fixed

- Stream cancellation and keepalive timeouts in chat endpoints.
- Mobile layout of the auth pages.
- `ffmpeg` discovery for Whisper transcription.
- The model menu now stays on screen, and the settings modal stays in sync with the header.
- Expired sessions are now restored gracefully.

<br/>
<div align="center"><img src="./docs/images/divider.svg" width="100%" alt=""/></div>
<br/>

## [0.1.0] — 2026-08-05

### ✨ Added

- Automated validation of PR titles and descriptions, PR metadata normalization, and labelling.
- CI publishing of Docker images, and manual workflow runs.

### 🔧 Changed

- Hardened the Docker images: multi-stage dev tools, trimmed runtime dependencies, and a read-only root filesystem in the Helm chart.
- Updated vulnerability scanning: `cryptography` 50+, Trivy action v0.36.0, and a pinned `ruff`.
- Applied consistent formatting and imports across the codebase.

### 🐛 Fixed

- Reliability of the TUI, VS Code chat, and Cowork.
- PR validation permissions, and graceful handling when CodeQL is disabled.

<br/>
<div align="center"><img src="./docs/images/divider.svg" width="100%" alt=""/></div>
<br/>

## [0.0.1] — 2026-07-10

### ✨ Added

- The first release of the Dabba AI platform: FastAPI backend, web app, terminal TUI, VS Code extension, Chrome extension, provider gateway, RAG pipeline, and Dabba's own model stack.

[Unreleased]: https://github.com/HasheemYodhin/ai/compare/main...HEAD

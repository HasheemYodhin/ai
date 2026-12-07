<div align="center">

# 🤝 Contributing to Dabba

**Thanks for helping make Dabba better.** This guide covers setup, branch and PR rules, and the checks CI runs.

![PRs](https://img.shields.io/badge/PRs-welcome-CF4419?style=for-the-badge&labelColor=141414)
![Commits](https://img.shields.io/badge/Commits-Conventional-CF4419?style=for-the-badge&labelColor=141414)

**[Setup](#-local-setup)** · **[Branches](#-branches-and-commits)** · **[Checks](#-run-the-checks)** · **[Pull Requests](#-pull-requests)** · **[Style](#-code-style)**

</div>

<br/>
<div align="center"><img src="./docs/images/divider.svg" width="100%" alt=""/></div>
<br/>

## 🧭 Before You Start

- **Bugs and ideas:** open an [issue](https://github.com/HasheemYodhin/ai/issues) first, so the change can be discussed before you write code.
- **Security problems:** don't open a public issue. Follow the [Security Policy](SECURITY.md) instead.
- **Behaviour:** everyone taking part agrees to follow the [Code of Conduct](CODE_OF_CONDUCT.md).

<br/>
<div align="center"><img src="./docs/images/divider.svg" width="100%" alt=""/></div>
<br/>

## 🛠️ Local Setup

> **Requirements:** Python **3.11.5+**, Node.js **22+**, and Git

```bash
git clone https://github.com/HasheemYodhin/ai.git dabba
cd dabba

# Backend
python3 -m venv .venv
source .venv/bin/activate            # Windows: .venv\Scripts\activate
python -m pip install -r requirements-server.txt pytest pytest-asyncio
DABBA_MODEL_PATH=rule_based DABBA_DATA_DIR="$PWD/.dabba-data" \
  python -m dabba.api.server --host 127.0.0.1 --port 8080

# Frontend (second terminal)
cd frontend
npm ci
npm run dev
```

Open <http://localhost:5173/signup>. The first account you create becomes the workspace owner. For more setup options, see the [README](README.md#-quick-start).

> [!TIP]
> Model and training work needs the larger dependency set in [`requirements.txt`](requirements.txt). Most API and UI changes only need `requirements-server.txt`.

<br/>
<div align="center"><img src="./docs/images/divider.svg" width="100%" alt=""/></div>
<br/>

## 🌿 Branches and Commits

Create a branch from `main`, and start its name with a type prefix. The PR automation reads the prefix to build a Conventional Commit title.

| Branch prefix | Commit / PR type |
| --- | --- |
| `feat/` · `feature/` | `feat` |
| `fix/` · `bugfix/` · `hotfix/` | `fix` |
| `docs/` | `docs` |
| `refactor/` · `perf/` · `test/` | same as the prefix |
| `chore/` · `ci/` · `build/` · `revert/` | same as the prefix |

**Commit and PR title format:** [Conventional Commits](https://www.conventionalcommits.org/)

```text
type(optional-scope): short description

feat(chat): add message timestamps
fix(api): handle stream cancellation on disconnect
docs: refresh README screenshots
```

Allowed types are `feat`, `fix`, `docs`, `refactor`, `test`, `chore`, `ci`, `build`, `perf`, and `revert`.

<br/>
<div align="center"><img src="./docs/images/divider.svg" width="100%" alt=""/></div>
<br/>

## ✅ Run the Checks

Run the checks that [platform CI](.github/workflows/platform-ci.yml) runs before you push.

<details open>
<summary><b>🐍 Backend</b></summary>
<br/>

```bash
pip install ruff==0.15.22
ruff format --check dabba
ruff check --select E4,E7,E9,F dabba
python -m pytest dabba/tests/ -q
```

</details>

<details open>
<summary><b>⚛️ Frontend</b> (from <code>frontend/</code>)</summary>
<br/>

```bash
npm run lint
npx tsc --noEmit
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

</details>

<details>
<summary><b>🧑‍💻 VS Code extension</b> (from <code>vscode-extension/</code>)</summary>
<br/>

```bash
npm ci
npx vitest run
```

Record user-facing changes in [`vscode-extension/CHANGELOG.md`](vscode-extension/CHANGELOG.md).

</details>

CI also runs CodeQL, Trivy, Gitleaks, `pip-audit`, and `npm audit`. Fix any new finding these tools report before you ask for a review.

<br/>
<div align="center"><img src="./docs/images/divider.svg" width="100%" alt=""/></div>
<br/>

## 📬 Pull Requests

1. Push your branch and open a PR against `main`.
2. Fill in **every section** of the [PR template](.github/PULL_REQUEST_TEMPLATE.md). Validation fails if any of these is missing:

   | Section | What to write |
   | --- | --- |
   | **Details** | What changed and why |
   | **Test Plan** | How you tested it |
   | **Type** | Tick **exactly one** box |
   | **User Impact** | How the change affects users, or `N/A` |
   | **Release Notes** | A line for the changelog, or `N/A` |

3. Keep each PR to **one concern**. A smaller PR is reviewed sooner.
4. Add or update tests for any change in behaviour, and update the docs when you change setup, configuration, or the API.
5. Add an entry under `[Unreleased]` in [`CHANGELOG.md`](CHANGELOG.md) for user-facing changes.

For details on what the PR workflows do, see [Pull request automation](docs/pull-request-automation.md).

<br/>
<div align="center"><img src="./docs/images/divider.svg" width="100%" alt=""/></div>
<br/>

## 🎨 Code Style

- **Python:** formatted with `ruff format`. Add type hints on public functions, and keep the API in [`dabba/api/`](dabba/api/) and provider code in [`dabba/providers/`](dabba/providers/).
- **TypeScript and React:** ESLint must pass, and `tsc --noEmit` must report no errors. Use the Tailwind theme tokens instead of hard-coded colours.
- **Secrets:** never commit keys, tokens, or database URLs. Use [`.env.example`](.env.example) to document new variables, with placeholder values only.
- **Docs:** when behaviour changes, update the matching guide in [`dabba/docs/`](dabba/docs/) or [`docs/`](docs/).

<br/>
<div align="center"><img src="./docs/images/divider.svg" width="100%" alt=""/></div>
<br/>

<div align="center">

### 🧡 Thank you for contributing!

<sub>Questions? Open a <a href="https://github.com/HasheemYodhin/ai/discussions">discussion</a> or an <a href="https://github.com/HasheemYodhin/ai/issues">issue</a>.</sub>

</div>

<div align="center">

# 🔒 Security Policy

**How to report a vulnerability in Dabba, and how we handle reports.**

![Disclosure](https://img.shields.io/badge/Disclosure-Private-CF4419?style=for-the-badge&labelColor=141414)
![Scanning](https://img.shields.io/badge/Scanning-CodeQL_·_Trivy_·_Gitleaks-CF4419?style=for-the-badge&labelColor=141414)

</div>

<br/>
<div align="center"><img src="./docs/images/divider.svg" width="100%" alt=""/></div>
<br/>

## 📦 Supported Versions

Security fixes go to the latest code on `main` and to the most recent release of each client.

| Component | Supported |
| --- | :---: |
| API and web app: latest `main` | ✅ |
| VS Code extension: latest published version | ✅ |
| Chrome extension: latest version | ✅ |
| Older releases and forks | ❌ |

<br/>
<div align="center"><img src="./docs/images/divider.svg" width="100%" alt=""/></div>
<br/>

## 🚨 Reporting a Vulnerability

> [!IMPORTANT]
> **Don't open a public issue, discussion, or PR for a security problem.**

Report it privately through **[GitHub Security Advisories](https://github.com/HasheemYodhin/ai/security/advisories/new)**.

Include as much of the following as you can:

- The **affected component**, such as the API endpoint, a frontend route, an extension, or the Helm chart
- The **version or commit** you tested
- **Steps to reproduce**, or a proof of concept
- The **impact**: what an attacker could read, change, or run
- Any **suggested fix**

### ⏱️ What to expect

| Step | Target time |
| --- | --- |
| We acknowledge your report | Within **3 business days** |
| We complete an initial assessment | Within **7 days** |
| We release a fix for a critical or high issue | As soon as possible, normally within **30 days** |
| We publish an advisory | After the fix ships, crediting you unless you'd rather not be named |

<br/>
<div align="center"><img src="./docs/images/divider.svg" width="100%" alt=""/></div>
<br/>

## 🎯 Scope

**In scope**

- Authentication and session handling, and account and workspace-owner permissions
- Exposure of provider API keys, or weaknesses in how `DABBA_MASTER_KEY` encrypts them
- Agent tool execution (shell, file, Docker, SSH), MCP approval bypasses, and sandbox escapes
- Code execution runners, guest-mode (`/try`) limits, and rate-limit bypasses
- Injection flaws: SQL, command, path traversal, XSS, and CSP bypasses
- Container and Helm defaults in this repository

**Out of scope**

- Vulnerabilities in third-party model providers or MCP servers themselves
- Problems that need an already-compromised host, or a workspace owner acting against their own deployment
- Missing hardening without a demonstrated impact, or reports from automated scanners with no proof of concept
- Denial of service through high-volume traffic

<br/>
<div align="center"><img src="./docs/images/divider.svg" width="100%" alt=""/></div>
<br/>

## 🛡️ Hardening Your Deployment

- Keep **`DABBA_MASTER_KEY`** secret and stable, and store it in your host's secret manager.
- Store provider keys and `DATABASE_URL` as **secrets**, never in the image or in Git.
- Set **`DABBA_CORS_ORIGINS`** to your own domains only.
- Behind a proxy, set **`DABBA_TRUSTED_PROXY_HOPS`** correctly so that rate limits apply to real client IPs.
- Leave **guest chat** off (`DABBA_GUEST_CHAT`) unless you need it, and keep its daily limits low.
- Turn on local **code execution** and **shell tools** only for accounts you trust.
- Keep **`/data`** on encrypted, backed-up storage (see [`deploy/litestream.yml`](deploy/litestream.yml)).

<br/>
<div align="center"><img src="./docs/images/divider.svg" width="100%" alt=""/></div>
<br/>

<div align="center">

### 🧡 Thank you for helping keep Dabba and its users safe.

</div>

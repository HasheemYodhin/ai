# Dabba Platform Services

The platform layer gives the web app, CLI, VS Code extension, and future
workers one durable backend contract. It is additive to the OpenAI-compatible
chat API.

## Services

- `ProviderGateway`: persistent health, bounded retries, circuit breakers,
  configured fallback chains, and normalized errors.
- `TaskOrchestrator`: durable task states, progress, event replay, cancellation,
  resume, idempotency, and worker handlers.
- `ApprovalService`: shared risk classification and auditable decisions.
- `IdentityService`: PBKDF2 password hashes and revocable bearer sessions.
- `WorkspaceService`: path containment, nested instructions, checkpoints,
  unified diffs, and rollback.
- `ArtifactService`: immutable binary artifacts with checksums and versions.
- `ConnectorRuntime`: authenticated tool discovery, scopes, OAuth PKCE state,
  token expiry, and encrypted token storage.
- `MemoryService`: explicit conversation, project, workspace, and preference
  scopes.
- `EvaluationService`: persisted regression suites, scores, and metrics.
- `TelemetryService`: request IDs, structured audit events, OpenTelemetry
  traces and HTTP metrics.
- `DocumentWorkspace`: immutable originals and same-format Word, Excel,
  PowerPoint, and PDF revisions.
- `CodeIndexService`: symbols and dependencies for Python, JavaScript,
  TypeScript, Java, Go, and Rust.
- `CoworkService`: user-scoped work queues with status, priority, assignment,
  due dates, tags, conversation links, autonomous model/agent execution,
  cancellation, persisted outputs, and an activity audit trail.
- `ScheduledSkillService`: interval, daily, and weekly skill automation with
  background execution, durable task tracking, enable/disable controls, and
  run history.

Discover the current contract:

```text
GET /v1/platform/capabilities
```

The complete interactive schema is available at `/docs`.

## Profiles and administration

Open **Profile** from the account menu to edit your display name, bio, job title,
location, and initials avatar color. Upload, replace, or remove a profile photo
from the same panel. Photos are stored with the account, cropped to 256 × 256
pixels, and available only through the signed-in user's profile endpoint. The
server accepts still JPEG, PNG, and WebP files up to 5 MB.

Administrators can open **Admin site** from the workspace sidebar or navigate to
`/admin`. Signed-out users see the administrator sign-in form, also available at
`/admin/login`. It uses existing Dabba credentials, issues a 12-hour session,
and requires an active administrator account. The first account created on an
empty installation has the administrator role.

- **Overview** shows installation-wide account, active session, and background task counts.
- **Accounts** supports search, role changes, suspension, and reactivation for
  other accounts. Changing access revokes the affected account's existing sessions.
- **Sessions** shows sign-in, last-seen, and expiry times. An administrator can
  revoke a specific session for another account.
- **Task monitor** filters installation-wide tasks by status and shows their
  owner, timestamps, and progress. Task input, output, and error bodies stay private.
- **Operations** combines database checks with backend uptime, version, local
  model load state, API response counts, 5xx errors, and average time to
  response headers. Traffic is aggregated into the most recent 15 one-minute
  buckets for the backend process that serves the request. The history resets
  on restart and excludes monitoring polls. It also shows CPU, resident memory,
  and thread count for the backend process, plus disk usage on Dabba's data
  volume. A CPU reading of 100% corresponds to one logical core. The dashboard
  refreshes every 30 seconds while open.
- **Database** checks the configured database every 30 seconds while the view
  is open. SQLite shows the platform and conversation stores, file sizes,
  journal mode, and platform volume space. PostgreSQL shows connection health,
  database size, and client connection count when the database exposes them.
  For PostgreSQL disk space, set `DABBA_POSTGRES_DISK_PATH` to an absolute
  mount path visible to Dabba for the PostgreSQL data volume. For a managed
  database without a mounted volume, set `DABBA_POSTGRES_STORAGE_LIMIT_BYTES`
  on the Dabba service to the storage budget in bytes. Dabba subtracts the
  reported database size from that budget. The estimate covers this database
  and excludes other uses of the provider's disk, such as WAL and other databases.
  For PostgreSQL host CPU and memory, set `DABBA_POSTGRES_PROMETHEUS_URL` to a
  trusted Prometheus base URL and `DABBA_POSTGRES_PROMETHEUS_INSTANCE` to the
  exact `instance` label of the PostgreSQL host's Node Exporter. Optional
  `DABBA_POSTGRES_PROMETHEUS_MOUNTPOINT` selects the database filesystem.
  `DABBA_POSTGRES_PROMETHEUS_TOKEN` is optional and requires HTTPS.
  Disk readings prefer a configured local volume, then the Prometheus
  filesystem, then the storage budget. PostgreSQL also shows transaction,
  buffer-cache, temporary-write, and deadlock statistics when available.
  SQLite runs inside the backend, so its CPU and memory are included in the
  backend process readings.
  The view uses read-only probes. If a probe request fails, any previous reading
  is marked as stale. Administrators need a working session to open the view.
  The existing `/ready` endpoint provides a basic platform storage check
  for monitors outside the admin console.
- **Audit log** records sign-ins through the administrator form, session
  revocations, and changes to account access.
- **Providers** lists model-provider observations, outcomes, and response times.
- **Scheduled jobs** lists installation-wide scheduled skills and Cowork jobs
  with their owners, cadence, next run, and most recent outcome.
- **Platform health** reports API responsiveness, database status, the
  scheduler's latest cycle, and active background work.

For a local demo, build the frontend and run `python -m dabba.api.admin_demo`
from the repository root. Open `http://127.0.0.1:8089/admin` and sign in with
`admin@gmail.com` and `admin`. The demo serves read-only admin data on loopback
and uses a temporary SQLite database deleted when the server exits.

## Cowork and scheduled skills

Cowork is exposed at `/v1/platform/cowork/items`. Scheduled Skills are exposed
at `/v1/platform/scheduled-skills`; the API process checks due schedules every
30 seconds and executes them through the configured model provider.

Cowork runs support `safe` mode (model-only) and explicit `agent` mode. Agent
mode can use built-in tools and connected MCP apps and can be grounded in an
optional workspace path. Run records link back to durable tasks and retain the
final response, tool count, changed files, errors, and timestamps.

The Cowork folder picker lists server-side directories under the current user
home and server working directory by default. Production deployments can limit
the picker and agent workspaces to explicit roots with the platform-specific
path separator (`:` on Linux/macOS, `;` on Windows):

```bash
export DABBA_WORKSPACE_ROOTS=/srv/projects:/data/shared
```

## Task States

```text
queued -> planning -> running -> completed
                         |       -> failed
                         |       -> cancelled
                         -> waiting_for_approval -> running
                         -> retrying -> running
```

Authenticated chat requests automatically create a task when the client sends
`X-Dabba-Session`. Streaming output is persisted in bounded event batches.

## Repository Instructions

Dabba loads `DABBA.md` and `AGENTS.md` from the workspace root down to the
active file. Deeper files take precedence. Keep instructions concise and put
specialized rules next to the code they govern.

## Provider Fallbacks

Configure cross-model fallback chains as JSON:

```bash
export DABBA_MODEL_FALLBACKS='{
  "deepseek-ai/deepseek-v4-flash": [
    "meta/llama-3.1-8b-instruct",
    "qwen/qwen2.5-coder-32b-instruct"
  ]
}'
```

Provider adapters may also perform safe model-specific continuation. The
gateway never retries a partially emitted generic stream because that could
duplicate text.

## Secrets

Provider keys and connector OAuth tokens are stored in `platform.db` as Fernet
ciphertext. The master key is read from `DABBA_MASTER_KEY` or generated at
`$DABBA_DATA_DIR/master.key` with mode `0600`.

Back up the database and master key together. Losing the key makes encrypted
credentials unrecoverable. Do not commit either file.

Existing plaintext keys in `cli_config.yaml` are migrated into the vault the
next time the production config is loaded and the YAML file is rewritten
without key values.

## OpenTelemetry

Set an OTLP HTTP collector endpoint:

```bash
export OTEL_EXPORTER_OTLP_ENDPOINT=http://otel-collector:4318/v1/traces
```

Dabba emits:

- `http.request` spans with method, route, and request ID.
- `dabba.http.requests` counters.
- `dabba.http.duration` histograms.
- Correlated request IDs in response headers and structured server logs.
- Local audit events when no exporter is configured.

## Deployment

Build and run the complete web/API image:

```bash
docker build -t dabba .
docker run --rm -p 8080:8080 \
  -v dabba-data:/data \
  -e DABBA_MODEL_PATH=rule_based \
  dabba
```

Or from the repository root:

```bash
docker compose -f dabba/docker-compose.yml up --build
```

Endpoints:

- UI: `http://localhost:8080`
- API schema: `http://localhost:8080/docs`
- Liveness: `http://localhost:8080/health`
- Readiness: `http://localhost:8080/ready`

## Verification

```bash
python3 -m pytest dabba/tests/test_platform_services.py -q
cd frontend
npm test
npm run build
npm run test:e2e
```

Browser automation is optional at runtime. Install Playwright and Chromium if
the `/v1/platform/browser/inspect` capability is required.

## Security Boundaries

- Web agent writes, shell commands, document generation, and MCP calls require
  approval in `ask` mode.
- Critical actions require approval even when a client requests automatic mode.
- Workspace paths are resolved and checked against the registered root.
- Connector status is `connected` only after authenticated tools are
  discovered.
- Worktree creation requires an approved `worktree_create` action.
- OAuth token exchange URLs and client credentials remain connector-specific;
  the platform supplies PKCE state, scope persistence, expiry, and encrypted
  token storage.

## MCP connector catalog audit

Dabba opens stdio sessions. HTTP and SSE recipes use an external stdio bridge and need authorization on the bridge host. Vendor-name entries without a command are setup templates. Their transport beyond the Dabba-facing stdio session, credentials, and tools depend on the adapter you supply.

The catalog configuration test checks every entry for a unique identity, a coherent launch recipe or custom-server setup, and credential-free defaults. The real stdio fixtures cover launch, initialization, discovery, auth rejection, reconnect and approval. A fixture result covers shared Dabba behavior, while the result column records whether the specific provider was tested.

**Test connection** checks the initialized MCP session. **Test GitHub read** checks one repository file and leaves account authentication unverified. **Verify account access** on LinkedIn checks the configured credential against the identity endpoint.

An exclusive request such as “Use only GitHub MCP tool `search_repositories` for `repo:github/gitignore`” scopes the chat turn to that tool. **Allow once** grants the exact arguments shown in the approval, even under Deny for a reviewed read. The decision expires with the turn and the global setting stays in effect.

Render runtime and authenticated provider checks remain blocked by deployment access and authorized test credentials. This includes the read-only call through NVIDIA Nemotron 3.5 Super VL 120B. The local workspace contained no saved custom configurations. Disposable stdio fixtures cover the custom-server path.

[Archived reference server recipes](https://github.com/modelcontextprotocol/servers-archived) · [Linear MCP](https://linear.app/docs/mcp) · [Figma desktop MCP](https://developers.figma.com/docs/figma-mcp-server/local-server-installation/) · [Atlassian endpoint migration](https://support.atlassian.com/rovo/kb/troubleshooting-invalid-token-or-invalid-context-errors-when-connecting-to-the-atlassian-remote-mcp-server/) · [Supabase MCP](https://supabase.com/docs/guides/ai-tools/mcp)

| Connector | Recipe and transport | Authentication and required setup | Expected tools | Read-only verification | Provider result |
| --- | --- | --- | --- | --- | --- |
| GitHub | Packaged / stdio | Fine-grained GitHub PAT with Contents read on one test repository | get_file_contents; repository and issue tools | Test GitHub read with a fixture file | Real package started and answered MCP ping locally. Authenticated repository read blocked |
| Notion | External setup / stdio | Integration bearer token; Read content; share test pages | Search and page operations | Search a shared fixture page | Blocked without Notion integration access |
| Google Drive | External setup / stdio | Drive OAuth with drive.readonly; server-side GDRIVE_CREDENTIALS_PATH | search; Drive file resources | Search for a fixture file | Blocked without an authorized credentials file |
| Slack | External setup / stdio | Bot token, team ID, optional test channel IDs and channels:read | slack_list_channels; message and channel operations | List allowed test channels | Blocked without a workspace bot |
| Linear | External setup · endpoint updated / stdio bridge to HTTP | Streamable HTTP bridge; OAuth read scope or Read-only key | Issue and project tools from the remote server | Read a fixture issue | Blocked without authorized bridge and workspace |
| Figma | External setup · endpoint updated / stdio bridge to HTTP | Desktop MCP and signed-in Figma app on the Dabba host | Design context tools | Read a selected fixture frame | Blocked on Render by desktop loopback |
| Files | External setup / stdio | Node package and an allowed directory on the Dabba host; no account | list_allowed_directories; read and write file tools | List allowed directories in a temporary sandbox | Real package read a disposable local file. Render filesystem access unverified |
| Sentry | External setup / stdio bridge to HTTP | OAuth via stdio bridge; test project or organization access | Issue and project tools | Read a fixture issue | Blocked without authorized bridge and organization |
| Cloudflare | Custom server required / stdio | Cloudflare account and adapter-specific authorization | Adapter-defined | Discover tools, then run one documented read against a test target | Catalog fixture only · blocked without an adapter |
| PostgreSQL | External setup / stdio | PostgreSQL connection string and a read-only database role | query; table schema resources | Run SELECT 1 on a disposable database | Blocked without a test database |
| SQLite | Packaged / stdio | SQLite database path, no account | list_tables, read_query, write_query | Read one row from a temporary database | Real package discovered six tools and returned a fixture row locally |
| Jira | External setup · retired SSE replaced / stdio bridge to HTTP | Atlassian Streamable HTTP bridge; test Jira project OAuth | Jira issue and project tools | Read a fixture issue | Blocked without authorized bridge and Jira access |
| Confluence | External setup · retired SSE replaced / stdio bridge to HTTP | Atlassian Streamable HTTP bridge; test space OAuth | Confluence search and page tools | Read a fixture page | Blocked without authorized bridge and space access |
| Atlassian | External setup · retired SSE replaced / stdio bridge to HTTP | Atlassian Streamable HTTP bridge; consent for a test site | Jira or Confluence tools selected by permissions | List accessible resources or read one fixture | Blocked without authorized bridge and site access |
| Discord | Custom server required / stdio | Bot or OAuth credentials for a test guild | Adapter-defined | Discover tools, then run one documented read against a test target | Catalog fixture only · blocked without an adapter |
| Gmail | Custom server required / stdio | Google OAuth with read-only mail access | Adapter-defined | Discover tools, then run one documented read against a test target | Catalog fixture only · blocked without an adapter |
| Google Calendar | Custom server required / stdio | Google OAuth with read-only calendar access | Adapter-defined | Discover tools, then run one documented read against a test target | Catalog fixture only · blocked without an adapter |
| Dropbox | Custom server required / stdio | Read-scoped OAuth for a test folder | Adapter-defined | Discover tools, then run one documented read against a test target | Catalog fixture only · blocked without an adapter |
| Airtable | Custom server required / stdio | Restricted token for one test base | Adapter-defined | Discover tools, then run one documented read against a test target | Catalog fixture only · blocked without an adapter |
| Zapier | Custom server required / stdio | Adapter from the test Zapier workspace | Adapter-defined | Discover tools, then run one documented read against a test target | Catalog fixture only · blocked without an adapter |
| GitLab | Custom server required / stdio | Read-scoped token for a test project | Adapter-defined | Discover tools, then run one documented read against a test target | Catalog fixture only · blocked without an adapter |
| Bitbucket | Custom server required / stdio | Read-scoped credentials for a test repo | Adapter-defined | Discover tools, then run one documented read against a test target | Catalog fixture only · blocked without an adapter |
| Docker | Custom server required / stdio | Server command and access to a disposable Docker instance | Adapter-defined | Discover tools, then run one documented read against a test target | Catalog fixture only · blocked without an adapter |
| Kubernetes | Custom server required / stdio | Read-only kubeconfig for a test namespace | Adapter-defined | Discover tools, then run one documented read against a test target | Catalog fixture only · blocked without an adapter |
| Vercel | Custom server required / stdio | Test project and adapter-specific authorization | Adapter-defined | Discover tools, then run one documented read against a test target | Catalog fixture only · blocked without an adapter |
| Netlify | Custom server required / stdio | Test site and restricted adapter credentials | Adapter-defined | Discover tools, then run one documented read against a test target | Catalog fixture only · blocked without an adapter |
| Supabase | External setup · scoped read-only preset / stdio bridge to HTTP | OAuth bridge; test project reference and read_only=true | list_tables; read-only database tools | List tables in the test project | Blocked without authorized bridge and project |
| MongoDB | Custom server required / stdio | Read-only test database user | Adapter-defined | Discover tools, then run one documented read against a test target | Catalog fixture only · blocked without an adapter |
| Redis | Custom server required / stdio | Read-only ACL for a disposable database | Adapter-defined | Discover tools, then run one documented read against a test target | Catalog fixture only · blocked without an adapter |
| Stripe | Custom server required / stdio | Restricted read key in test mode | Adapter-defined | Discover tools, then run one documented read against a test target | Catalog fixture only · blocked without an adapter |
| Shopify | Custom server required / stdio | Read-scoped token for a test store | Adapter-defined | Discover tools, then run one documented read against a test target | Catalog fixture only · blocked without an adapter |
| LinkedIn | Packaged · startup fixed / stdio | Optional OAuth token; OpenID profile access for account check | check_linkedin_connection, search_linkedin, get_linkedin_profile, post_linkedin_update | Verify account access; public mode can only check the session | Real bundled server passed the public-mode check locally. Account verification blocked |
| Microsoft 365 | Custom server required / stdio | Microsoft identity consent for the chosen test workload | Adapter-defined | Discover tools, then run one documented read against a test target | Catalog fixture only · blocked without an adapter |
| Microsoft Teams | Custom server required / stdio | Microsoft identity consent for a test team | Adapter-defined | Discover tools, then run one documented read against a test target | Catalog fixture only · blocked without an adapter |
| Microsoft Outlook | Custom server required / stdio | Read-scoped Microsoft identity consent for a test mailbox | Adapter-defined | Discover tools, then run one documented read against a test target | Catalog fixture only · blocked without an adapter |
| Microsoft OneDrive | Custom server required / stdio | Read-scoped Microsoft identity consent for test files | Adapter-defined | Discover tools, then run one documented read against a test target | Catalog fixture only · blocked without an adapter |
| Microsoft SharePoint | Custom server required / stdio | Read-scoped Microsoft identity consent for a test site | Adapter-defined | Discover tools, then run one documented read against a test target | Catalog fixture only · blocked without an adapter |
| Microsoft Power BI | Custom server required / stdio | Read access to a test workspace | Adapter-defined | Discover tools, then run one documented read against a test target | Catalog fixture only · blocked without an adapter |
| Microsoft Dynamics 365 | Custom server required / stdio | Read access to a test tenant or environment | Adapter-defined | Discover tools, then run one documented read against a test target | Catalog fixture only · blocked without an adapter |
| Azure DevOps | Custom server required / stdio | Read-scoped access to one test project | Adapter-defined | Discover tools, then run one documented read against a test target | Catalog fixture only · blocked without an adapter |
| Google Docs | Custom server required / stdio | Read-only OAuth and a fixture document | Adapter-defined | Discover tools, then run one documented read against a test target | Catalog fixture only · blocked without an adapter |
| Google Sheets | Custom server required / stdio | Read-only OAuth and a fixture sheet | Adapter-defined | Discover tools, then run one documented read against a test target | Catalog fixture only · blocked without an adapter |
| Google Slides | Custom server required / stdio | Read-only OAuth and a fixture presentation | Adapter-defined | Discover tools, then run one documented read against a test target | Catalog fixture only · blocked without an adapter |
| Google Meet | Custom server required / stdio | Read-scoped Google Workspace authorization for a test meeting | Adapter-defined | Discover tools, then run one documented read against a test target | Catalog fixture only · blocked without an adapter |
| Google Maps | Custom server required / stdio | Restricted API key for the specific Maps API | Adapter-defined | Discover tools, then run one documented read against a test target | Catalog fixture only · blocked without an adapter |
| Google Analytics | Custom server required / stdio | Read-only authorization for a test property | Adapter-defined | Discover tools, then run one documented read against a test target | Catalog fixture only · blocked without an adapter |
| YouTube | Custom server required / stdio | Read-only Google authorization for test data | Adapter-defined | Discover tools, then run one documented read against a test target | Catalog fixture only · blocked without an adapter |
| Amazon Web Services | Custom server required / stdio | Least-privilege role in a test account | Adapter-defined | Discover tools, then run one documented read against a test target | Catalog fixture only · blocked without an adapter |
| Amazon S3 | Custom server required / stdio | Read-restricted IAM access to a test bucket | Adapter-defined | Discover tools, then run one documented read against a test target | Catalog fixture only · blocked without an adapter |
| AWS Lambda | Custom server required / stdio | Read-only metadata access to a test function | Adapter-defined | Discover tools, then run one documented read against a test target | Catalog fixture only · blocked without an adapter |
| Amazon CloudWatch | Custom server required / stdio | Read-only access to a test log group | Adapter-defined | Discover tools, then run one documented read against a test target | Catalog fixture only · blocked without an adapter |
| Amazon Bedrock | Custom server required / stdio | Access to one permitted test model | Adapter-defined | Discover tools, then run one documented read against a test target | Catalog fixture only · blocked without an adapter |
| Microsoft Azure | Custom server required / stdio | Read access to a test resource group | Adapter-defined | Discover tools, then run one documented read against a test target | Catalog fixture only · blocked without an adapter |
| Azure OpenAI | Custom server required / stdio | Credentials restricted to a test deployment | Adapter-defined | Discover tools, then run one documented read against a test target | Catalog fixture only · blocked without an adapter |
| Azure Blob Storage | Custom server required / stdio | Read-scoped access to a test container | Adapter-defined | Discover tools, then run one documented read against a test target | Catalog fixture only · blocked without an adapter |
| Google Cloud | Custom server required / stdio | Read-restricted service account in a test project | Adapter-defined | Discover tools, then run one documented read against a test target | Catalog fixture only · blocked without an adapter |
| Google BigQuery | Custom server required / stdio | Read-only access to a test dataset | Adapter-defined | Discover tools, then run one documented read against a test target | Catalog fixture only · blocked without an adapter |
| Google Cloud Storage | Custom server required / stdio | Read-restricted access to one test bucket | Adapter-defined | Discover tools, then run one documented read against a test target | Catalog fixture only · blocked without an adapter |
| Google Vertex AI | Custom server required / stdio | Restricted identity for a test project and model | Adapter-defined | Discover tools, then run one documented read against a test target | Catalog fixture only · blocked without an adapter |
| Custom MCP | Custom server required / stdio | A stdio executable, its arguments and adapter-defined credentials, if required | Adapter-defined | Discover tools, then run one documented read against a test target | Catalog fixture only · blocked without an adapter |

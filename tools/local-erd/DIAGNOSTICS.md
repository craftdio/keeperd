# Error diagnostics

[Setup](SETUP.md) · [Usage](README.md) · [Development](../../CONTRIBUTING.md)

KeepERD automatically reports new unexpected errors to the maintainer's [Sentry project](https://eunjin-woo.sentry.io/projects/keeperd/) using its packaged public ingestion DSN. There is no consent checkbox or reporting toggle. Legacy consent settings are ignored; upgrading a configured installation activates this behavior. Earlier local records are never uploaded automatically.

Available in KeepERD0.1.8. The packaged DSN is a public event-ingestion address, not a management token. No Sentry management token or AI API key is distributed. Discord integration is managed separately.

## Inspection controls

Open **진단 정보** in the Sync toolbar to inspect the destination and recent sanitized records, export them, clear local history, or send a synthetic test. The installed CLI provides the same inspection actions:

```sh
keeperd diagnostics status
keeperd diagnostics export > keeperd-diagnostics.json
keeperd diagnostics clear
keeperd diagnostics test
```

There are no `enable` or `disable` commands. `test` requires a configured destination and succeeds only when ingestion accepts the envelope. A repeated test can be deduplicated. `clear` deletes local events, not events already received by Sentry or the shared sending budget. Storage failures are displayed rather than reported as success.

## What is recorded

Every event is constructed from approved fields; raw errors and responses are not serialized and then scrubbed. Unknown fields are discarded and unknown codes/classes are normalized.

| Included        | Detail                                                                                                  |
| --------------- | ------------------------------------------------------------------------------------------------------- |
| Version/runtime | KeepERD and Node versions, OS and CPU architecture                                                      |
| Failure         | Fixed component, operation, stage, error code and exception class                                       |
| Database        | Supported engine identifier, when known                                                                 |
| Timing          | Event time and bounded elapsed time rounded to 100 ms                                                   |
| Context         | At most 20 structured phase breadcrumbs                                                                 |
| Server status   | Numeric HTTP response status and allowlisted OS/runtime error code, when known                          |
| Error detail    | Exact catalogued messages, normalized known JavaScript errors, otherwise a fixed omitted-message marker |
| App stack       | At most 10 frames per exception, with public app-relative filename, line and column only                |
| Causes          | At most three exceptions, including a bounded, cycle-safe cause chain                                   |
| Geography       | Sentry-derived country code, city, region and subdivision; no coordinates or postal code                |
| Delivery        | Random event ID and local/sent/failed/cancelled delivery receipt                                        |

`privacyVersion: 2` identifies this boundary. App frames must resolve inside the installed app root and match an explicit public module list, for example `tools/local-erd/server.mjs`. Function names, absolute paths, code snippets, locals, Node internals, external packages, checked-out repositories and user filenames are discarded. Child-process receipts are revalidated before being used by a parent.

SQL, schemas, table/column names, diagrams, workspace contents, repository URLs, branches, user paths, credentials, environment values, request/response bodies, headers, cookies, stdout/stderr, screenshots and persistent user/installation IDs are not collected. Browser reports currently contain fixed error codes/classes only, without raw stacks or source maps. Continuous console logs, analytics, tracing and session replay are outside this feature.

### Why arbitrary raw messages are unsafe

The local API's fixed HTTP 500 response is distinct from the exception that caused it. `JSON.parse` can quote its input inside `SyntaxError.message`; Node subprocess errors can include the full command, including a database URL with username/password. GitHub CLI errors can include command arguments, private repository paths and upstream response text. The tests reproduce these cases using fake credentials.

Safe fixed messages such as `Maximum call stack size exceeded` are retained verbatim. Dynamic JSON parser errors become `Invalid JSON input`; null/undefined property errors omit the dynamic property name. Unrecognized messages become `Error details omitted: unrecognized message`, while retaining the exception class and public failure location. Additional reviewed fixed messages can be added to the catalog without permitting arbitrary response bodies.

A server failure can therefore include HTTP 500, `SyntaxError`, `Invalid JSON input`, `tools/local-erd/server.mjs:LINE:COLUMN`, release and phase context. HTTP status alone is not the diagnostic boundary or grouping key.

GitHub authentication rejection is recorded as `GITHUB_AUTH_REJECTED` only when an explicit HTTP 401 or invalid-authentication-token signal exists. A normal `gh auth login` setup prompt stays local as `GITHUB_AUTH_REQUIRED`. Forbidden/not-found failures have separate fixed codes. KeepERD uses GitHub CLI authentication and has no password-login flow: a 401 cannot establish that a password was incorrect, and no entered identifier, password, token or raw upstream response is included.

## Sending, storage and failure behavior

```text
CLI / Sync / local API / browser failure
  -> construct approved event, safe exceptions and phase context
  -> retain at most 100 local events in diagnostics.sqlite
  -> require a configured destination and unexpected error
  -> reserve shared deduplication and hourly budget
  -> send an HTTPS Sentry Envelope and record delivery
  -> configured Sentry alert rule sends team email
```

Diagnostics use a separate SQLite database with restricted file permissions; the workspace schema is unchanged. A local record can exist without a target or after a failed send. Database transactions share send budgets across CLI/server processes. There is no automatic retry, offline upload queue or earlier-history replay.

Each attempt has a 1.5-second network deadline. A failure group gets at most one attempt per five minutes, with at most 20 attempts per hour across a state directory. Failed sends count too. Sentry 429/error-category cooldowns are respected up to one day. Fingerprints include component, code, stage, engine, class and the nearest retained app source location, when available. Different unexpected failure sites can form separate groups. Browser grouping remains broader because it has no source frames; browser reports also have a ten-per-minute limit and ignore extension/other-origin errors.

Selection prompts, stale selections, unsupported-platform/license gates, missing-login prompts, busy locks and ordinary SIGINT/SIGTERM cancellation remain local. Sync cleans up temporary databases before awaiting its main error report. Diagnostics failures never replace the original Sync result or CLI exit code. Closing the reporter cancels active requests on a best-effort basis; bytes already received cannot be recalled.

Child event receipts prevent duplicate reporting by the server. A bounded command-receipt table lets the installed CLI distinguish handled failures from fatal termination and forward sanitized fatal context without intercepting stderr. Random per-command tokens stay local. An operating-system kill cannot guarantee final delivery.

The local API retains Host/Origin/fetch-site checks, the mutation header, a 2 KiB POST limit and strict action/field validation. No browser-supplied exception object or free-text context is accepted.

## Sentry IP handling and verification

The maintainer configured `eunjin-woo/keeperd` with client-IP scrubbing, default sensitive-data scrubbing, and JavaScript/source-map fetching disabled. **IP scrubbing alone does not remove location:** [Sentry's documentation](https://docs.sentry.io/security-legal-pii/scrubbing/server-side-scrubbing/) states that location is extracted even when IP storage is disabled. An earlier test confirmed that its event still contained city/region/country information.

The current [advanced scrubbing](https://docs.sentry.io/security-legal-pii/scrubbing/advanced-datascrubbing/) rules retain only the Sentry-derived `user.geo.country_code`, `user.geo.city`, `user.geo.region` and `user.geo.subdivision` fields while removing other user and geographic values. The `anything`/`remove` rule uses `$user.* && !$user.geo`, `$user.data.**`, and `$user.geo.* && !$user.geo.country_code && !$user.geo.city && !$user.geo.region && !$user.geo.subdivision`. Boolean exclusions preserve only those four geography fields without making IP or identity fields safe-listed. Empty/null user containers can remain in the API representation. Settings affect new events, not earlier test events. Do not infer anonymous transport: Sentry receives the network connection IP. These event settings and event read-backs do not establish whether Sentry's infrastructure/access/abuse logs retain it, or certify a legal basis for collection or overseas processing.

Development validation used isolated synthetic events and checked retained field presence and safe app frames. Event identifiers and installation-specific receipts are kept outside the public release. These checks do not promise that every geographical field is available. Repeat configuration and event read-back checks when changing reporting projects.

## Maintainer configuration and release

`tools/local-erd/diagnostics-config.json` contains only a public HTTPS `sentryDsn` (or `null`). It is a client ingestion key, not a Sentry account-management token. The packager rejects credential-bearing DSNs and extra webhook/token fields. Authentication tokens, local diagnostic databases and Discord credentials never belong in the release.

An optional environment override takes priority for development or operator configuration:

```sh
export KEEPERD_SENTRY_DSN='https://PUBLIC_KEY@YOUR_INGEST_HOST/PROJECT_ID'
node bin/keeperd.mjs diagnostics test
node bin/keeperd.mjs start
```

An empty override disables the destination; it is also how CI prevents external reporting. A destination change is effective automatically and does not replay history or require a consent-setting migration. Changing projects requires replicating the server-side user/IP/geo scrubbing, quotas, retention and notification settings. This is a maintainer/operator override, not an in-app user toggle.

CI requires no Sentry secret/account. Tests use fake transport or a local collector; the extracted runtime smoke explicitly removes the external destination and checks bootstrap/MIME, API guards, inspection actions and safe shutdown without node_modules. The new exception module is a required runtime file.

For Discord, create a server/channel and install the [official Sentry integration](https://docs.sentry.io/integrations/notification-incidents/discord/). Configure new-issue/regression alerts, channel access and action intervals in Sentry, then verify both Sentry's test notification and a real diagnostic. Integration credentials stay in Sentry. Discord setup is separate from the application release; integration credentials remain in Sentry.

## Development validation

```sh
KEEPERD_SENTRY_DSN='' npm run local:test:cli
NODE_OPTIONS="--localstorage-file=/tmp/keeperd-test-storage" npx vitest run tools/local-erd/diagnostics-browser.test.js tools/local-erd/sync-ui.test.js
npm run local:build
npm run keeperd:bundle -- --output-directory=/tmp/keeperd-diagnostic-release
# Extract the generated archive, then:
node tools/ci/diagnostics-smoke.mjs /absolute/path/to/extracted/keeperd-vVERSION
```

Regression tests cover default automatic sends, missing targets, ignored legacy consent, no history replay, local HTTP ingestion, fake-secret exclusion from JSON/subprocess/nested errors, public frames and grouping, forged receipts, fatal/cyclic causes, real server 500 details, GitHub rejection classification, quotas/cooldowns, transport cancellation, bounded history, API guards, inspection UI/CLI and dependency-free packaging. Opt-in database/container integrations require their separate environments and are not implied by passing the default suite.

Protocol references: [Sentry Envelopes](https://develop.sentry.dev/sdk/foundations/envelopes/) and [Event Payloads](https://develop.sentry.dev/sdk/foundations/envelopes/event-payloads/).

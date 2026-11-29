# KeepERD — Usage Guide

[Overview](../../README.md) · [Install](SETUP.md) · [Sync](#sync-a-repository) · [Share](#share-layouts) · [Backups](SQLITE.md)

KeepERD reads schema files from Git and builds an ERD locally. Changing branches updates the schema while keeping the repository's layout, colors, Areas, and notes.

## Sync a repository

Start with `keeperd start`, then open the address printed in your terminal.

| Source                  | Steps                                                                                                             |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------- |
| GitHub                  | Sign in with `gh auth login` and `gh auth setup-git`, select an account, repository, and branch, then **Sync**.   |
| Local clone or worktree | Choose the local source, register its absolute path, select a branch, then **Sync**. No GitHub login is required. |

The GitHub account is the server's GitHub CLI account, which may differ from your browser login. Use `gh auth switch` to change it, then refresh the account list.

Local input requires a GitHub origin URL. Unpushed commits are supported. Enable working changes to include supported staged, unstaged, and untracked schema files from the current checkout. Selecting another branch does not change your checkout; working changes apply only to the current branch. Remote, local-commit, and working-copy ERDs are stored separately.

Use the repository/branch title in the editor to switch inputs. Refresh actions reload repository or branch lists; **Sync** updates the schema. Changes are not polled automatically. A failed Sync leaves the existing ERD in place.

## Supported schema inputs

**Workspace storage is SQLite. Schema replay uses an isolated temporary database container.** You do not install a database server or connect KeepERD to your production database.

KeepERD scans the selected Git revision (or supported working changes) for schema inputs at any repository depth. You do not need to move schema files into a KeepERD-specific directory.

| Input                      | Detection                                                                                                                                                                                                                                                             |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Atlas configuration        | Reads static `src`, `schema.src`, or `migration.dir` references in `atlas.hcl`, including SQL file lists and directories. Relative paths are resolved from the configuration's directory. A declared schema takes precedence over migrations in the same environment. |
| SQL files                  | Uses SQL contents and directory/file names to find declarations and sequential migrations, including nested `schema/`, `schemas/`, `migration/`, and `migrations/` directories.                                                                                       |
| Standard SQL paths         | Preserves the `db/schema/*.sql` preference over sibling `db/migration/*.sql`.                                                                                                                                                                                         |
| Flyway / Alembic / Airflow | Existing configured runners below remain supported.                                                                                                                                                                                                                   |

A single clear input is used automatically. Environments referring to the same normalized Atlas paths are combined. When services or environments have different inputs, Sync shows their paths and detection evidence and asks you to choose. The choice is saved with the successful ERD, reused on later Syncs, and applied to the comparison-base commit. If the choice disappears, the browser requests fresh detection. A missing comparison input makes the comparison unavailable rather than comparing a different service.

Automatic SQL discovery excludes test fixtures, examples, docs, seeds, rollback directories, dependency/build output, and `.down.sql` files. Numbered migrations use natural numeric order. SQL with combined Up/Down directives requires a dedicated runner; KeepERD does not execute both directions. Explicit Atlas SQL references can include files outside the conventional schema directories.

Atlas configuration is read as static data. KeepERD does not run repository programs, evaluate variables/data sources, connect to a configured database URL, or fetch remote schema inputs. Dynamic references, Atlas HCL schema definitions, unsupported database engines, and mixed declarations/change SQL receive specific guidance. A known unusable candidate is shown as unavailable; if all inputs are unusable, Sync explains the configuration problem. Symlinks and paths outside the repository are rejected. No temporary database is started until inputs have been resolved, and failed or ambiguous Syncs keep the existing ERD.

For CLI use, an ambiguous result returns `SCHEMA_SELECTION_REQUIRED` with candidate IDs. Retry with the chosen ID as `--schema-source=ID`; `--schema-source=auto` requests fresh detection. Only current detected candidates can be selected.

SQL schema and sequential SQL migration Sync supports PostgreSQL, MySQL, MariaDB, SQLite, SQL Server, CockroachDB, Oracle, and ClickHouse. KeepERD reads the engine from a static Atlas `dev`/`url` declaration, or you can use the **database engine selector** beside the branch selector. Without either, PostgreSQL remains the default. A selection that conflicts with a configured engine is rejected before starting a database. Connection URLs are used only to identify the engine; KeepERD never connects to those endpoints.

| Engine      | Temporary runtime         | Notes                                                                                                                                                                                                                                                                                                           |
| ----------- | ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PostgreSQL  | PostgreSQL 17             | Existing Flyway, Alembic and Airflow profiles also use this engine.                                                                                                                                                                                                                                             |
| MySQL       | MySQL 8.4                 | SQL declarations and sequential SQL migrations.                                                                                                                                                                                                                                                                 |
| MariaDB     | MariaDB 11.4              | SQL declarations and sequential SQL migrations.                                                                                                                                                                                                                                                                 |
| SQLite      | Node.js 26.12.1 / SQLite  | Schema files run inside a container, separate from workspace storage.                                                                                                                                                                                                                                           |
| SQL Server  | SQL Server 2022 Developer | Requires x86-64 Docker and operator acceptance of the [Microsoft terms](https://learn.microsoft.com/en-us/sql/linux/quickstart-install-connect-docker). After reviewing them, start the server with `KEEPERD_ACCEPT_SQLSERVER_EULA=Y`. Actual SQL Server execution must be verified on x86-64; ARM is rejected. |
| CockroachDB | CockroachDB 25.2.5        | Uses its own server and ChartDB metadata query.                                                                                                                                                                                                                                                                 |
| Oracle      | Oracle Free 23.26.3       | Uses the [gvenzl/oracle-free image](https://github.com/gvenzl/oci-oracle-free), with a temporary schema per replay.                                                                                                                                                                                             |
| ClickHouse  | ClickHouse 25.8           | Extracts declared tables, views and sorting/primary keys; does not infer foreign-key relationships or uniqueness from sorting keys.                                                                                                                                                                             |

Only one branch container runs at a time. No host directories or ports are exposed to schema containers. Most engines use Docker's `none` network; Oracle requires a private interface, so it receives a dedicated internal bridge with no external routing or other containers, removed after Sync. Oracle is limited to 3 GiB total memory with a 1 GiB shared-memory ceiling, SQL Server/CockroachDB to 2 GiB, ClickHouse to 1 GiB, and the remaining engines to 512 MiB. The first Sync downloads the selected runtime image; Oracle's first database startup can take several minutes.

If Docker has exhausted its default address pools, choose an unused private IPv4 `/24`–`/30` range with `KEEPERD_ORACLE_SUBNET` when starting the server. Docker still rejects overlaps with existing networks; KeepERD does not modify or remove those networks. Oracle defaults exceeding the dictionary's 4,000-byte extraction limit are rejected to preserve the existing ERD rather than silently truncate schema data.

For the CLI, use `keeperd sync --local=LOCAL_ID --branch=main --database=mysql` (or `--repository=GITHUB_URL` for a remote repository). Valid engine names are `postgresql`, `mysql`, `mariadb`, `sqlite`, `sql_server`, `cockroachdb`, `oracle`, and `clickhouse`. Explicit selections are saved with the snapshot and reused by the UI.

For a first local import without an Atlas engine declaration, use `keeperd init --local=/absolute/clone/path --branch=main --database=mysql`. An explicit `--database` also reruns the selected branch during reinitialization. Without a choice or Atlas declaration, PostgreSQL remains the default.

Indexes whose catalog entries reference expressions or hidden columns are omitted as a whole because ERD indexes reference visible fields. The remaining columns are not treated as individually unique. Oracle identity columns retain the identity flag without exposing the temporary user's generated sequence default; comparison between branches therefore remains stable.

If an initial runtime image download exceeds Sync's command timeout, download the image first (for example, `docker pull gvenzl/oracle-free:23.26.3-slim`) and retry Sync. The pinned images are listed in [database-replay.mjs](database-replay.mjs).

Configured Flyway, Alembic and Airflow runners remain PostgreSQL-only; selecting another engine for those profiles is rejected. Arbitrary migration runners, production database imports, dumps, and ORM model inference are outside this Sync workflow. See the [schema replay profiles](schema-replay.mjs) for the supported repository configurations.

The release CLI reuses ChartDB's metadata queries, materialized in `metadata-queries.mjs` so installed releases need no npm dependencies. After changing a source query, run `node tools/local-erd/generate-metadata-queries.mjs`; the parity test checks for stale generated queries. Run real runtime tests with `KEEPERD_DATABASE_TEST=postgresql,mysql,mariadb,sqlite,cockroachdb,oracle,clickhouse node --test tools/local-erd/database-replay.test.mjs`, and the Git-to-snapshot integration test with `KEEPERD_GIT_DATABASE_TEST=1 node --test tools/local-erd/git-database-sync.test.mjs`. SQL Server can be included in the runtime test list on x86-64 after setting the acceptance variable above.

<details>
<summary>Configured runners</summary>

| Repository                             | Runner and input                                                                                               |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `NangmanAzit/myhouse-agent-backend`    | Flyway 11.7.2; `src/main/resources/db/migration`, schema `myhouse_agent`.                                      |
| `NangmanAzit/nangmanazit-data-batch`   | Flyway 11.7.2; `src/main/resources/db/migration`, schema `public`.                                             |
| `NangmanAzit/myhouse-backend`          | Python 3.14, Alembic 1.18.4, SQLAlchemy 2.0.51; `alembic/versions`, schema `myhouse`.                          |
| `NangmanAzit/nangmanazit-data-airflow` | Airflow 3.3.1 / Python 3.12 / FAB; versions must match `Dockerfile`, `docker-compose.yml`, and `.env.example`. |

Runners reproduce supported inputs in an isolated temporary database, extract its schema, and remove the temporary resources. They do not receive production credentials or start application servers, workers, or DAGs. Adding a repository profile requires implementation and replay tests.

</details>

## Compare branches

KeepERD compares the selected branch with the nearest available common ancestor against `develop` or `main`. Added and changed tables or fields are highlighted; removed items are counted in the comparison notice. If no comparison base can be resolved, a comparison is unavailable.

Table layout is shared by repository and matched by schema and table name. Tables absent from a branch keep their saved layout for when they reappear. Renames are treated as removal and addition. New tables receive new positions.

## Share layouts

Open the editor's workspace-sharing action to export or import JSON. The receiving ERD must belong to the **same repository**. Different branches and commits are supported; matching uses schema and table names, and missing tables are skipped. Sharing changes layout, not database structure.

| Export                | Includes                                                                                              |
| --------------------- | ----------------------------------------------------------------------------------------------------- |
| Full workspace layout | Table positions, sizes, colors, Areas, and notes.                                                     |
| Selected tables       | Only the selected tables' placement and display settings; no columns, relationships, Areas, or notes. |

For selected tables, use the list, schema checkboxes, search, or canvas. Clicking a table adds it; clicking it again removes it. The selected-table chips remain visible across searches, and clicking a chip locates its table. Export as `*.keeperd-tables.json`.

Import a JSON file, review the matching and skipped counts, then apply. Unselected layouts and existing Area memberships are preserved during partial import. Its pre-change layout backup must succeed before applying. Use the import panel's undo action to restore the affected tables only. Full-layout import attempts a backup but can continue with a warning if backup storage fails.

Full exports use `*.keeperd-layout.json`. Both formats are manual files; KeepERD does not upload them automatically. Full exports can contain note text. Files over 5 MB or with invalid content are rejected.

## Edit and manage ERDs

- Use **Filter Tables** to search by schema or Area and toggle visibility. Non-`public` schemas may initially be hidden. On macOS, `⌘F` toggles the panel.
- Use **Tables**, **DBML**, **Refs**, and **Visuals** to inspect structure and organize Areas and notes.
- Open the saved-ERD manager at `/saved` to search or delete saved work. Deletion affects all browsers using the same data directory. Export important work first; re-syncing does not restore deleted layouts or notes.

Editor changes stay local; they do not change repository files or a live database. A later Sync can replace manual schema edits. Browsers share persisted workspace data, without live merging of simultaneous edits. If a save conflict occurs, export unsaved work as diagram JSON before refreshing.

For migration, backup limits, and recovery, see [Storage & Backups](SQLITE.md). For Sync errors and authentication, see [Troubleshooting](SETUP.md#troubleshooting).

KeepERD is an independent, unofficial fork of [ChartDB](https://github.com/chartdb/chartdb). See [LICENSE](../../LICENSE) and [NOTICE](../../NOTICE).

# Business ownership and spatial topics

Color represents the business responsibility of the facts recorded by a table. Position represents a topic or workflow that a reader explores together. These are independent: a personal education record can keep its user-domain color beside a school topic. Taxonomy is a separate display role and stays gray. Table prefixes and FK edges alone do not determine ownership.

## Design references

The following public ERDs informed the layout design. These observations are design interpretations, not rules prescribed by their authors.

| Reference                                                                               | Observation and resulting direction                                                                                                                                     |
| --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [MySQL Sakila](https://dev.mysql.com/doc/sakila/en/sakila-structure.html)               | Film, inventory, rental and payment connect distinct topics. Distinguish a topic's entry points from its supporting catalog rather than treating every FK as ownership. |
| [MySQL Employees](https://dev.mysql.com/doc/employee/en/sakila-structure.html)          | Department membership connects departments and employees, while salaries and titles support employees. A representative table need not occupy the geometric center.     |
| [YugabyteDB Northwind](https://docs.yugabyte.com/stable/develop/sample-data/northwind/) | Orders and order details connect customers and products. Place related topics nearby and spread their details behind the connection points.                             |

[ELK spacing documentation](https://eclipse.dev/elk/documentation/tooldevelopers/graphdatastructure/spacingdocumentation.html) distinguishes node, component and label spacing. Label visibility and collision handling belong to the renderer, not the model prompt. Layout candidates are evaluated using real FK routes, overlap, crossings and aspect ratio; crossings are not guaranteed to disappear.

## Classification and persistence

The system prompt and strict output schema live in [domain-layout-prompt.mjs](../tools/local-erd/domain-layout-prompt.mjs).

- `domains` and `assignment.domainId` describe business ownership and select colors.
- `placementGroups` and `assignment.placementGroupId` independently describe spatial topics.
- `layoutRole` describes representative, detail, history, reference or bridge roles. A `root` is not an instruction to occupy the center.
- `anchorTableId` identifies a nearby explanatory table in the same spatial group. It may have another owner/color. It does not create an FK or ownership relationship. Cyclic, self-referencing and cross-group anchors are rejected.
- Applied `businessDomain.placementGroup` metadata survives saving, reloading and branch Sync with ownership and color.

Every requested table must appear exactly once. Unknown, missing or duplicate assignments, unused groups and invalid references reject the whole candidate. Older metadata without a spatial group falls back to its domain ID. Incremental output schemas constrain table/anchor aliases to the requested targets; existing context-only tables cannot be returned as anchors, but their spatial groups may be reused with a null anchor.

## Geometry and labels

The engine builds a spatial-group graph from real FKs, then orients actual connection points toward neighboring groups. A representative table's ordinary details preferentially sit behind its external entry point; tables with their own external connections keep their own neighbor direction. Multiple opposing entries and obstacles can prevent a single direction, but never justify dropping a table. Compact candidates supplement stress-based candidates to avoid excessive whitespace around long groups. Preserved Area members, Areas and notes remain fixed.

Preview fit uses actual table, Area and note bounds. Below 18% zoom or 56 screen pixels of table width, names are hidden. At larger sizes, full names wrap inside their table at 10–12 screen pixels when they fit; otherwise they wait for further zoom. Duplicate names include their schema. Labels are clipped and hidden on collision with another table, label, note, group title or viewport boundary. Hover titles retain the full name. At 65% zoom, fields appear and names remain in the header. These thresholds are renderer behavior, not AI instructions.

## Refinement while the dialog is open

The first request includes coordinates, sizes, colors, ownership and groups as `currentLayout.source=diagram`. Follow-ups use `source=preview` and the actual preceding preview, including manual corrections, its full classification and successful prior user requests. The latest request wins when preferences conflict. There is no fixed eight-adjustment limit. A stale original diagram requires an explicit restart; a local layout failure can retry calculation without another model call.

Unchanged spatial roles/groups/anchors preserve preview coordinates and existing colors; changing spatial meaning can recompute positions. Invalid responses, calculation failures and budget errors retain the last valid preview and request. The stored ERD changes only on Apply. Conversation is cleared when the dialog closes or the diagram changes. CLI invocations remain isolated; KeepERD passes explicit conversation state rather than resuming vendor-native sessions. User requirements are passed unchanged without a separate Luna/Decisions relevance gate, treated as untrusted data within the output/tool contract, and not saved as future automatic-layout guidance.

Execution details show actual public CLI messages, model, stage and elapsed time. They never invent progress or expose thinking blocks. Providers that only return final JSON show actual stages and a waiting state. Reading older messages disables forced autoscroll. Large raw prompt/output events retain only the latest four runs; user utterances and public progress remain until close. No permanent execution-log file is created; vendor history policies are independent.

## Default automatic arrangement

A ready compatible CLI enables automatic arrangement without a prior classification Apply or settings save. Fresh SQL/DBML/empty diagrams carry generated-layout provenance and can receive a full map. Imported JSON/templates are treated as manually arranged: infer missing ownership/groups while keeping old positions/colors, moving only genuinely new tables. Classified maps reuse existing groups; a new capability may create a group. Areas, notes, fields and actual FKs remain unchanged.

Sync and local additions record pending tables. Pending markers follow renames and DBML replacements, survive Undo/Redo restoration, and are not consumed by width measurement, sorting or unchanged copies. Actual manual position/color/Area edits and successful assignments consume them. Unnamed drafts wait until named or defined; established maps can place other new tables meanwhile. A durable initialized marker prevents unwanted full reclassification after Undo and reload. Retries retain their original movement scope only while the map is unchanged; manual edits discard stale scopes, and early connection failures do not broaden targets to old tables.

Automatic fallback chooses CLIs only. An API key alone does not trigger automatic paid API calls; an explicit saved repository selection can choose an API. Missing saved models fail visibly instead of switching providers. The automatic checkbox saves immediately, disabling it stops local requests, and opening the layout dialog pauses background automation. Cancelling a manual preview does not immediately apply it through automation. Applied positions/colors/domain metadata inform later automation; original user requests are not retained or resent.

Edits, branch changes and cancellation invalidate in-flight results, including after local layout calculation. Explicit save recovery replays failed workspace batches in order using the last acknowledged revision, without another inference or Undo entry. Concurrent updates and lost acknowledgements stay conflicts. Classification is not silently retried; CLI-internal retries follow vendor policy.

## Complete input and budgets

Long internal IDs use `t0`/`f0` aliases; repeated keys, field names and types use compact rows and lossless dictionaries. Responses are restored to original IDs before complete coverage and anchor validation. No table, field, FK or conversation is silently dropped. Identical prior preview assignments reference `current_layout.tables`; otherwise the prior classification remains an explicit array.

A conservative estimate uses half the UTF-8 byte count, with at most 72,000 input tokens, a 128,000 combined budget including 8,000 headroom, and a reserved output budget of 12,000–96,000 depending on target count. Schema, preview, conversation and the actual output schema count together. Optional comments may be removed, with a visible budget event. If the complete input still exceeds the budget, `AI_LAYOUT_CONTEXT_TOO_LARGE` is returned before connection preflight or inference. The last valid preview/request remains available. Shorten the request, apply the preview and start a new conversation, or use a smaller diagram. The 1,000-table and 2 MiB HTTP ceilings remain transport limits, not a promise that every schema fits every model. Attaching a file does not bypass token limits.

Deterministic tests establish format, persistence, geometry and table/FK coverage. They do not establish universal business-classification quality; real model outputs require separate evaluation. A successful account/model test does not prove every industry's boundaries or every provider's smaller context limit.

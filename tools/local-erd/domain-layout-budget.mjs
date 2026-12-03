import { DomainLayoutError } from './ai-errors.mjs';
import {
    domainLayoutPrompt,
    domainLayoutOutputSchema,
} from './domain-layout-prompt.mjs';

// Application ceilings, not a claim about any provider's context window. Byte/2
// deliberately overestimates typical JSON/token ratios. Providers may have a
// smaller limit; their errors still go through the normal actionable error path.
export const estimateDomainTokens = (value) =>
    Math.ceil(Buffer.byteLength(JSON.stringify(value), 'utf8') / 2);
const maxInputTokens = 72000,
    totalBudget = 128000,
    reserve = 8000;
const tooLarge = () =>
    new DomainLayoutError(
        413,
        'AI_LAYOUT_CONTEXT_TOO_LARGE',
        'The complete schema, preview and user requirements exceed the AI input budget after optional comments were removed. Shorten the request or use a smaller diagram. No tables were omitted and no AI call was started.'
    );

export function prepareDomainTask(clean) {
    const aliases = clean.tables.some(
        (t) => t.id.length > 12 || t.fields.some((f) => f.id.length > 12)
    );
    const ids = new Map(
        [...clean.tables]
            .sort((a, b) => a.id.localeCompare(b.id))
            .map((t, i) => [t.id, aliases ? `t${i}` : t.id])
    );
    const originals = new Map([...ids].map(([a, b]) => [b, a]));
    // Constrain IDs at generation time as well as validating them afterward.
    // An incremental anchor cannot point to a context-only existing table.
    const requestedIds = (
        clean.targetTableIds ?? clean.tables.map((t) => t.id)
    ).map((id) => ids.get(id));
    const outputSchema = structuredClone(domainLayoutOutputSchema);
    const properties = outputSchema.properties.assignments.items.properties;
    if (clean.targetTableIds) {
        properties.tableId = { ...properties.tableId, enum: requestedIds };
        properties.anchorTableId = {
            ...properties.anchorTableId,
            enum: [null, ...requestedIds],
        };
    }
    const fieldIds = new Map(
        clean.tables.map((t) => [
            t.id,
            new Map(t.fields.map((f, i) => [f.id, aliases ? `f${i}` : f.id])),
        ])
    );
    // Lossless dictionaries reduce repeated column names/types across tables.
    // IDs remain table-scoped, so all FK endpoints retain their exact meaning.
    const fieldNames = [
        ...new Set(clean.tables.flatMap((t) => t.fields.map((f) => f.name))),
    ];
    const fieldTypes = [
        ...new Set(clean.tables.flatMap((t) => t.fields.map((f) => f.type))),
    ];
    const nameIndex = new Map(fieldNames.map((name, i) => [name, i]));
    const typeIndex = new Map(fieldTypes.map((type, i) => [type, i]));
    const assignment = (a) => ({
        tableId: ids.get(a.tableId),
        domainId: a.domainId,
        ...(a.placementGroupId !== undefined
            ? { placementGroupId: a.placementGroupId }
            : {}),
        role: a.role,
        ...(a.layoutRole !== undefined ? { layoutRole: a.layoutRole } : {}),
        ...(a.anchorTableId !== undefined
            ? {
                  anchorTableId:
                      a.anchorTableId == null ? null : ids.get(a.anchorTableId),
              }
            : {}),
    });
    const schema = (comments) => ({
        ...(aliases
            ? {
                  fieldColumns: [
                      'id',
                      'nameIndex',
                      'typeIndex',
                      'primaryKey',
                      'comments',
                  ],
                  fieldNames,
                  fieldTypes,
                  relationshipColumns: [
                      'sourceTableId',
                      'sourceFieldId',
                      'targetTableId',
                      'targetFieldId',
                  ],
              }
            : {}),
        tables: clean.tables.map((t) => ({
            id: ids.get(t.id),
            name: t.name,
            schema: t.schema,
            ...(comments && t.comments ? { comments: t.comments } : {}),
            fields: t.fields.map((f) =>
                aliases
                    ? [
                          fieldIds.get(t.id).get(f.id),
                          nameIndex.get(f.name),
                          typeIndex.get(f.type),
                          f.primaryKey,
                          ...(comments && f.comments ? [f.comments] : []),
                      ]
                    : {
                          id: fieldIds.get(t.id).get(f.id),
                          name: f.name,
                          type: f.type,
                          primaryKey: f.primaryKey,
                          ...(comments && f.comments
                              ? { comments: f.comments }
                              : {}),
                      }
            ),
        })),
        relationships: clean.relationships.map((r) =>
            aliases
                ? [
                      ids.get(r.sourceTableId),
                      fieldIds.get(r.sourceTableId).get(r.sourceFieldId),
                      ids.get(r.targetTableId),
                      fieldIds.get(r.targetTableId).get(r.targetFieldId),
                  ]
                : {
                      ...r,
                      sourceTableId: ids.get(r.sourceTableId),
                      targetTableId: ids.get(r.targetTableId),
                      sourceFieldId: fieldIds
                          .get(r.sourceTableId)
                          .get(r.sourceFieldId),
                      targetFieldId: fieldIds
                          .get(r.targetTableId)
                          .get(r.targetFieldId),
                  }
        ),
        areas: clean.areas.map((a) => ({
            ...a,
            tableIds: a.tableIds.map((id) => ids.get(id)),
        })),
        ...(clean.mode
            ? {
                  mode: clean.mode,
                  targetTableIds: clean.targetTableIds.map((id) => ids.get(id)),
                  knownDomains: clean.knownDomains,
                  existingAssignments: clean.existingAssignments.map((a) => ({
                      ...a,
                      tableId: ids.get(a.tableId),
                  })),
              }
            : {}),
    });
    const current = clean.currentLayout;
    const currentLayout = current
        ? {
              source: current.source,
              columns: [
                  'tableId',
                  'x',
                  'y',
                  'width',
                  'height',
                  'color',
                  'domainId',
                  'placementGroupId',
                  'role',
                  'layoutRole',
                  'anchorTableId',
              ],
              tables: current.tables.map((t) => [
                  ids.get(t.tableId),
                  t.x,
                  t.y,
                  t.width,
                  t.height,
                  t.color,
                  t.domain?.id ?? null,
                  t.placementGroup?.id ?? null,
                  t.role ?? null,
                  t.layoutRole ?? null,
                  t.anchorTableId == null ? null : ids.get(t.anchorTableId),
              ]),
              domains: [
                  ...new Map(
                      current.tables.flatMap((t) =>
                          t.domain ? [[t.domain.id, t.domain]] : []
                      )
                  ).values(),
              ],
              placementGroups: [
                  ...new Map(
                      current.tables.flatMap((t) =>
                          t.placementGroup
                              ? [[t.placementGroup.id, t.placementGroup]]
                              : []
                      )
                  ).values(),
              ],
          }
        : undefined;
    const prior = clean.refinement?.previousResult;
    const currentById = new Map(current?.tables.map((t) => [t.tableId, t]));
    // A validated annotated preview already holds every prior placement hint.
    // Reference those exact rows only when all shared fields match; otherwise
    // send the independently validated prior state without conflating them.
    const sharedAssignments =
        aliases &&
        current?.source === 'preview' &&
        prior?.assignments.every((a) => {
            const t = currentById.get(a.tableId);
            return (
                t &&
                t.domain?.id === a.domainId &&
                (t.placementGroup?.id ?? null) ===
                    (a.placementGroupId ?? null) &&
                t.role === a.role &&
                (t.layoutRole ?? null) === (a.layoutRole ?? null) &&
                (t.anchorTableId ?? null) === (a.anchorTableId ?? null)
            );
        });
    const refinement = prior
        ? {
              sessionId: clean.refinement.sessionId,
              instructions: clean.refinement.instructions.slice(-1),
              ...(clean.refinement.instructions.length > 1
                  ? {
                        previousInstructions:
                            clean.refinement.instructions.slice(0, -1),
                    }
                  : {}),
              previousResult: {
                  domains: prior.domains,
                  ...(prior.placementGroups
                      ? { placementGroups: prior.placementGroups }
                      : {}),
                  ...(sharedAssignments
                      ? { assignmentsFrom: 'current_layout.tables' }
                      : { assignments: prior.assignments.map(assignment) }),
              },
          }
        : undefined;
    const makeInput = (comments) => ({
        business_guidance: clean.guidance,
        language: clean.language,
        schema_data: schema(comments),
        ...(currentLayout ? { current_layout: currentLayout } : {}),
        ...(refinement ? { refinement_request: refinement } : {}),
    });
    const outputTokens = Math.min(
        96000,
        Math.max(
            12000,
            (clean.targetTableIds?.length ?? clean.tables.length) * 190 + 6000
        )
    );
    const inputLimit = Math.min(
        maxInputTokens,
        totalBudget - outputTokens - reserve
    );
    let input = makeInput(true),
        commentsOmitted = false;
    const estimate = (value) =>
        estimateDomainTokens({
            system: domainLayoutPrompt,
            input: value,
            schema: outputSchema,
        });
    if (estimate(input) > inputLimit) {
        input = makeInput(false);
        commentsOmitted = true;
    }
    if (estimate(input) > inputLimit) {
        const error = tooLarge();
        error.estimatedTokens = estimate(input);
        error.inputLimit = inputLimit;
        throw error;
    }
    return {
        input,
        schema: outputSchema,
        outputTokens,
        commentsOmitted,
        estimatedTokens: estimate(input),
        inputLimit,
        aliases,
        restoreResult: (value) =>
            !aliases || !Array.isArray(value?.assignments)
                ? value
                : {
                      ...value,
                      assignments: value.assignments.map((a) =>
                          !a || typeof a !== 'object'
                              ? a
                              : {
                                    ...a,
                                    tableId:
                                        originals.get(a.tableId) ?? a.tableId,
                                    ...(a.anchorTableId != null
                                        ? {
                                              anchorTableId:
                                                  originals.get(
                                                      a.anchorTableId
                                                  ) ?? a.anchorTableId,
                                          }
                                        : {}),
                                }
                      ),
                  },
    };
}

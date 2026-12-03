import type { DomainPreferences } from './domain-model';
export interface ChartDBConfig {
    defaultDiagramId: string;
    exportActions?: Date[];
    aiDefaults?: Pick<
        DomainPreferences,
        | 'model'
        | 'connection'
        | 'incrementalModel'
        | 'incrementalConnection'
        | 'contextCheck'
    >;
    domainLayouts?: Record<string, Partial<DomainPreferences>>;
}

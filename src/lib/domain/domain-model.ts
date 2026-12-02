import type { AIConnectionId, AISelection } from '../ai-connections';
export const domainModels = ['gpt-6.1-sol', 'gpt-6-luna'] as const;
export type DomainModel = string;
export const defaultDomainModel: DomainModel = 'gpt-6.1-sol';
export const defaultIncrementalModel: DomainModel = 'gpt-6-luna';
export interface DomainPreferences {
    connection?: AIConnectionId;
    incrementalConnection?: AIConnectionId;
    contextCheck?: AISelection;
    model: DomainModel;
    incrementalModel: DomainModel;
    autoArrange: boolean;
    includeComments: boolean;
}
export const isDomainModel = (value: unknown): value is DomainModel =>
    typeof value === 'string' &&
    /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,199}$/.test(value);

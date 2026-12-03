import { createContext, useContext } from 'react';
import type { BusinessRoute } from '@/lib/business-map-routing';
export const emptyBusinessRoutes: ReadonlyMap<string, BusinessRoute> =
    new Map();
export const businessRoutingContext = createContext(emptyBusinessRoutes);
export const useBusinessRoutes = () => useContext(businessRoutingContext);

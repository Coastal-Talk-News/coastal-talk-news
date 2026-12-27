import type { DashboardDto, DashboardUsageDto } from '@coastal-talk-news/types';
import { api } from './client.js';

export interface Bandwidth {
  source: 'app' | 'atlas';
  incoming: number;
  outgoing: number;
}

export const dashboardApi = {
  bandwidth: (signal?: AbortSignal) =>
    api.get<Bandwidth | null>('/api/v1/cms/dashboard/bandwidth', signal),
  get: (signal?: AbortSignal) =>
    api.get<DashboardDto>('/api/v1/cms/dashboard', signal),
  usage: (signal?: AbortSignal) =>
    api.get<DashboardUsageDto>('/api/v1/cms/dashboard/usage', signal),
};

import { firestoreAdapter } from './firestoreAdapter.ts';
import { restApiAdapter } from './restApiAdapter.ts';
import type { ActiveDataProvider, DataServiceContract } from './types.ts';

const configuredProvider = String(import.meta.env.VITE_DATA_PROVIDER || 'firebase').toLowerCase();

export const ACTIVE_DATA_PROVIDER: ActiveDataProvider =
  configuredProvider === 'mongodb' ? 'mongodb' : 'firebase';

export const dataService: DataServiceContract =
  ACTIVE_DATA_PROVIDER === 'mongodb' ? restApiAdapter : firestoreAdapter;

export { firestoreAdapter, restApiAdapter };
export type { ActiveDataProvider, DataServiceContract, ProfileUpdatePayload, UserSettingsPayload } from './types.ts';

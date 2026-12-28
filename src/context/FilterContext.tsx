import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import {
  clampFiltersToViewerAge,
  countActiveFilterGroups,
  EMPTY_DISCOVERY_FILTERS,
  hasActiveDiscoveryFilters,
  type DiscoveryFilters,
} from '../services/discovery/discoveryService.ts';
import { computeProfileCompletion, type ProfileCompletionStatus } from '../utils/profileCompletion.ts';
import { useAuth } from './AuthContext.tsx';

interface FilterContextValue {
  completion: ProfileCompletionStatus;
  isFilterUnlocked: boolean;
  activeFilters: DiscoveryFilters;
  hasActiveFilters: boolean;
  activeGroupCount: number;
  filterPanelOpen: boolean;
  unlockModalOpen: boolean;
  openFilterTrigger: () => void;
  closeFilterPanel: () => void;
  closeUnlockModal: () => void;
  applyFilters: (next: DiscoveryFilters) => void;
  resetFilters: () => void;
}

const FilterContext = createContext<FilterContextValue | undefined>(undefined);

export function FilterProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [activeFilters, setActiveFilters] = useState<DiscoveryFilters>(EMPTY_DISCOVERY_FILTERS);
  const [filterPanelOpen, setFilterPanelOpen] = useState(false);
  const [unlockModalOpen, setUnlockModalOpen] = useState(false);

  const completion = useMemo(() => computeProfileCompletion(user), [user]);
  const isFilterUnlocked = completion.isComplete;

  const openFilterTrigger = useCallback(() => {
    if (!isFilterUnlocked) {
      setFilterPanelOpen(false);
      setUnlockModalOpen(true);
      return;
    }
    setUnlockModalOpen(false);
    setFilterPanelOpen((prev) => !prev);
  }, [isFilterUnlocked]);

  const closeFilterPanel = useCallback(() => setFilterPanelOpen(false), []);
  const closeUnlockModal = useCallback(() => setUnlockModalOpen(false), []);

  const applyFilters = useCallback(
    (next: DiscoveryFilters) => {
      if (!isFilterUnlocked) {
        setFilterPanelOpen(false);
        setUnlockModalOpen(true);
        return;
      }
      setActiveFilters(clampFiltersToViewerAge(next, user?.isMinor));
      setFilterPanelOpen(false);
    },
    [isFilterUnlocked, user?.isMinor]
  );

  const resetFilters = useCallback(() => {
    setActiveFilters(EMPTY_DISCOVERY_FILTERS);
  }, []);

  const value = useMemo<FilterContextValue>(
    () => ({
      completion,
      isFilterUnlocked,
      activeFilters: isFilterUnlocked ? activeFilters : EMPTY_DISCOVERY_FILTERS,
      hasActiveFilters: isFilterUnlocked && hasActiveDiscoveryFilters(activeFilters),
      activeGroupCount: isFilterUnlocked ? countActiveFilterGroups(activeFilters) : 0,
      filterPanelOpen: isFilterUnlocked && filterPanelOpen,
      unlockModalOpen,
      openFilterTrigger,
      closeFilterPanel,
      closeUnlockModal,
      applyFilters,
      resetFilters,
    }),
    [
      completion,
      isFilterUnlocked,
      activeFilters,
      filterPanelOpen,
      unlockModalOpen,
      openFilterTrigger,
      closeFilterPanel,
      closeUnlockModal,
      applyFilters,
      resetFilters,
    ]
  );

  return <FilterContext.Provider value={value}>{children}</FilterContext.Provider>;
}

export function useFilters(): FilterContextValue {
  const ctx = useContext(FilterContext);
  if (!ctx) {
    throw new Error('useFilters must be used inside FilterProvider');
  }
  return ctx;
}

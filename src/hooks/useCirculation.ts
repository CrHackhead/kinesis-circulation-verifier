import { useEffect, useState } from 'react';
import type { Metal } from '../domain/accounts';
import { METAL_CONFIG } from '../domain/accounts';
import { HorizonClient, type HorizonSnapshot } from '../data/horizon';
import { browserHorizonMode } from '../data/runtime';

export type SnapshotMode = 'latest' | 'audit' | 'custom';

export interface CirculationState {
  loading: boolean;
  snapshot: HorizonSnapshot | null;
  error: string | null;
  emptyMessage: string | null;
  indexedThroughLedger: number | null;
  indexedThroughClosedAt: string | null;
}

const INITIAL: CirculationState = {
  loading: true,
  snapshot: null,
  error: null,
  emptyMessage: null,
  indexedThroughLedger: null,
  indexedThroughClosedAt: null,
};

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  return 'The snapshot could not be read from Horizon.';
}

export function useCirculation(
  metal: Metal,
  mode: SnapshotMode,
  customLedger: number | null,
  reloadKey: number,
): CirculationState {
  const [state, setState] = useState<CirculationState>(INITIAL);

  useEffect(() => {
    const controller = new AbortController();
    let current = true;
    setState(INITIAL);
    const client = new HorizonClient({ mode: browserHorizonMode() });

    async function load(): Promise<void> {
      try {
        if (mode === 'latest') {
          const latest = await client.latest(metal, controller.signal);
          if (!current) return;
          setState({
            loading: false,
            snapshot: latest.snapshot,
            error: null,
            emptyMessage: latest.snapshot ? null : 'Horizon returned no circulation snapshots for this metal yet.',
            indexedThroughLedger: latest.indexedThroughLedger,
            indexedThroughClosedAt: latest.indexedThroughClosedAt,
          });
          return;
        }

        const requestedLedger = mode === 'audit' ? METAL_CONFIG[metal].auditLedger : customLedger;
        if (requestedLedger === null) throw new Error('Enter a ledger number first.');
        const lookup = await client.snapshotAtLedger(metal, requestedLedger, controller.signal);
        if (!current) return;
        if (!lookup.available) {
          setState({
            loading: false,
            snapshot: null,
            error: null,
            emptyMessage: lookup.message,
            indexedThroughLedger: null,
            indexedThroughClosedAt: null,
          });
          return;
        }
        setState({
          loading: false,
          snapshot: lookup,
          error: null,
          emptyMessage: null,
          indexedThroughLedger: null,
          indexedThroughClosedAt: null,
        });
      } catch (error) {
        if (!current || controller.signal.aborted) return;
        setState({
          loading: false,
          snapshot: null,
          error: messageOf(error),
          emptyMessage: null,
          indexedThroughLedger: null,
          indexedThroughClosedAt: null,
        });
      }
    }

    void load();
    return () => {
      current = false;
      controller.abort();
    };
  }, [metal, mode, customLedger, reloadKey]);

  return state;
}

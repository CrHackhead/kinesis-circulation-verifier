import { useEffect, useState } from 'react';
import type { Metal } from '../domain/accounts';
import { METALS } from '../domain/accounts';
import {
  isEvidenceManifest,
  isMetalEvidence,
  type EvidenceManifest,
  type MetalEvidence,
} from '../data/evidence';
import { evidenceUrl } from '../data/runtime';

export type EvidenceBundleStatus = 'loading' | 'ready' | 'unavailable' | 'error';

export interface EvidenceBundleState {
  status: EvidenceBundleStatus;
  generatedAt: string | null;
  generator: string | null;
  evidence: Partial<Record<Metal, MetalEvidence>>;
  error: string | null;
}

const INITIAL: EvidenceBundleState = {
  status: 'loading',
  generatedAt: null,
  generator: null,
  evidence: {},
  error: null,
};

async function fetchJson(url: string): Promise<unknown> {
  const response = await fetch(url, { cache: 'no-cache', headers: { Accept: 'application/json' } });
  if (!response.ok) {
    const error = new Error(`HTTP ${response.status} while reading ${url}`) as Error & { status?: number };
    error.status = response.status;
    throw error;
  }
  return response.json();
}

/**
 * The proof bundle is optional: losing it degrades independent-check badges,
 * never the official Horizon lookup.
 */
export function useEvidenceBundle(): EvidenceBundleState {
  const [state, setState] = useState<EvidenceBundleState>(INITIAL);

  useEffect(() => {
    let current = true;
    async function load(): Promise<void> {
      try {
        let manifestRaw: unknown;
        try {
          manifestRaw = await fetchJson('/evidence/manifest.json');
        } catch (error) {
          if ((error as Error & { status?: number }).status === 404) {
            if (current) setState({ ...INITIAL, status: 'unavailable' });
            return;
          }
          throw error;
        }
        if (!isEvidenceManifest(manifestRaw)) throw new Error('The bundled evidence manifest has an unexpected format.');
        const manifest: EvidenceManifest = manifestRaw;

        const loaded = await Promise.all(
          METALS.map(async (metal): Promise<[Metal, MetalEvidence] | null> => {
            const entry = manifest.metals[metal];
            if (!entry) return null;
            const raw = await fetchJson(evidenceUrl(entry.file));
            if (!isMetalEvidence(raw)) throw new Error(`The bundled ${metal} evidence has an unexpected format.`);
            if (raw.metal !== metal) throw new Error(`The bundled evidence file for ${metal} identifies itself as ${raw.metal}.`);
            return [metal, raw];
          }),
        );
        if (!current) return;
        const evidence: Partial<Record<Metal, MetalEvidence>> = {};
        for (const pair of loaded) {
          if (pair) evidence[pair[0]] = pair[1];
        }
        setState({
          status: 'ready',
          generatedAt: manifest.generatedAt,
          generator: manifest.generator,
          evidence,
          error: null,
        });
      } catch (error) {
        if (!current) return;
        setState({
          ...INITIAL,
          status: 'error',
          error: error instanceof Error ? error.message : 'The bundled independent proof could not be loaded.',
        });
      }
    }
    void load();
    return () => {
      current = false;
    };
  }, []);

  return state;
}

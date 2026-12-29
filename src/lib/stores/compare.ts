import { type Writable, writable } from 'svelte/store';

import { persisted } from 'svelte-persisted-store';

import { DEFAULT_COMPARE_DOMAIN, FALLBACK_COMPARE_DOMAIN } from '#lib/constants.js';

import type { DomainMetaDataJson } from '@openmeteo/weather-map-layer';

/**
 * Domain shown right of the divider in compare mode; null is compare mode
 * off. Persisted like the domain itself and mirrored to the `compare` URL
 * param. Null rather than undefined: localStorage stores undefined as the
 * string "undefined", which does not parse back (see variables.ts).
 */
export const compareDomain = persisted<string | null>('compare_domain', null);

/**
 * Turn compare mode on or off. On, it compares `shown`, the domain on the
 * map, with the default one, or with the fallback where that is the same:
 * against itself there is nothing to compare.
 */
export const toggleCompare = (shown: string): void => {
	compareDomain.update((compared) => {
		if (compared) return null;
		return shown === DEFAULT_COMPARE_DOMAIN ? FALLBACK_COMPARE_DOMAIN : DEFAULT_COMPARE_DOMAIN;
	});
};

export const DEFAULT_COMPARE_SPLIT = 0.5;

/**
 * Position of the divider as a fraction of the map width. Mirrored to the
 * `compare_split` URL param once a drag ends.
 */
export const compareSplit = writable(DEFAULT_COMPARE_SPLIT);

/** Keeps the divider's handle on screen. */
export const clampCompareSplit = (split: number): number => Math.min(Math.max(split, 0.05), 0.95);

/** Metadata of the compared domain's latest run; undefined until loaded. */
export const compareMeta: Writable<DomainMetaDataJson | undefined> = writable(undefined);

/**
 * Valid time the compare map shows: the compared run's step nearest to the
 * selected time, which only equals it when both models share the interval.
 */
export const compareTime: Writable<Date | undefined> = writable(undefined);

export const compareLoading = writable(false);

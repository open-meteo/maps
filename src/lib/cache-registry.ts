/**
 * What the caches hold of each data file, by variable: the view it was last
 * read for, by a prefetch or for the map. A view on the map then shows as
 * cached, partly cached or not at all, the "warm" tier between not-loaded and
 * GPU-resident in the time selector.
 *
 * Views are the bounds data is requested for, which the protocol snaps to a
 * coarse grid: a small pan stays within them, and leaving them does need
 * other data. One box per file has to do; the blocks actually in the cache
 * are not known here.
 */
import { GridFactory } from '@openmeteo/weather-map-layer';

import { browser } from '$app/env';

import { BLOCK_CACHE_NAME } from '#lib/constants.js';
import { domainOptions } from '#lib/domains.js';

import type { Bounds } from '@openmeteo/weather-map-layer';

export type Coverage = 'full' | 'partial' | 'none';

const STORAGE_KEY = 'cached-views';
const MAX_ENTRIES = 4096;
/** Data read without bounds is the whole grid. */
const WORLD: Bounds = [-180, -90, 180, 90];

/** `domain/run/valid time` of a data file: the part of its URL the registry goes by. */
const FILE_PATH = /([^/]+\/\d{4}\/\d{2}\/\d{2}\/\d{4}Z\/[^/]+)\.om/;
const keyOf = (url: string, variable: string): string | undefined => {
	const path = url.match(FILE_PATH)?.[1];
	return path ? `${variable}|${path}` : undefined;
};

/** In the block cache, which outlives the page: kept across reloads. */
const cached = new Map<string, Bounds>();
/** Decoded in memory during this page load: what a file's data covers right now. */
const decoded = new Map<string, Bounds>();

const includes = (outer: Bounds, inner: Bounds): boolean =>
	outer[0] <= inner[0] && outer[1] <= inner[1] && outer[2] >= inner[2] && outer[3] >= inner[3];

/** The part of `view` within `extent`, undefined when they do not meet. */
const clip = (view: Bounds, extent: Bounds): Bounds | undefined => {
	// A grid going all the way round reaches every longitude, wherever it starts
	const around = extent[2] - extent[0] >= 359;
	const clipped: Bounds = [
		around ? view[0] : Math.max(view[0], extent[0]),
		Math.max(view[1], extent[1]),
		around ? view[2] : Math.min(view[2], extent[2]),
		Math.min(view[3], extent[3])
	];
	return clipped[0] < clipped[2] && clipped[1] < clipped[3] ? clipped : undefined;
};

/**
 * How much of `view` lies within `known`, the view some data was read for.
 * `extent` is how far the domain reaches: only that part of the view has
 * data to cover, so a regional domain stays covered when the map zooms out
 * around it.
 */
export const coverageOf = (known: Bounds | undefined, view: Bounds, extent?: Bounds): Coverage => {
	if (!known) return 'none';
	const needed = extent ? clip(view, extent) : view;
	if (!needed || includes(known, needed)) return 'full';
	return clip(needed, known) ? 'partial' : 'none';
};

const extents = new Map<string, Bounds>();
/** Lon/lat reach of a domain, undefined while its grid is not at hand. */
const extentOf = (domainValue: string): Bounds | undefined => {
	const known = extents.get(domainValue);
	if (known) return known;
	try {
		const domain = domainOptions.find(({ value }) => value === domainValue);
		if (!domain) return undefined;
		const extent = GridFactory.create(domain.grid, null).getBounds() as Bounds;
		extents.set(domainValue, extent);
		return extent;
	} catch {
		// A grid that loads its geometry first: no extent to go by yet
		return undefined;
	}
};

let saveTimer: ReturnType<typeof setTimeout> | undefined;
const write = (): void => {
	clearTimeout(saveTimer);
	saveTimer = undefined;
	try {
		localStorage.setItem(STORAGE_KEY, JSON.stringify([...cached]));
	} catch {
		// Storage full or blocked: the registry then lasts for the session
	}
};
// Seldom, and when the page is left: the write is synchronous, and an
// animation adds steps for as long as its first pass takes
const save = (): void => {
	if (browser) saveTimer ??= setTimeout(write, 5000);
};
if (browser) {
	addEventListener('pagehide', () => {
		if (saveTimer) write();
	});
}

/**
 * Bring back the registry of the previous page load, as far as the cache
 * still holds the files: it evicts its oldest blocks once it is full.
 */
const restore = async (): Promise<void> => {
	try {
		// Left behind by a registry of time steps without their views
		localStorage.removeItem('cached-steps');
		const stored: [string, Bounds][] = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
		if (stored.length === 0) return;
		const cache = await caches.open(BLOCK_CACHE_NAME);
		const files = new Set<string>();
		for (const { url } of await cache.keys()) {
			const file = decodeURIComponent(url).match(FILE_PATH)?.[1];
			if (file) files.add(file);
		}
		for (const [key, bounds] of stored) {
			// What was read since the page opened is newer than what it stored
			if (files.has(key.slice(key.indexOf('|') + 1)) && !cached.has(key)) cached.set(key, bounds);
		}
	} catch {
		// No storage, no Cache API, or a registry that does not parse: start empty
	}
};
if (browser) void restore();

/**
 * Note a read of `variable` from the data file at `url` for the view
 * `bounds`: its blocks are in the block cache from now on. `inMemory` for a
 * read that decoded the data, which a prefetch does not.
 */
export const rememberRead = (
	url: string,
	variable: string,
	bounds: Bounds | undefined,
	inMemory = false
): void => {
	const key = keyOf(url, variable);
	if (!key) return;
	const view = bounds ?? WORLD;
	if (inMemory) decoded.set(key, view);
	// A view within the one on record adds nothing; any other replaces it
	const known = cached.get(key);
	if (known && includes(known, view)) return;
	if (cached.size >= MAX_ENTRIES) cached.clear();
	cached.set(key, view);
	save();
};

/**
 * How much of `view` the caches hold of `variable` in the data file at `url`:
 * the block cache, or with `inMemory` the data decoded during this page load.
 */
export const cachedCoverage = (
	url: string,
	variable: string,
	view: Bounds,
	inMemory = false
): Coverage => {
	const key = keyOf(url, variable);
	if (!key) return 'none';
	const domainValue = key.slice(key.indexOf('|') + 1, key.indexOf('/'));
	return coverageOf((inMemory ? decoded : cached).get(key), view, extentOf(domainValue));
};

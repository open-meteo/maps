import { type Writable, derived, get, writable } from 'svelte/store';

import { BrowserBlockCache } from '@openmeteo/file-reader';
import { defaultOmProtocolSettings } from '@openmeteo/weather-map-layer';
import { persisted } from 'svelte-persisted-store';

import { browser } from '$app/env';

import { rememberRead } from '#lib/cache-registry.js';
import {
	BLOCK_CACHE_NAME,
	CACHE_BLOCK_SIZE_KB,
	DEFAULT_CACHE_MAX_BYTES_MB,
	DEFAULT_GPU_CACHE_MB,
	HTTP_OVERHEAD_BYTES
} from '#lib/constants.js';
import { domainOptions } from '#lib/domains.js';

import { chartSources } from './chart';
import { compareDomain } from './compare';
import { gpuRenderOptions } from './gpu-render';

import type {
	Data,
	OmProtocolSettings,
	OmUrlState,
	RenderableColorScale,
	WeatherMapLayerFileReader
} from '@openmeteo/weather-map-layer';

export const customColorScales = persisted<Record<string, RenderableColorScale>>(
	'custom-color-scales',
	{}
);

export const cacheMaxBytesMb = persisted('cache-max-bytes-mb', DEFAULT_CACHE_MAX_BYTES_MB);
// VRAM budget for the GPU layers' value-texture cache, and the RAM budget of
// the decoded data behind those textures (see preferences.ts): more keeps
// more timesteps resident, so animation loops replay without re-uploads.
export const gpuCacheMb = persisted('gpu-cache-mb', DEFAULT_GPU_CACHE_MB);

/** Usage of the shared block cache (RAM/persistent), for the settings pane. */
export const getBlockCacheStats = ():
	| Promise<{
			persistentBytes: number;
			memoryBytes: number;
			maxBytes: number;
	  }>
	| undefined => blockCache?.getStats();

const initialCustomColorScales = get(customColorScales);

function blockCacheOptions() {
	return {
		blockSize: CACHE_BLOCK_SIZE_KB * 1024 - HTTP_OVERHEAD_BYTES,
		cacheName: BLOCK_CACHE_NAME,
		memCacheTtlMs: 1000,
		maxBytes: get(cacheMaxBytesMb) * 1024 * 1024
	};
}

function createBlockCache() {
	if (!browser) return undefined;
	return new BrowserBlockCache(blockCacheOptions());
}

const blockCache = createBlockCache();

export const omProtocolSettings: Writable<OmProtocolSettings> = writable({
	...defaultOmProtocolSettings,
	// static
	domainOptions,
	fileReaderConfig: { useSAB: true, cache: blockCache },
	// dynamic (can be changed during runtime)
	colorScales: {
		...defaultOmProtocolSettings.colorScales,
		...initialCustomColorScales
	},

	postReadCallback: (_omFileReader: WeatherMapLayerFileReader, data: Data, state: OmUrlState) => {
		rememberRead(state.omFileUrl, state.dataOptions.variable, state.dataOptions.bounds, true);
		if (
			state.dataOptions.domain.value === 'ecmwf_ifs' &&
			state.dataOptions.variable === 'pressure_msl'
		) {
			if (data.values) {
				data.values = data.values?.map((value) => value / 100);
			}
		}
	}
});

// The protocol keeps at most maxStatesWithData variable states loaded. A chart
// needs one per source, times two while cross-fading between timesteps, plus
// headroom for pan/zoom-created partial-bounds states. The compare map draws
// the same chart for a second domain through the same protocol instance, so
// it needs the same number of states again. So does the wind that carries
// rain and cloud through the blend: one more state beside each field's.
derived([chartSources, compareDomain, gpuRenderOptions], ([sources, compared, gpuRender]) => ({
	sources,
	compared,
	advected: gpuRender.temporalBlend && gpuRender.advectedBlend
})).subscribe(({ sources, compared, advected }) => {
	omProtocolSettings.update((settings) => ({
		...settings,
		maxStatesWithData: Math.max(4, sources.length * 2) * (compared ? 2 : 1) * (advected ? 2 : 1)
	}));
});

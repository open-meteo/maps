import { MediaQuery } from 'svelte/reactivity';
import { type Readable, type Writable, derived, get, writable } from 'svelte/store';

import {
	type InterpolationMethod,
	clearBackends,
	clearBlockCache
} from '@openmeteo/weather-map-layer';
import { detectGpuSupport } from '@openmeteo/weather-map-layer/gpu';
import { setMode } from 'mode-watcher';
import { type Persisted, persisted } from 'svelte-persisted-store';

import {
	COMPLETE_DEFAULT_VALUES,
	DEFAULT_CACHE_MAX_BYTES_MB,
	DEFAULT_COLOR_BLEND,
	DEFAULT_DOMAIN,
	DEFAULT_GPU_CACHE_MB,
	DEFAULT_INTERPOLATION,
	DEFAULT_OPACITY,
	DEFAULT_PREFERENCES,
	DEFAULT_TILE_SIZE
} from '#lib/constants.js';
import { checkHighDefinition } from '#lib/helpers.js';
import { getInitialMetaData, tryGetMetaData } from '#lib/metadata.js';

import { version } from '../../../package.json';
import { activeChart, defaultChart } from './chart';
import { DEFAULT_COMPARE_SPLIT, compareDomain, compareSplit } from './compare';
import { defaultGpuRenderOptions, gpuRenderOptions } from './gpu-render';
import {
	cacheMaxBytesMb,
	customColorScales,
	gpuCacheMb,
	omProtocolSettings
} from './om-protocol-settings';
import { inProgress, latest, metaJson, modelRun, modelRunLocked, now, time } from './time';
import {
	DEFAULT_PRECIPITATION_UNIT,
	DEFAULT_TEMPERATURE_UNIT,
	DEFAULT_WIND_SPEED_UNIT,
	precipitationUnit,
	temperatureUnit,
	windSpeedUnit
} from './units';
import {
	domain,
	domainSelectionOpen,
	variable,
	variableSelectionExtended,
	variableSelectionOpen
} from './variables';
import { defaultVectorOptions, vectorOptions } from './vector';

export const defaultPreferences = DEFAULT_PREFERENCES;

export interface Preferences {
	globe: boolean;
	terrain: boolean;
	hillshade: boolean;
	clipWater: boolean;
	showScale: boolean;
	showSeamlessBorders: boolean;
	/** Outline the model grid cell the popup value is read from */
	popupGridCell: boolean;
}

// Same default-merge as vectorOptions: keys added after a visitor's
// localStorage was written must not read back as undefined
export const preferences = persisted<Preferences, Partial<Preferences>>(
	'preferences',
	defaultPreferences,
	{ beforeRead: (stored) => ({ ...defaultPreferences, ...stored }) }
);

// URL object containing current url states setings and flags
export const url: Writable<URL> = writable();

export const sheet = writable(false);
export const loading = writable(true);

export const tileSize: Persisted<64 | 128 | 256 | 512 | 1024 | 2048> = persisted(
	'tile_size',
	DEFAULT_TILE_SIZE
);

// check for retina / hd on first load, afterwards the tile-size won't be set
export const tileSizeSet = persisted('tile-size-set', false);

/** On a narrow screen, the time selector is folded down to its timeline. */
export const timeSelectorCollapsed = persisted('time-selector-collapsed', false);

/**
 * Raster/vector rendering path: 'gpu' draws rasters, arrows, contour lines
 * and the animated flow as GPU layers (CPU tiles keep contour labels, wind
 * barbs and grid points); 'cpu' renders everything as tiles; 'auto' picks
 * the GPU unless the browser renders WebGL in software, where the per-pixel
 * GPU field costs more than drawing tiles.
 */
export type Renderer = 'auto' | 'gpu' | 'cpu';
export const DEFAULT_RENDERER: Renderer = 'auto';
export const renderer: Persisted<Renderer> = persisted<Renderer>('renderer', DEFAULT_RENDERER);

/**
 * What the weather is drawn over: the vector map, or aerial and satellite
 * imagery under the lines and labels of that map.
 */
export type Basemap = 'map' | 'imagery';
export const DEFAULT_BASEMAP: Basemap = 'map';
export const basemap: Persisted<Basemap> = persisted<Basemap>('basemap', DEFAULT_BASEMAP);
/**
 * How strong the basemap is drawn, 0 to 100: the imagery over the map beneath
 * it, or the plain map over the page.
 */
export const DEFAULT_BASEMAP_OPACITY = 100;
export const basemapOpacity = persisted('basemap-opacity', DEFAULT_BASEMAP_OPACITY);
/** The borders and labels of the map stay on top of the imagery. */
export const DEFAULT_IMAGERY_LABELS = true;
export const imageryLabels = persisted('imagery-labels', DEFAULT_IMAGERY_LABELS);

/** Set when a GPU layer failed for good: the rest of the session renders on the CPU. */
export const gpuFailed = writable(false);

/** The path actually rendering: the preference with 'auto' resolved, CPU after a GPU failure. */
export const activeRenderer: Readable<'gpu' | 'cpu'> = derived(
	[renderer, gpuFailed],
	([$renderer, $gpuFailed]) => {
		if ($gpuFailed) return 'cpu';
		if ($renderer !== 'auto') return $renderer;
		return detectGpuSupport().software ? 'cpu' : 'gpu';
	}
);

// A GPU layer's texture lives as long as the decoded data it was uploaded
// from, so that data gets the GPU cache's size as its own budget: a larger
// cache then holds more timesteps, where the count alone stops at a handful
// whatever the memory. The CPU path keeps the count.
activeRenderer.subscribe(($activeRenderer) => {
	omProtocolSettings.update((settings) => ({
		...settings,
		maxStateBytes: $activeRenderer === 'gpu' ? get(gpuCacheMb) * 1024 * 1024 : undefined
	}));
});

export const interpolation: Persisted<InterpolationMethod> = persisted<InterpolationMethod>(
	'interpolation',
	DEFAULT_INTERPOLATION
);

// Interpolate colours between colour-scale breakpoints
export const colorBlend: Persisted<boolean> = persisted('color_blend', DEFAULT_COLOR_BLEND);

export const opacity = persisted('opacity', DEFAULT_OPACITY);

export { cacheMaxBytesMb } from './om-protocol-settings';

export const localStorageVersion: Persisted<string | undefined> = persisted(
	'local-storage-version',
	undefined
);

/**
 * Settings sections a visitor collapsed, by title. Absent means open, so a
 * newly added section shows up expanded.
 */
export const collapsedSettings = persisted<Record<string, boolean>>('settings-collapsed', {});

export const helpOpen = writable(false);

export const typing = writable(false);

// Runs once on startup. On the very first visit, checks if the monitor
// supports high definition, for increased tile size. Resets all the states
// when a new version is set in 'package.json' and a version was already set
// before.
export const initStoredState = async () => {
	if (!get(tileSizeSet)) {
		if (checkHighDefinition()) {
			tileSize.set(1024);
		}
		tileSizeSet.set(true);
	}

	if (version !== get(localStorageVersion)) {
		if (get(localStorageVersion)) {
			await resetStates();
		}
		localStorageVersion.set(version);
	}
};

export const resetStates = async () => {
	modelRunLocked.set(false);

	latest.set(undefined);
	inProgress.set(undefined);
	modelRun.set(undefined);
	// A failed load already toasted; the reset continues with the run info
	// (and metadata) simply left unset
	if (await getInitialMetaData()) {
		const meta = await tryGetMetaData();
		if (meta) metaJson.set(meta);
	}

	preferences.set(defaultPreferences);
	vectorOptions.set(defaultVectorOptions);

	sheet.set(false);
	loading.set(false);

	const currentTimeStep = new Date();
	currentTimeStep.setUTCHours(currentTimeStep.getUTCHours() + 1, 0, 0, 0);
	now.set(new Date());
	time.set(new Date(currentTimeStep));

	domain.set(DEFAULT_DOMAIN);
	compareDomain.set(null);
	compareSplit.set(DEFAULT_COMPARE_SPLIT);
	variable.set('temperature_2m');
	// After the vector defaults above so the plain chart is built from them.
	// Saved charts are user data and deliberately survive a reset.
	activeChart.set(defaultChart());

	domainSelectionOpen.set(false);
	variableSelectionOpen.set(false);
	variableSelectionExtended.set(null);

	tileSize.set(DEFAULT_TILE_SIZE);
	tileSizeSet.set(false);
	renderer.set(DEFAULT_RENDERER);
	basemap.set(DEFAULT_BASEMAP);
	basemapOpacity.set(DEFAULT_BASEMAP_OPACITY);
	imageryLabels.set(DEFAULT_IMAGERY_LABELS);
	gpuRenderOptions.set(defaultGpuRenderOptions);

	interpolation.set(DEFAULT_INTERPOLATION);
	colorBlend.set(DEFAULT_COLOR_BLEND);

	opacity.set(DEFAULT_OPACITY);

	cacheMaxBytesMb.set(DEFAULT_CACHE_MAX_BYTES_MB);
	gpuCacheMb.set(DEFAULT_GPU_CACHE_MB);

	customColorScales.set({});

	temperatureUnit.set(DEFAULT_TEMPERATURE_UNIT);
	precipitationUnit.set(DEFAULT_PRECIPITATION_UNIT);
	windSpeedUnit.set(DEFAULT_WIND_SPEED_UNIT);

	helpOpen.set(false);

	setMode('system');

	clearBackends();
	await clearBlockCache();
};

// used to check against url search parameters
export const completeDefaultValues = COMPLETE_DEFAULT_VALUES;

export const desktop = new MediaQuery('min-width: 768px');

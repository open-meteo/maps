/**
 * Compare mode: a second map, clipped to the right of a draggable divider,
 * shows the active chart for another domain. It follows the main map's
 * camera and takes no input itself, the basemap extras (hillshade, terrain)
 * follow the preferences, and the compare frame is rebuilt from the same
 * chart whenever the main one is (see changeOMfileURL), so every setting
 * applies to both halves, the renderer included: the compare map has its own
 * GPU layers. The compared domain is read from its own latest run at the
 * valid time nearest to the selected one: runs and time steps differ per
 * model.
 */
import { get } from 'svelte/store';

import {
	type DomainMetaDataJson,
	domainOptions,
	getConcreteDomainValue
} from '@openmeteo/weather-map-layer';
import * as maplibregl from 'maplibre-gl';
import { toast } from 'svelte-sonner';

import { chartSources } from '#lib/stores/chart.js';
import { compareDomain, compareLoading, compareMeta, compareTime } from '#lib/stores/compare.js';
import { map as m } from '#lib/stores/map.js';
import { gpuCacheMb, omProtocolSettings } from '#lib/stores/om-protocol-settings.js';
import { basemapOpacity, preferences } from '#lib/stores/preferences.js';
import { time } from '#lib/stores/time.js';
import { availableVariablesFor } from '#lib/stores/variables.js';

import { variableLabel } from '#lib/components/selection/selection-utils.js';

import { setBasemapOpacity } from '#lib/basemap.js';
import { BEFORE_LAYER_RASTER, HILLSHADE_LAYER } from '#lib/constants.js';
import { FrameManager } from '#lib/frame-manager.js';
import { GpuRasterManager } from '#lib/gpu-raster-manager.js';
import { BASE_URI } from '#lib/helpers.js';
import {
	SeamlessBorderOverlay,
	activeOmUrlsOf,
	buildRenderState,
	followCompareRenderPaths,
	onGpuFatalError,
	showRenderState
} from '#lib/layers.js';
import { mirrorLocationMarker } from '#lib/location.js';
import { addHillshadeLayer, addTerrainSource, getStyle } from '#lib/map-controls.js';
import { refreshPopup, setPopupCompareHost } from '#lib/popup.js';
import { findTimeStep } from '#lib/time-utils.js';
import { getOmUrlForSource } from '#lib/url.js';

import type { CommitBarrier } from '#lib/commit-barrier.js';

let compareMap: maplibregl.Map | undefined;
let frameManager: FrameManager | undefined;
let gpuRasters: GpuRasterManager | undefined;
/** Renderer of the last shown render state, as on the main map (see showRenderState). */
let shownRenderer: 'gpu' | 'cpu' | undefined;
// The GPU rasters and the tile frame load independently: loading while either is
let vectorLoading = false;
let rasterLoading = false;
const updateLoading = (): void => compareLoading.set(vectorLoading || rasterLoading);
let seamlessBorders: SeamlessBorderOverlay | undefined;
let unsyncCameras: (() => void) | undefined;
let unmirrorTerraDraw: (() => void) | undefined;
let unmirrorLocation: (() => void) | undefined;
// Sources and layers can only be added once the style is in (load, style reload)
let compareStyleReady = false;
let unfollowPreferences: (() => void) | undefined;
// Domain and variables of the last "does not provide" warning, so it shows
// once per combination rather than on every time step
let warnedMissing = '';

const cameraOf = (map: maplibregl.Map): maplibregl.CameraOptions => ({
	center: map.getCenter(),
	zoom: map.getZoom(),
	bearing: map.getBearing(),
	pitch: map.getPitch()
});

/**
 * The compare map follows the main map's camera: gestures, their inertia and
 * flights (location search) alike. Only the main map takes input (see
 * compare-map.svelte), so nothing has to flow back.
 */
const syncCameras = (main: maplibregl.Map, compare: maplibregl.Map): (() => void) => {
	const onMainMove = () => compare.jumpTo(cameraOf(main));
	const onProjectionChange = () => compare.setProjection(main.getProjection());

	main.on('move', onMainMove);
	main.on('projectiontransition', onProjectionChange);
	return () => {
		main.off('move', onMainMove);
		main.off('projectiontransition', onProjectionChange);
	};
};

// Terra-draw draws on the main map only, which lies under the compare map:
// the compare map shows copies of terra-draw's render sources, so the shape
// and its handles appear on both halves. The adapter updates the
// sources on every render; the copies follow their sourcedata events.
const TERRA_DRAW_SOURCES = ['td-polygon', 'td-linestring', 'td-point'];

const mirrorTerraDrawSource = (
	main: maplibregl.Map,
	compare: maplibregl.Map,
	sourceId: string
): void => {
	if (!compareStyleReady) return;
	const source = main.getSource(sourceId) as maplibregl.GeoJSONSource | undefined;
	if (!source) return;
	const { data } = source.serialize();
	const copy = compare.getSource(sourceId) as maplibregl.GeoJSONSource | undefined;
	if (copy) {
		copy.setData(data);
		return;
	}
	compare.addSource(sourceId, { type: 'geojson', data, tolerance: 0 });
	// The adapter's layers draw their style from feature properties, so
	// copies of them render the copied data alike
	for (const layer of main.getStyle().layers) {
		if ('source' in layer && layer.source === sourceId) compare.addLayer(layer);
	}
};

const mirrorAllTerraDrawSources = (): void => {
	const main = get(m);
	if (!main || !compareMap) return;
	for (const sourceId of TERRA_DRAW_SOURCES) mirrorTerraDrawSource(main, compareMap, sourceId);
};

const mirrorTerraDraw = (main: maplibregl.Map, compare: maplibregl.Map): (() => void) => {
	const onSourceData = (e: maplibregl.MapSourceDataEvent) => {
		if (e.tile || !e.sourceId || !TERRA_DRAW_SOURCES.includes(e.sourceId)) return;
		mirrorTerraDrawSource(main, compare, e.sourceId);
	};
	main.on('sourcedata', onSourceData);
	return () => main.off('sourcedata', onSourceData);
};

/**
 * Hillshade and 3D terrain as the main map has them. Their buttons only
 * touch the main map, and the hillshade layer matters beyond looks: with it
 * on, the raster frames are inserted before it, so it has to exist here too
 * or their layers never make it onto the map. Terrain only exists together
 * with hillshade: its control goes away with the hillshade (see
 * HillshadeButton), which leaves the preference behind.
 */
const applyBasemapPreferences = (map: maplibregl.Map): void => {
	const { hillshade, terrain } = get(preferences);
	const hasHillshade = !!map.getLayer(HILLSHADE_LAYER);
	if (hillshade && !hasHillshade) {
		addHillshadeLayer(map);
		gpuRasters?.reanchor(BEFORE_LAYER_RASTER, HILLSHADE_LAYER);
		frameManager?.reanchor(BEFORE_LAYER_RASTER, HILLSHADE_LAYER);
	} else if (!hillshade && hasHillshade) {
		gpuRasters?.reanchor(HILLSHADE_LAYER, BEFORE_LAYER_RASTER);
		frameManager?.reanchor(HILLSHADE_LAYER, BEFORE_LAYER_RASTER);
		map.removeLayer(HILLSHADE_LAYER);
	}
	const wantTerrain = hillshade && terrain;
	if (wantTerrain !== !!map.getTerrain()) {
		map.setTerrain(wantTerrain ? { source: 'terrainSource2' } : null);
	}
};

/**
 * Once a style is in (load, style reload): the terrain sources and the two
 * render paths (see addOmFileLayers), since the previous style's sources and
 * layers are gone.
 */
const setUpStyle = (): void => {
	const map = compareMap;
	if (!map) return;
	addTerrainSource(map);
	addTerrainSource(map, 'terrainSource2');
	const onError = () =>
		toast.error('Could not load the compared weather data for this view.', {
			id: 'compare-data-error'
		});
	frameManager?.destroy();
	frameManager = new FrameManager(map, {
		crossFadeMs: 250,
		retainMax: 3,
		onLoadingChange: (isLoading) => {
			vectorLoading = isLoading;
			updateLoading();
		},
		onCommit: () => refreshPopup(),
		onError
	});
	gpuRasters?.destroy();
	// Its own GL context, and with it its own texture cache of this budget
	gpuRasters = new GpuRasterManager(map, {
		settings: get(omProtocolSettings),
		textureCacheMb: get(gpuCacheMb),
		settlesWith: get(m),
		onLoadingChange: (isLoading) => {
			rasterLoading = isLoading;
			updateLoading();
		},
		onShown: () => refreshPopup(),
		onError,
		onFatalError: onGpuFatalError
	});
	shownRenderer = undefined;
	followCompareRenderPaths(gpuRasters, frameManager);
	seamlessBorders = new SeamlessBorderOverlay(map);
	applyBasemapPreferences(map);
	compareStyleReady = true;
	mirrorAllTerraDrawSources();
	showCompareFrame();
};

/** Create the compare map in `container`, on the main map's camera. */
export const createCompareMap = async (container: HTMLElement): Promise<void> => {
	const main = get(m);
	if (!main || compareMap) return;
	const style = await getStyle();
	// Compare mode was left while the style loaded
	if (!container.isConnected) return;

	const map = new maplibregl.Map({
		container,
		style,
		...cameraOf(main),
		// Every gesture goes to the main map underneath (see compare-map.svelte)
		interactive: false,
		attributionControl: false,
		maxPitch: 85
	});

	compareMap = map;
	unsyncCameras = syncCameras(main, map);
	unmirrorTerraDraw = mirrorTerraDraw(main, map);
	unmirrorLocation = mirrorLocationMarker(map);
	// Toggles after the load; the load itself applies the current preferences
	const unfollowToggles = preferences.subscribe(() => {
		if (frameManager && compareMap) applyBasemapPreferences(compareMap);
	});
	// The basemap's opacity follows its slider in place, as on the main map
	const unfollowOpacity = basemapOpacity.subscribe((opacity) => setBasemapOpacity(map, opacity));
	unfollowPreferences = () => {
		unfollowToggles();
		unfollowOpacity();
	};
	map.on('load', () => {
		setUpStyle();
		// On this half the popup reads this map's frame
		setPopupCompareHost({ map, urls: () => activeOmUrlsOf(frameManager, gpuRasters) });
	});
};

/**
 * Counterpart of reloadStyles: the new basemap style wipes the compare
 * map's sources and layers, so the frame manager is rebuilt once it is in.
 */
export const reloadCompareStyle = (): void => {
	const map = compareMap;
	if (!map) return;
	getStyle().then((style) => {
		if (map !== compareMap) return;
		compareStyleReady = false;
		map.setStyle(style);
		map.once('styledata', () => setTimeout(setUpStyle, 50));
	});
};

export const destroyCompareMap = (): void => {
	unsyncCameras?.();
	unsyncCameras = undefined;
	unmirrorTerraDraw?.();
	unmirrorTerraDraw = undefined;
	unmirrorLocation?.();
	unmirrorLocation = undefined;
	compareStyleReady = false;
	unfollowPreferences?.();
	unfollowPreferences = undefined;
	frameManager?.destroy();
	frameManager = undefined;
	gpuRasters?.destroy();
	gpuRasters = undefined;
	followCompareRenderPaths();
	vectorLoading = rasterLoading = false;
	seamlessBorders = undefined;
	setPopupCompareHost(undefined);
	compareMap?.remove();
	compareMap = undefined;
	compareMeta.set(undefined);
	compareTime.set(undefined);
	compareLoading.set(false);
	warnedMissing = '';
};

const fetchMeta = async (url: string): Promise<DomainMetaDataJson | undefined> => {
	const res = await fetch(url);
	return res.ok ? res.json() : undefined;
};

/**
 * Load the compared domain's run info: its latest run, or the in-progress
 * one for a model still writing its first. `latest.json` is that run's full
 * metadata, so no `meta.json` round trip is needed. A seamless composite is
 * described by its base domain's.
 */
export const loadCompareMetaData = async (domainValue: string): Promise<void> => {
	compareMeta.set(undefined);
	compareTime.set(undefined);
	const domain = domainOptions.find(({ value }) => value === domainValue);
	if (!domain) return;

	const base = `${BASE_URI}/${getConcreteDomainValue(domain)}`;
	let meta: DomainMetaDataJson | undefined;
	let error = '';
	try {
		meta =
			(await fetchMeta(`${base}/latest.json`)) ?? (await fetchMeta(`${base}/in-progress.json`));
	} catch (e) {
		error = `: ${(e as Error).message}`;
	}
	// Another domain was picked while the requests were in flight
	if (get(compareDomain) !== domainValue) return;
	if (!meta) {
		toast.error(`Could not load run info for ${domain.label ?? domainValue}${error}`, {
			id: 'compare-run-info-error'
		});
		return;
	}
	meta.valid_times.sort();
	compareMeta.set(meta);
	showCompareFrame();
};

const warnMissingVariables = (domainValue: string, missing: string[]): void => {
	const signature = `${domainValue}:${missing.join(',')}`;
	if (signature === warnedMissing) return;
	warnedMissing = signature;
	if (missing.length === 0) return;
	const label = domainOptions.find(({ value }) => value === domainValue)?.label ?? domainValue;
	toast.warning(`${label} does not provide ${missing.map(variableLabel).join(', ')}`, {
		id: 'compare-missing-variables'
	});
};

/**
 * The active chart for the compare map at the compared run's valid time
 * nearest to the selected one, as a function that shows it. Sources the
 * domain does not serve are left out (the main map keeps showing them); with
 * none left the frame is empty. Undefined while there is nothing to show (no
 * compare map, metadata pending). A `barrier` shared with the main map's
 * render state makes both maps switch in the same frame.
 */
export const prepareCompareFrame = (
	ahead?: Date
): ((barrier?: CommitBarrier) => void) | undefined => {
	const domainValue = get(compareDomain);
	const meta = get(compareMeta);
	const frames = frameManager;
	const rasters = gpuRasters;
	if (!frames || !rasters || !domainValue || !meta) return undefined;

	const validTimes = meta.valid_times.map((validTime) => new Date(validTime));
	const nearest = findTimeStep(ahead ?? get(time), validTimes) ?? validTimes[0];
	if (!nearest) return undefined;
	// A frame loaded ahead (see prepareTimestep) is not what the map shows yet
	if (!ahead) compareTime.set(new Date(nearest));

	const available = availableVariablesFor(meta);
	const all = get(chartSources);
	const sources = all.filter(({ variable }) => available.includes(variable));
	warnMissingVariables(
		domainValue,
		all.filter((source) => !sources.includes(source)).map(({ variable }) => variable)
	);

	const path = {
		domain: domainValue,
		modelRun: new Date(meta.reference_time),
		time: nearest,
		validTimes: meta.valid_times
	};
	const renderState = buildRenderState(
		sources,
		(source) => getOmUrlForSource(source, path),
		meta.variables
	);
	updateCompareBorders();
	if (!renderState) return undefined;
	return (barrier) => {
		shownRenderer = showRenderState(
			renderState,
			rasters,
			frames,
			shownRenderer,
			barrier,
			ahead !== undefined
		);
	};
};

/** Show the compare frame on its own, for changes only this half sees (its domain, its metadata). */
export const showCompareFrame = (): void => prepareCompareFrame()?.();

/** The compare map's seamless borders for the compared domain at its shown time. */
export const updateCompareBorders = (): void => {
	const domainValue = get(compareDomain);
	const meta = get(compareMeta);
	const validTime = get(compareTime);
	const domain = domainOptions.find(({ value }) => value === domainValue);
	if (!seamlessBorders || !domain || !meta || !validTime) return;
	const leadTimeHours = (validTime.getTime() - new Date(meta.reference_time).getTime()) / 3_600_000;
	seamlessBorders.update(domain, leadTimeHours);
};

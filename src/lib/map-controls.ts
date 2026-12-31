import { get } from 'svelte/store';

import {
	GridFactory,
	getConcreteDomainValue,
	omProtocol,
	updateCurrentBounds
} from '@openmeteo/weather-map-layer';
import * as maplibregl from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { mode } from 'mode-watcher';
import { toast } from 'svelte-sonner';

import { locating, selectedLocation } from '#lib/stores/location.js';
import { map as m } from '#lib/stores/map.js';
import { omProtocolSettings } from '#lib/stores/om-protocol-settings.js';
import {
	basemap,
	basemapOpacity,
	defaultPreferences,
	imageryLabels,
	preferences as p
} from '#lib/stores/preferences.js';
import { domain as d } from '#lib/stores/variables.js';

import { BEFORE_LAYER_RASTER, HILLSHADE_LAYER } from '#lib/constants.js';
import { domainOptions } from '#lib/domains.js';

import { setBasemapOpacity, withImagery, withMapOpacity } from './basemap';
import { reloadCompareStyle } from './compare';
import { addOmFileLayers, reanchorRasterLayers } from './layers';
import { LOCATION_ZOOM, clearLocation } from './location';
import { updateUrl } from './url';

import type { RequestParameters } from 'maplibre-gl';

export const createMap = async (container: HTMLElement) => {
	// MapLibre 6 loads its worker from a URL relative to its own module, which a
	// bundled app cannot serve (404, blank map). Use the worker bundled by Vite.
	maplibregl.setWorkerUrl(maplibreWorkerUrl);

	maplibregl.addProtocol('om', (params: RequestParameters, abortController: AbortController) =>
		omProtocol(params, abortController, get(omProtocolSettings))
	);

	const style = await getStyle();

	const domainObject = domainOptions.find(({ value }) => value === get(d));
	if (!domainObject) {
		throw new Error('Domain not found');
	}
	// A seamless composite is positioned by its base domain's grid
	const gridDomainValue = getConcreteDomainValue(domainObject);
	const gridDomain = domainOptions.find(({ value }) => value === gridDomainValue);
	if (!gridDomain) {
		throw new Error('Base domain not found');
	}
	// A location from the URL is where the map opens; a position hash, when
	// present, is applied by MapLibre over both. Only without either does the
	// map need the domain's centre: a native ICON grid first downloads and
	// triangulates its cell index, which the map then need not wait for.
	const location = get(selectedLocation);
	let center: maplibregl.LngLatLike | undefined;
	if (location) {
		center = [location.longitude, location.latitude];
	} else if (!window.location.hash) {
		await GridFactory.preload(gridDomain.grid);
		center = GridFactory.create(gridDomain.grid).getCenter();
	}
	const map = new maplibregl.Map({
		container,
		style,
		center,
		zoom: location ? LOCATION_ZOOM : gridDomain.grid.zoom,
		keyboard: false,
		hash: true,
		maxPitch: 85
	});
	m.set(map);

	setMapControlSettings();

	// The slider moves the basemap of the style on the map; a style loaded
	// later reads the store itself
	basemapOpacity.subscribe((opacity) => setBasemapOpacity(map, opacity));

	// update bounds when new tiles are requested, to trigger new data ranges loading if necessary
	map.on('dataloading', () => {
		const bounds = map.getBounds();
		const [minLng, minLat] = bounds.getSouthWest().toArray();
		const [maxLng, maxLat] = bounds.getNorthEast().toArray();
		updateCurrentBounds([minLng, minLat, maxLng, maxLat]);
	});

	return map;
};

export const setMapControlSettings = () => {
	const map = get(m);
	if (!map) return;

	map.touchZoomRotate.disableRotation();
	map.addControl(
		new maplibregl.NavigationControl({ visualizePitch: true, showZoom: true, showCompass: true })
	);
	// The visitor's position has no button of its own: it is the first entry of
	// the location search (see showMyPosition). The control still has to be on
	// the map to track and draw the position; its button is hidden (styles.css).
	const geolocateControl = new maplibregl.GeolocateControl({
		fitBoundsOptions: { maxZoom: 13.5 },
		positionOptions: { enableHighAccuracy: true },
		trackUserLocation: true
	});
	geolocate = geolocateControl;
	// Once the visitor's position is shown its dot takes over: a searched place
	// would be a second, identical dot. Fires per position update, so only the
	// first one has anything to clear.
	geolocateControl.on('geolocate', () => {
		if (get(selectedLocation)) clearLocation();
	});
	const syncLocating = () => locating.set((geolocateControl._watchState ?? 'OFF') !== 'OFF');
	for (const type of ['trackuserlocationstart', 'trackuserlocationend', 'geolocate'] as const) {
		geolocateControl.on(type, syncLocating);
	}
	geolocateControl.on('error', () => {
		syncLocating();
		toast.error('Your position is not available');
	});
	// A picked place replaces the visitor's position, one dot and no camera
	// snapping back; the flight to the place follows in the same tick and
	// overrides the camera move of turning the position off.
	selectedLocation.subscribe((location) => {
		if (location) hideMyPosition();
	});
	map.addControl(geolocateControl);

	map.scrollZoom.setZoomRate(1 / 85);
	map.scrollZoom.setWheelZoomRate(1 / 85);
};

export const addTerrainSource = (map: maplibregl.Map, name: string = 'terrainSource') => {
	map.setSky({
		'sky-color': '#000000',
		'sky-horizon-blend': 0.8,
		'horizon-color': '#80C1FF',
		'horizon-fog-blend': 0.6,
		'fog-color': '#D6EAFF',
		'fog-ground-blend': 0
	});

	map.addSource(name, {
		type: 'raster-dem',
		url: 'https://tiles.mapterhorn.com/tilejson.json'
	});
};

export const addHillshadeLayer = (map: maplibregl.Map | undefined = get(m)) => {
	if (!map) return;

	map.addLayer(
		{
			source: 'terrainSource',
			id: HILLSHADE_LAYER,
			type: 'hillshade',
			paint: {
				'hillshade-method': 'igor',
				'hillshade-shadow-color': 'rgba(0,0,0,0.4)',
				'hillshade-highlight-color': 'rgba(255,255,255,0.35)'
			}
		},
		BEFORE_LAYER_RASTER
	);
};

// Mode the currently applied basemap style was fetched for. Can drift from
// mode.current: when an embedding page's color-scheme propagates into our
// prefers-color-scheme, mode-watcher flips the UI mode without any style
// reload happening.
let appliedStyleMode: 'light' | 'dark' = 'light';

export const getAppliedStyleMode = () => appliedStyleMode;

export const getStyle = async () => {
	const preferences = get(p);
	appliedStyleMode = mode.current === 'dark' ? 'dark' : 'light';
	const style = await fetch(
		`https://static-assets.open-meteo.com/map-assets/styles/minimal-planet-maps${appliedStyleMode === 'dark' ? '-dark' : ''}${preferences.clipWater ? '-water-clip' : ''}.json`
	).then((r) => r.json());

	const projected = preferences.globe ? { ...style, projection: { type: 'globe' } } : style;
	const opacity = get(basemapOpacity);
	return get(basemap) === 'imagery'
		? withImagery(projected, { opacity, labels: get(imageryLabels) })
		: withMapOpacity(projected, opacity);
};

let geolocate: maplibregl.GeolocateControl | undefined;

/** Show the visitor's position on the map and follow it. */
export const showMyPosition = (): void => {
	if (geolocate && (geolocate._watchState ?? 'OFF') !== 'ACTIVE_LOCK') geolocate.trigger();
};

/**
 * Stop showing the visitor's position. The control has no "off" call,
 * trigger() walks its state machine: from the background state (tracking, but
 * panned away) one step locks onto the visitor again and the second turns it
 * off.
 */
export const hideMyPosition = (): void => {
	const state = geolocate?._watchState;
	if (!geolocate || !state || state === 'OFF') return;
	if (state === 'BACKGROUND') geolocate.trigger();
	geolocate.trigger();
};

const TERRAIN = { source: 'terrainSource2', exaggeration: 1 };

/** Draw the map as a globe, or flat. */
export const setGlobe = (on: boolean): void => {
	p.update((preferences) => ({ ...preferences, globe: on }));
	updateUrl('globe', String(on), String(defaultPreferences.globe));
	get(m)?.setProjection({ type: on ? 'globe' : 'mercator' });
};

/**
 * Shade the relief of the terrain. 3D terrain only exists together with it:
 * it goes when the hillshade goes, and comes back with it when it was on.
 */
export const setHillshade = (on: boolean): void => {
	p.update((preferences) => ({ ...preferences, hillshade: on }));
	updateUrl('hillshade', String(on), String(defaultPreferences.hillshade));
	const map = get(m);
	if (!map) return;
	if (on) {
		if (!map.getLayer(HILLSHADE_LAYER)) addHillshadeLayer(map);
		// The weather rasters go under the hillshade
		reanchorRasterLayers();
		if (get(p).terrain) map.setTerrain(TERRAIN);
	} else {
		reanchorRasterLayers();
		if (map.getLayer(HILLSHADE_LAYER)) map.removeLayer(HILLSHADE_LAYER);
		map.setTerrain(null);
	}
};

/** Raise the map into 3D terrain, while the hillshade is on. */
export const setTerrain = (on: boolean): void => {
	p.update((preferences) => ({ ...preferences, terrain: on }));
	updateUrl('terrain', String(on), String(defaultPreferences.terrain));
	const map = get(m);
	if (map && get(p).hillshade) map.setTerrain(on ? TERRAIN : null);
};

/** Hillshade and 3D terrain as the preferences have them, once the terrain sources are in. */
export const applyTerrainPreferences = (): void => {
	const map = get(m);
	const { hillshade, terrain } = get(p);
	if (!map || !hillshade) return;
	if (!map.getLayer(HILLSHADE_LAYER)) addHillshadeLayer(map);
	if (terrain) map.setTerrain(TERRAIN);
};

export const reloadStyles = () => {
	getStyle().then((style) => {
		const map = get(m);
		if (!map) return;
		map.setStyle(style);
		reloadCompareStyle();
		map.once('styledata', () => {
			setTimeout(() => {
				// The new style has neither terrain source: the one of the hillshade
				// and the one 3D terrain is built from
				addTerrainSource(map);
				addTerrainSource(map, 'terrainSource2');
				applyTerrainPreferences();
				addOmFileLayers();
			}, 50);
		});
	});
};

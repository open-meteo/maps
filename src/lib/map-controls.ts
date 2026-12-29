import { get } from 'svelte/store';

import {
	GridFactory,
	domainOptions,
	getConcreteDomainValue,
	omProtocol,
	updateCurrentBounds
} from '@openmeteo/weather-map-layer';
import * as maplibregl from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { mode } from 'mode-watcher';

import { selectedLocation } from '#lib/stores/location.js';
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

import { setBasemapOpacity, withImagery, withMapOpacity } from './basemap';
import { reloadCompareStyle } from './compare';
import { addOmFileLayers } from './layers';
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
	const geolocateControl = new maplibregl.GeolocateControl({
		fitBoundsOptions: { maxZoom: 13.5 },
		positionOptions: { enableHighAccuracy: true },
		trackUserLocation: true
	});
	// Once the visitor's position is shown its dot takes over: a searched place
	// would be a second, identical dot. Fires per position update, so only the
	// first one has anything to clear.
	geolocateControl.on('geolocate', () => {
		if (get(selectedLocation)) clearLocation();
	});
	// And the other way round: a picked place replaces the visitor's position,
	// one dot and no camera snapping back. The control has no "off" call,
	// trigger() walks its state machine: from the background state (tracking,
	// but panned away) one step locks onto the visitor again and the second
	// turns it off; the flight to the place follows in the same tick and
	// overrides that first step's camera move.
	const stopGeolocating = () => {
		const state = geolocateControl._watchState;
		if (!state || state === 'OFF') return;
		if (state === 'BACKGROUND') geolocateControl.trigger();
		geolocateControl.trigger();
	};
	selectedLocation.subscribe((location) => {
		if (location) stopGeolocating();
	});
	map.addControl(geolocateControl);

	const globeControl = new maplibregl.GlobeControl();
	map.addControl(globeControl);
	globeControl._globeButton.addEventListener('click', () => globeHandler());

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

export const terrainHandler = () => {
	const preferences = get(p);
	preferences.terrain = !preferences.terrain;
	p.set(preferences);
	updateUrl('terrain', String(preferences.terrain), String(defaultPreferences.terrain));
};

export const globeHandler = () => {
	const preferences = get(p);
	preferences.globe = !preferences.globe;
	p.set(preferences);
	updateUrl('globe', String(preferences.globe), String(defaultPreferences.globe));
};

export const reloadStyles = () => {
	getStyle().then((style) => {
		const map = get(m);
		if (!map) return;
		map.setStyle(style);
		reloadCompareStyle();
		map.once('styledata', () => {
			setTimeout(() => {
				addTerrainSource(map);
				const preferences = get(p);
				if (preferences.hillshade) {
					addHillshadeLayer();
				}
				addOmFileLayers();
			}, 50);
		});
	});
};

import { get } from 'svelte/store';

import {
	GridFactory,
	domainOptions,
	getConcreteDomainValue,
	updateCurrentBounds
} from '@openmeteo/weather-map-layer';
import mapboxgl from 'mapbox-gl';
import { mode } from 'mode-watcher';

import { selectedLocation } from '#lib/stores/location.js';
import { map as m } from '#lib/stores/map.js';
import { defaultPreferences, preferences as p } from '#lib/stores/preferences.js';
import { domain as d } from '#lib/stores/variables.js';

import { GlobeButton } from '#lib/components/buttons/index.js';

import { BEFORE_LAYER_RASTER, HILLSHADE_LAYER } from '#lib/constants.js';

import { reloadCompareStyle } from './compare';
import { addOmFileLayers, changeOMfileURL } from './layers';
import { LOCATION_ZOOM, clearLocation } from './location';
import { registerOmProtocol } from './om-adapter';
import { updateUrl } from './url';

export const createMap = async (container: HTMLElement) => {
	// Mapbox GL renders nothing without a token, even for a self-hosted style.
	// The placeholder (as in the weather-map-layer examples) keeps the branch
	// runnable without configuration; it only breaks telemetry and
	// mapbox:// resources, which this app does not use.
	const accessToken = import.meta.env.VITE_MAPBOX_ACCESS_TOKEN as string | undefined;
	if (!accessToken) {
		console.warn('No VITE_MAPBOX_ACCESS_TOKEN in .env: running Mapbox GL with a placeholder token');
	}
	mapboxgl.accessToken = accessToken || 'XXX';

	registerOmProtocol();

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
	const grid = GridFactory.create(gridDomain.grid);

	// A location from the URL is where the map opens; a position hash, when
	// present, is applied by Mapbox over both
	const location = get(selectedLocation);
	const map = new mapboxgl.Map({
		container,
		style,
		center: location ? [location.longitude, location.latitude] : grid.getCenter(),
		zoom: location ? LOCATION_ZOOM : gridDomain.grid.zoom,
		keyboard: false,
		hash: true,
		maxPitch: 85,
		projection: get(p).globe ? 'globe' : 'mercator'
	});
	m.set(map);

	setMapControlSettings();

	// update bounds when new tiles are requested, to trigger new data ranges loading if necessary
	map.on('dataloading', () => {
		const bounds = map.getBounds();
		if (!bounds) return;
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
		new mapboxgl.NavigationControl({ visualizePitch: true, showZoom: true, showCompass: true })
	);
	const geolocateControl = new mapboxgl.GeolocateControl({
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
		const state = (geolocateControl as unknown as { _watchState?: string })._watchState;
		if (!state || state === 'OFF') return;
		if (state === 'BACKGROUND') geolocateControl.trigger();
		geolocateControl.trigger();
	};
	selectedLocation.subscribe((location) => {
		if (location) stopGeolocating();
	});
	map.addControl(geolocateControl);

	// Mapbox ships no globe control; the button toggles the projection itself
	map.addControl(new GlobeButton());

	map.scrollZoom.setZoomRate(1 / 85);
	map.scrollZoom.setWheelZoomRate(1 / 85);
};

export const addTerrainSource = (map: mapboxgl.Map, name: string = 'terrainSource') => {
	// The atmosphere is what MapLibre's sky settings draw with terrain on
	map.setFog({
		color: '#D6EAFF',
		'high-color': '#80C1FF',
		'horizon-blend': 0.1,
		'space-color': '#000000',
		'star-intensity': 0
	});

	map.addSource(name, {
		type: 'raster-dem',
		url: 'https://tiles.mapterhorn.com/tilejson.json'
	});
};

export const addHillshadeLayer = (map: mapboxgl.Map | undefined = get(m)) => {
	if (!map) return;

	map.addLayer(
		{
			source: 'terrainSource',
			id: HILLSHADE_LAYER,
			type: 'hillshade',
			paint: {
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
	// The projection is not part of the style: Mapbox validates the style
	// object and knows the projection from the map options / setProjection
	const style: mapboxgl.StyleSpecification = await fetch(
		`https://static-assets.open-meteo.com/map-assets/styles/minimal-planet-maps${appliedStyleMode === 'dark' ? '-dark' : ''}${preferences.clipWater ? '-water-clip' : ''}.json`
	).then((r) => r.json());

	return style;
};

export const terrainHandler = () => {
	const preferences = get(p);
	preferences.terrain = !preferences.terrain;
	p.set(preferences);
	updateUrl('terrain', String(preferences.terrain), String(defaultPreferences.terrain));
	// The GPU layers only draw on the flat map: the render path follows
	changeOMfileURL();
};

export const globeHandler = () => {
	const preferences = get(p);
	preferences.globe = !preferences.globe;
	p.set(preferences);
	get(m)?.setProjection(preferences.globe ? 'globe' : 'mercator');
	updateUrl('globe', String(preferences.globe), String(defaultPreferences.globe));
	// The GPU layers only draw on the flat map: the render path follows
	changeOMfileURL();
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
				// A style without a projection resets the map to mercator
				map.setProjection(preferences.globe ? 'globe' : 'mercator');
				if (preferences.hillshade) {
					addHillshadeLayer();
				}
				addOmFileLayers();
			}, 50);
		});
	});
};

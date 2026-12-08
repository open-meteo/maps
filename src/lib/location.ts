import { get } from 'svelte/store';

import * as maplibregl from 'maplibre-gl';

import { type SelectedLocation, selectedLocation } from '#lib/stores/location.js';
import { map as m } from '#lib/stores/map.js';

import { syncLocationToUrl } from './url';

/** Zoom the map opens at and flies to for a location: the place within its region, which suits the raster resolution */
export const LOCATION_ZOOM = 8.5;

// The geolocate control's dot, pulsing ring included: a searched place looks
// like the located one, the two only differ in what put them on the map.
let marker: maplibregl.Marker | undefined;

const createMarker = (): maplibregl.Marker => {
	const dot = document.createElement('div');
	dot.className = 'maplibregl-user-location-dot';
	return new maplibregl.Marker({ element: dot });
};

const placeMarker = (map: maplibregl.Map, { latitude, longitude }: SelectedLocation): void => {
	marker ??= createMarker();
	marker.setLngLat([longitude, latitude]).addTo(map);
};

/**
 * Mark the selected location on another map too, until the returned function
 * is called. A marker is an element of one map: the compare map lies over the
 * main one and hides its marker right of the divider.
 */
export const mirrorLocationMarker = (map: maplibregl.Map): (() => void) => {
	const copy = createMarker();
	const unsubscribe = selectedLocation.subscribe((location) => {
		if (location) copy.setLngLat([location.longitude, location.latitude]).addTo(map);
		else copy.remove();
	});
	return () => {
		unsubscribe();
		copy.remove();
	};
};

/**
 * Select `location`: stored, mirrored into the URL, marked on the map, and the
 * camera flies there.
 */
export const setLocation = (location: SelectedLocation): void => {
	selectedLocation.set(location);
	syncLocationToUrl(location);

	const map = get(m);
	if (!map) return;
	placeMarker(map, location);
	map.flyTo({ center: [location.longitude, location.latitude], zoom: LOCATION_ZOOM });
};

export const clearLocation = (): void => {
	selectedLocation.set(undefined);
	syncLocationToUrl(undefined);
	marker?.remove();
};

/**
 * Marks the location the URL named once the map exists. No flight: the map
 * starts on it (see createMap), or on the position hash when there is one.
 */
export const addLocationMarker = (): void => {
	const map = get(m);
	const location = get(selectedLocation);
	if (map && location) placeMarker(map, location);
};

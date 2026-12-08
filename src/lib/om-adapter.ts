/**
 * OpenLayers has no custom protocols. The weather-map-layer adapter turns
 * `om://` URLs into a DataTile source (raster tiles rendered by the protocol,
 * for a WebGLTile layer) and an MVT VectorTile source (vector tiles decoded
 * by OpenLayers' own pipeline). The channel builders in om-layer-defs.ts
 * consume it.
 */
import { get } from 'svelte/store';

import { addOpenLayersProtocolSupport, omProtocol } from '@openmeteo/weather-map-layer';
import MVT from 'ol/format/MVT';
import DataTile from 'ol/source/DataTile';
import VectorTile from 'ol/source/VectorTile';
import { createXYZ } from 'ol/tilegrid';

import { omProtocolSettings } from '#lib/stores/om-protocol-settings.js';

export const omAdapter = addOpenLayersProtocolSupport({
	source: { DataTile, VectorTile },
	format: { MVT }
} as unknown as Parameters<typeof addOpenLayersProtocolSupport>[0]);

// The grid raster tiles are drawn on, whatever their pixel size; the vector
// source uses the same one by default
const RASTER_TILE_GRID = createXYZ({ tileSize: 512 });
/** Pixel size of the protocol's raster tiles when the om URL names none. */
const PROTOCOL_TILE_SIZE = 512;

/**
 * Raster source for an om URL. The protocol renders tiles at the URL's
 * `tile_size` (1024 on high-density screens) and the adapter hands OpenLayers
 * their bare pixels, which it can only lay out knowing that size: read as the
 * adapter's 512 px, a 1024 px tile comes out squeezed to half its width, twice
 * side by side. The grid stays at 512 px, so larger tiles are drawn sharper,
 * not larger.
 */
export const createRasterSource = (url: string): DataTile => {
	const params = new URLSearchParams(url.slice(url.indexOf('?') + 1));
	const tileSize = Number(params.get('tile_size')) || PROTOCOL_TILE_SIZE;
	return omAdapter.createRasterSource(url, {
		tileSize,
		tileGrid: RASTER_TILE_GRID
	}) as unknown as DataTile;
};

/** Register the `om` protocol; the settings are read per request so runtime changes apply. */
export const registerOmProtocol = (): void => {
	// The adapter types the request loosely; the protocol only sees the
	// `image` / `arrayBuffer` / `json` requests the adapter issues
	omAdapter.addProtocol('om', (params, abortController) =>
		omProtocol(params as Parameters<typeof omProtocol>[0], abortController, get(omProtocolSettings))
	);
};

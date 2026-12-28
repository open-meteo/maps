import { BEFORE_LAYER_RASTER, BEFORE_LAYER_VECTOR_WATER_CLIP } from '#lib/constants.js';

import type { LayerSpecification, Map, StyleSpecification } from 'maplibre-gl';

export const IMAGERY_LAYER = 'imagery';

export interface ImageryOptions {
	/** How much of the imagery shows over the map beneath it, 0 to 100. */
	opacity: number;
	/** Keep the borders and labels of the map on top of the imagery. */
	labels: boolean;
}

const hidden = (layer: LayerSpecification): LayerSpecification =>
	({ ...layer, layout: { ...layer.layout, visibility: 'none' } }) as LayerSpecification;

const isBorderOrLabel = (layer: LayerSpecification): boolean =>
	layer.type === 'symbol' || ('source-layer' in layer && layer['source-layer'] === 'boundary');

/**
 * The basemap style with aerial and satellite imagery (Mapterhorn) for its
 * ground. The imagery goes in right under the layer the weather rasters are
 * inserted before: over the background and the water fills, and under the
 * weather. Its attribution comes with the TileJSON.
 *
 * Of the map's layers above it, the lines of roads and waterways are hidden:
 * the imagery shows those itself. Borders and labels stay on request. Hidden,
 * not removed: the weather layers are inserted before some of them by id.
 * The water of the water-clip style covers the weather on purpose, and the
 * imagery with it.
 */
export const withImagery = (
	style: StyleSpecification,
	{ opacity, labels }: ImageryOptions
): StyleSpecification => {
	// Every basemap style has this layer: the weather layers need it too
	const anchor = Math.max(
		style.layers.findIndex((layer) => layer.id === BEFORE_LAYER_RASTER),
		0
	);
	const above = style.layers
		.slice(anchor)
		.map((layer) =>
			layer.id === BEFORE_LAYER_VECTOR_WATER_CLIP || (labels && isBorderOrLabel(layer))
				? layer
				: hidden(layer)
		);
	return {
		...style,
		sources: {
			...style.sources,
			[IMAGERY_LAYER]: { type: 'raster', url: 'https://tiles.mapterhorn.com/imagery/tilejson.json' }
		},
		layers: [
			...style.layers.slice(0, anchor),
			{
				id: IMAGERY_LAYER,
				type: 'raster',
				source: IMAGERY_LAYER,
				paint: { 'raster-opacity': opacity / 100 }
			},
			...above
		]
	};
};

/** Move the opacity of the imagery in a style that is already on the map. */
export const setImageryOpacity = (map: Map, opacity: number): void => {
	if (map.getLayer(IMAGERY_LAYER)) {
		map.setPaintProperty(IMAGERY_LAYER, 'raster-opacity', opacity / 100);
	}
};

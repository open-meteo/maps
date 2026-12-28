import { describe, expect, it } from 'vitest';

import { IMAGERY_LAYER, withImagery } from '#lib/basemap.js';
import { BEFORE_LAYER_RASTER, BEFORE_LAYER_VECTOR_WATER_CLIP } from '#lib/constants.js';

import type { StyleSpecification } from 'maplibre-gl';

const source = { source: 'openmaptiles' };
const style: StyleSpecification = {
	version: 8,
	sources: { openmaptiles: { type: 'vector', url: 'https://tiles.example/planet.json' } },
	layers: [
		{ id: 'background', type: 'background' },
		{ id: 'water', type: 'fill', ...source, 'source-layer': 'water' },
		{ id: BEFORE_LAYER_RASTER, type: 'line', ...source, 'source-layer': 'waterway' },
		{ id: 'road_minor', type: 'line', ...source, 'source-layer': 'transportation' },
		{ id: BEFORE_LAYER_VECTOR_WATER_CLIP, type: 'fill', ...source, 'source-layer': 'water' },
		{ id: 'admin_country', type: 'line', ...source, 'source-layer': 'boundary' },
		{ id: 'place_label_other', type: 'symbol', ...source, 'source-layer': 'place' }
	]
};

/** Ids of the layers of `result` that are drawn. */
const visible = (result: StyleSpecification): string[] =>
	result.layers.filter((layer) => layer.layout?.visibility !== 'none').map((layer) => layer.id);

describe('withImagery', () => {
	it('puts the imagery over the fills and under the layer the weather goes before', () => {
		const ids = withImagery(style, { opacity: 100, labels: true }).layers.map((layer) => layer.id);
		expect(ids.slice(0, 4)).toEqual(['background', 'water', IMAGERY_LAYER, BEFORE_LAYER_RASTER]);
		// Every layer stays in the style: the weather is inserted before some by id
		expect(ids).toHaveLength(style.layers.length + 1);
	});

	it('keeps the borders and labels of the map on top, and hides its other lines', () => {
		expect(visible(withImagery(style, { opacity: 100, labels: true }))).toEqual([
			'background',
			'water',
			IMAGERY_LAYER,
			BEFORE_LAYER_VECTOR_WATER_CLIP,
			'admin_country',
			'place_label_other'
		]);
	});

	it('leaves the imagery on its own without them, but for the clipped water', () => {
		expect(visible(withImagery(style, { opacity: 100, labels: false }))).toEqual([
			'background',
			'water',
			IMAGERY_LAYER,
			BEFORE_LAYER_VECTOR_WATER_CLIP
		]);
	});

	it('draws the imagery at the opacity asked for', () => {
		const imagery = withImagery(style, { opacity: 40, labels: true }).layers[2];
		expect(imagery.paint).toEqual({ 'raster-opacity': 0.4 });
	});

	it('adds the imagery source next to those of the style, which it leaves as it was', () => {
		const result = withImagery(style, { opacity: 100, labels: true });
		expect(Object.keys(result.sources)).toEqual(['openmaptiles', IMAGERY_LAYER]);
		expect(visible(style)).toHaveLength(style.layers.length);
		expect(style.sources).not.toHaveProperty(IMAGERY_LAYER);
	});
});

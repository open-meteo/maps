import { describe, expect, it } from 'vitest';

import { IMAGERY_LAYER, setBasemapOpacity, withImagery, withMapOpacity } from '#lib/basemap.js';
import { BEFORE_LAYER_RASTER, BEFORE_LAYER_VECTOR_WATER_CLIP } from '#lib/constants.js';

import type { Map as MapLibreMap, StyleSpecification } from 'maplibre-gl';

const source = { source: 'openmaptiles' };
// As the basemap styles are written: colours as rgba(), opacities as numbers
// or stops by zoom
const style = {
	version: 8,
	sources: { openmaptiles: { type: 'vector', url: 'https://tiles.example/planet.json' } },
	layers: [
		{
			id: 'background',
			type: 'background',
			paint: { 'background-color': 'rgba(255, 253, 248, 1)' }
		},
		{
			id: 'water',
			type: 'fill',
			...source,
			'source-layer': 'water',
			paint: { 'fill-opacity': 0.7 }
		},
		{ id: BEFORE_LAYER_RASTER, type: 'line', ...source, 'source-layer': 'waterway' },
		{
			id: 'road_minor',
			type: 'line',
			...source,
			'source-layer': 'transportation',
			paint: {
				'line-opacity': {
					base: 1,
					stops: [
						[11, 0],
						[16, 1]
					]
				}
			}
		},
		{ id: BEFORE_LAYER_VECTOR_WATER_CLIP, type: 'fill', ...source, 'source-layer': 'water' },
		{
			id: 'water-lines',
			type: 'line',
			...source,
			'source-layer': 'water',
			paint: { 'line-color': 'rgba(0, 0, 0, 0.75)' }
		},
		{
			id: 'admin_country',
			type: 'line',
			...source,
			'source-layer': 'boundary',
			paint: {
				'line-color': {
					stops: [
						[3, 'rgba(59, 59, 59, 0)'],
						[6, 'rgba(59, 59, 59, 0.5)']
					]
				}
			}
		},
		{
			id: 'place_label_other',
			type: 'symbol',
			...source,
			'source-layer': 'place',
			paint: {
				'text-color': 'rgba(64, 64, 64, 0.9)',
				'text-halo-color': 'rgba(255,255,255,0.75)',
				'text-halo-width': 0.5
			}
		}
	]
} as unknown as StyleSpecification;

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
			// The coast is the outline of the ocean
			'water-lines',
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

	/** Paint of the border and the label of the style at an imagery opacity. */
	const paintAt = (opacity: number) => {
		const { layers } = withImagery(style, { opacity, labels: true });
		return layers.slice(-2).map((layer) => layer.paint);
	};

	it('draws borders and labels in white from 80% opacity on, at the alpha of the style', () => {
		for (const opacity of [80, 100]) {
			expect(paintAt(opacity)).toEqual([
				{
					'line-color': {
						stops: [
							[3, 'rgba(255, 255, 255, 0)'],
							[6, 'rgba(255, 255, 255, 0.5)']
						]
					}
				},
				{
					'text-color': 'rgba(255, 255, 255, 0.9)',
					'text-halo-color': 'rgba(0, 0, 0, 0.75)',
					'text-halo-width': 0.5
				}
			]);
		}
	});

	it('draws them in black below 80%, over the map that shows through', () => {
		for (const opacity of [79, 0]) {
			expect(paintAt(opacity)).toEqual([
				{
					'line-color': {
						stops: [
							[3, 'rgba(0, 0, 0, 0)'],
							[6, 'rgba(0, 0, 0, 0.5)']
						]
					}
				},
				{
					'text-color': 'rgba(0, 0, 0, 0.9)',
					'text-halo-color': 'rgba(255, 255, 255, 0.75)',
					'text-halo-width': 0.5
				}
			]);
		}
	});

	it('adds the imagery source next to those of the style, which it leaves as it was', () => {
		const result = withImagery(style, { opacity: 100, labels: true });
		expect(Object.keys(result.sources)).toEqual(['openmaptiles', IMAGERY_LAYER]);
		expect(visible(style)).toHaveLength(style.layers.length);
		expect(style.sources).not.toHaveProperty(IMAGERY_LAYER);
	});
});

describe('withMapOpacity', () => {
	/** The opacity each layer of the style is drawn at, by id. */
	const opacities = (opacity: number) =>
		Object.fromEntries(
			withMapOpacity(style, opacity).layers.map((layer) => {
				const paint = (layer.paint ?? {}) as Record<string, unknown>;
				return [layer.id, paint[`${layer.type}-opacity`]];
			})
		);

	it('fades the ground and the lines of the map, on top of the opacity of the style', () => {
		expect(opacities(50)).toMatchObject({
			background: 0.5,
			water: 0.35,
			[BEFORE_LAYER_RASTER]: 0.5,
			road_minor: {
				base: 1,
				stops: [
					[11, 0],
					[16, 0.5]
				]
			}
		});
	});

	it('leaves borders, labels and the clipped water at their strength', () => {
		const faded = opacities(20);
		expect(faded.admin_country).toBeUndefined();
		expect(faded.place_label_other).toBeUndefined();
		expect(faded[BEFORE_LAYER_VECTOR_WATER_CLIP]).toBeUndefined();
	});

	it('draws the style as it is at full opacity', () => {
		expect(opacities(100)).toMatchObject({ background: 1, water: 0.7 });
	});
});

describe('setBasemapOpacity', () => {
	/** A map with `built` on it, as far as the slider touches one. */
	const mapWith = (built: StyleSpecification) => {
		const paints = new Map(
			built.layers.map((layer) => [layer.id, { ...(layer.paint as Record<string, unknown>) }])
		);
		const map = {
			getLayer: (id: string) => (paints.has(id) ? { id } : undefined),
			getPaintProperty: (id: string, property: string) => paints.get(id)?.[property],
			setPaintProperty: (id: string, property: string, value: unknown) => {
				paints.get(id)![property] = value;
			}
		} as unknown as MapLibreMap;
		return { map, paint: (id: string) => paints.get(id)! };
	};

	it('turns borders, coast and labels black and white as the slider crosses 80%', () => {
		const { map, paint } = mapWith(withImagery(style, { opacity: 100, labels: true }));

		setBasemapOpacity(map, 40);
		expect(paint(IMAGERY_LAYER)['raster-opacity']).toBe(0.4);
		expect(paint('place_label_other')['text-color']).toBe('rgba(0, 0, 0, 0.9)');
		expect(paint('place_label_other')['text-halo-color']).toBe('rgba(255, 255, 255, 0.75)');
		expect(paint('water-lines')['line-color']).toBe('rgba(0, 0, 0, 0.75)');

		setBasemapOpacity(map, 85);
		expect(paint('place_label_other')['text-color']).toBe('rgba(255, 255, 255, 0.9)');
		expect(paint('water-lines')['line-color']).toBe('rgba(255, 255, 255, 0.75)');
	});

	it('fades the plain map from the opacity of the style, not from where the slider was', () => {
		const { map, paint } = mapWith(withMapOpacity(style, 50));

		setBasemapOpacity(map, 20);
		expect(paint('water')['fill-opacity']).toBeCloseTo(0.14);
		setBasemapOpacity(map, 100);
		expect(paint('water')['fill-opacity']).toBeCloseTo(0.7);
		expect(paint('background')['background-opacity']).toBe(1);
	});
});

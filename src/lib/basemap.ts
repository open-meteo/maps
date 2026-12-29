import { BEFORE_LAYER_RASTER, BEFORE_LAYER_VECTOR_WATER_CLIP } from '#lib/constants.js';

import type { LayerSpecification, Map, StyleSpecification } from 'maplibre-gl';

export const IMAGERY_LAYER = 'imagery';

export interface ImageryOptions {
	/** How much of the imagery shows over the map beneath it, 0 to 100. */
	opacity: number;
	/** Keep the borders and labels of the map on top of the imagery. */
	labels: boolean;
}

type PaintProperty = Parameters<Map['getPaintProperty']>[1];
type PaintValue = Parameters<Map['setPaintProperty']>[2];

const hidden = (layer: LayerSpecification): LayerSpecification =>
	({ ...layer, layout: { ...layer.layout, visibility: 'none' } }) as LayerSpecification;

const isBorderOrLabel = (layer: LayerSpecification): boolean =>
	layer.type === 'symbol' || ('source-layer' in layer && layer['source-layer'] === 'boundary');

/** `layer` with `paint` and a note in its metadata, which a style on the map is updated by. */
const repainted = (
	layer: LayerSpecification,
	paint: Record<string, unknown>,
	note: Record<string, unknown>
): LayerSpecification =>
	({
		...layer,
		paint: { ...layer.paint, ...paint },
		metadata: { ...(layer.metadata as object | undefined), ...note }
	}) as LayerSpecification;

// ── The ink of borders and labels over imagery ──────────────────────────────
// From this opacity on the imagery is the ground the borders and labels of
// the map stand on, and they are white; below it they are black. Whatever the
// colours of the map's own style, light or dark.
const WHITE_FROM_OPACITY = 80;
const WHITE = '255, 255, 255';
const BLACK = '0, 0, 0';
/** Marks the layers whose colours follow the opacity of the imagery. */
const INKED = 'open-meteo:imagery-ink';

/** The colours of a border or label, and whether each takes the ink or its opposite. */
const inkProperties = (type: string): [property: PaintProperty, opposite: boolean][] =>
	type === 'symbol'
		? [
				['text-color', false],
				['text-halo-color', true]
			]
		: type === 'line'
			? [['line-color', false]]
			: [];

/**
 * `value` with every colour in it turned to `rgb`, at the alpha it had: the
 * style fades its lines in by zoom through that alpha. Its colours are all
 * written as rgb() or rgba().
 */
const recoloured = (value: unknown, rgb: string): unknown => {
	if (typeof value === 'string') {
		return value.replace(
			/rgba?\(([^)]*)\)/g,
			(_, parts: string) => `rgba(${rgb}, ${parts.split(',')[3]?.trim() ?? '1'})`
		);
	}
	if (Array.isArray(value)) return value.map((item) => recoloured(item, rgb));
	if (value && typeof value === 'object') {
		return Object.fromEntries(
			Object.entries(value).map(([key, item]) => [key, recoloured(item, rgb)])
		);
	}
	return value;
};

/** A colour at an imagery `opacity`: in the ink, or in its opposite for a halo. */
const inkFor = (value: unknown, opacity: number, opposite: boolean): unknown =>
	recoloured(value, opacity >= WHITE_FROM_OPACITY !== opposite ? WHITE : BLACK);

/** A border or label in the ink of an imagery `opacity`. */
const inked = (layer: LayerSpecification, opacity: number): LayerSpecification => {
	const drawn = (layer.paint ?? {}) as Record<string, unknown>;
	const paint: Record<string, unknown> = {};
	for (const [property, opposite] of inkProperties(layer.type)) {
		if (property in drawn) paint[property] = inkFor(drawn[property], opacity, opposite);
	}
	return repainted(layer, paint, { [INKED]: true });
};

// ── The opacity of the plain map ────────────────────────────────────────────
/** Marks a layer that fades with the map, with the opacity its style gives it. */
const FADED = 'open-meteo:map-opacity';
interface Fade {
	property: PaintProperty;
	/** Opacity of the layer in the style, which the slider scales. */
	base: unknown;
}

const OPACITY_PROPERTY: Partial<Record<LayerSpecification['type'], PaintProperty>> = {
	background: 'background-opacity',
	fill: 'fill-opacity',
	line: 'line-opacity'
};

/** An opacity of the style times `factor`: a number, stops by zoom, or an expression. */
const scaled = (base: unknown, factor: number): unknown => {
	if (base === undefined) return factor;
	if (typeof base === 'number') return base * factor;
	if (Array.isArray(base)) return ['*', base, factor];
	if (typeof base === 'object' && base !== null && 'stops' in base) {
		const stops = (base as { stops: [number, number][] }).stops;
		return { ...base, stops: stops.map(([zoom, value]) => [zoom, value * factor]) };
	}
	return base;
};

/**
 * The basemap style with its map faded to `opacity` (0 to 100): the ground,
 * the water and the lines of roads and waterways. Borders and labels keep
 * their strength, as over imagery, and so does the water of the water-clip
 * style, which covers the weather on purpose.
 */
export const withMapOpacity = (style: StyleSpecification, opacity: number): StyleSpecification => ({
	...style,
	layers: style.layers.map((layer) => {
		const property = OPACITY_PROPERTY[layer.type];
		if (!property || layer.id === BEFORE_LAYER_VECTOR_WATER_CLIP || isBorderOrLabel(layer)) {
			return layer;
		}
		const base = (layer.paint as Record<string, unknown> | undefined)?.[property];
		const fade: Fade = { property, base };
		return repainted(layer, { [property]: scaled(base, opacity / 100) }, { [FADED]: fade });
	})
});

/**
 * The basemap style with aerial and satellite imagery (Mapterhorn) for its
 * ground. The imagery goes in right under the layer the weather rasters are
 * inserted before: over the background and the water fills, and under the
 * weather. Its attribution comes with the TileJSON.
 *
 * Of the map's layers above it, the lines of roads and waterways are hidden:
 * the imagery shows those itself. Borders and labels stay on request, in
 * white or black by the imagery's opacity. Hidden, not removed: the weather
 * layers are inserted before some of them by id. The water of the water-clip
 * style covers the weather on purpose, and the imagery with it.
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
			layer.id === BEFORE_LAYER_VECTOR_WATER_CLIP
				? layer
				: labels && isBorderOrLabel(layer)
					? inked(layer, opacity)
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

/**
 * Move the opacity of the basemap in a style that is already on the map: of
 * the imagery, with the ink of the borders and labels over it, or of the
 * plain map. The layers of the style carry what applies to them.
 */
export const setBasemapOpacity = (map: Map, opacity: number): void => {
	if (map.getLayer(IMAGERY_LAYER)) {
		map.setPaintProperty(IMAGERY_LAYER, 'raster-opacity', opacity / 100);
	}
	for (const id of map.getLayersOrder()) {
		const layer = map.getLayer(id);
		const notes = layer?.metadata as Record<string, unknown> | undefined;
		if (!layer || !notes) continue;
		const fade = notes[FADED] as Fade | undefined;
		if (fade) {
			map.setPaintProperty(id, fade.property, scaled(fade.base, opacity / 100) as PaintValue);
		}
		if (!notes[INKED]) continue;
		for (const [property, opposite] of inkProperties(layer.type)) {
			const current = map.getPaintProperty(id, property);
			const next = inkFor(current, opacity, opposite);
			// Only across the threshold: every other step of the slider leaves them be
			if (JSON.stringify(next) !== JSON.stringify(current)) {
				map.setPaintProperty(id, property, next as PaintValue);
			}
		}
	}
};

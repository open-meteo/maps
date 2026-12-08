/**
 * Orange outline of the grid cell under the popup: the model's own cell whose
 * node the popup value is read from. Cells fade in as the popup enters them
 * and out as it leaves, so a popup following the mouse trails a short wake of
 * fading cells instead of a box jumping from cell to cell.
 */
import { get } from 'svelte/store';

import Feature from 'ol/Feature';
import LineString from 'ol/geom/LineString';
import VectorLayer from 'ol/layer/Vector';
import { fromLonLat } from 'ol/proj';
import VectorSource from 'ol/source/Vector';
import { Stroke, Style } from 'ol/style';

import { map as m } from '#lib/stores/map.js';

import { Z_INDEX } from './map-controls';

import type Map from 'ol/Map';

type Ring = Array<[number, number]>;

/** Orange, the colour of the grid-points layer, which marks the same grid. */
const CELL_RGB = [255, 165, 0];
/** Outline only: the raster colour inside the cell is the value itself. */
const LINE_WIDTH = 2;
/** Share of the remaining distance covered per frame, like the popup arrow. */
const CELL_EASE = 0.2;

interface FadingCell {
	ring: Ring;
	feature: Feature<LineString>;
	opacity: number;
	/** 1 while the popup is in the cell, 0 once it has left. */
	target: 0 | 1;
}

let cells: FadingCell[] = [];
let frame = 0;
let layer: VectorLayer<VectorSource<Feature<LineString>>> | undefined;

const sameRing = (a: Ring, b: Ring): boolean =>
	a.length === b.length && a.every(([lon, lat], i) => lon === b[i][0] && lat === b[i][1]);

/** The outline layer's source, with the layer added to the map on first use. */
const cellSource = (map: Map): VectorSource<Feature<LineString>> => {
	if (!layer) {
		layer = new VectorLayer({
			source: new VectorSource<Feature<LineString>>(),
			zIndex: Z_INDEX.vector,
			// Evaluated per render, so it follows the opacity set on each frame
			style: (feature) =>
				new Style({
					stroke: new Stroke({
						color: [...CELL_RGB, feature.get('opacity') as number],
						width: LINE_WIDTH
					})
				})
		});
		map.addLayer(layer);
	}
	return layer.getSource() as VectorSource<Feature<LineString>>;
};

/** Ease every cell toward its target opacity and redraw, until all have landed. */
const stepCells = (): void => {
	frame = 0;
	const map = get(m);
	if (!map) return;
	const source = cellSource(map);

	let settled = true;
	for (const cell of cells) {
		const next = cell.opacity + (cell.target - cell.opacity) * CELL_EASE;
		// Below a hundredth nothing is visible
		cell.opacity = Math.abs(cell.target - next) < 0.01 ? cell.target : next;
		if (cell.opacity !== cell.target) settled = false;
		if (cell.opacity > 0) cell.feature.set('opacity', cell.opacity);
		else source.removeFeature(cell.feature);
	}
	cells = cells.filter((cell) => cell.opacity > 0);

	if (!settled) frame = requestAnimationFrame(stepCells);
};

/**
 * Show the cell outlined by `ring` (a closed `[lon, lat]` ring), fading out any
 * other cell still shown; undefined fades them all out.
 */
export const showPopupCell = (ring: Ring | undefined): void => {
	for (const cell of cells) cell.target = ring && sameRing(cell.ring, ring) ? 1 : 0;
	const map = get(m);
	if (ring && map && !cells.some((cell) => cell.target === 1)) {
		// A LineString, like the seamless borders: the ring closes on itself
		const feature = new Feature(new LineString(ring.map((lonLat) => fromLonLat(lonLat))));
		feature.set('opacity', 0);
		cellSource(map).addFeature(feature);
		cells.push({ ring, feature, opacity: 0, target: 1 });
	}
	if (cells.length && !frame) frame = requestAnimationFrame(stepCells);
};

/**
 * Orange outline of the grid cell under the popup: the model's own cell whose
 * node the popup value is read from. Cells fade in as the popup enters them
 * and out as it leaves, so a popup following the mouse trails a short wake of
 * fading cells instead of a box jumping from cell to cell.
 */
import { get } from 'svelte/store';

import L from 'leaflet';

import { map as m } from '#lib/stores/map.js';

import { VECTOR_PANE } from './map-controls';

type Ring = Array<[number, number]>;

/** The colour of the grid-points layer, which marks the same grid. */
const CELL_COLOR = 'orange';
/** Outline only: the raster colour inside the cell is the value itself. */
const LINE_WIDTH = 2;
/** Share of the remaining distance covered per frame, like the popup arrow. */
const CELL_EASE = 0.2;

interface FadingCell {
	ring: Ring;
	line: L.Polyline;
	opacity: number;
	/** 1 while the popup is in the cell, 0 once it has left. */
	target: 0 | 1;
}

let cells: FadingCell[] = [];
let frame = 0;

const sameRing = (a: Ring, b: Ring): boolean =>
	a.length === b.length && a.every(([lon, lat], i) => lon === b[i][0] && lat === b[i][1]);

/** Ease every cell toward its target opacity and restyle it, until all have landed. */
const stepCells = (): void => {
	frame = 0;

	let settled = true;
	for (const cell of cells) {
		const next = cell.opacity + (cell.target - cell.opacity) * CELL_EASE;
		// Below a hundredth nothing is visible
		cell.opacity = Math.abs(cell.target - next) < 0.01 ? cell.target : next;
		if (cell.opacity !== cell.target) settled = false;
		if (cell.opacity > 0) cell.line.setStyle({ opacity: cell.opacity });
		else cell.line.remove();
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
		// An open polyline, like the seamless borders: the ring closes on itself
		const line = L.polyline(
			ring.map(([lon, lat]) => L.latLng(lat, lon)),
			{ pane: VECTOR_PANE, color: CELL_COLOR, weight: LINE_WIDTH, opacity: 0, interactive: false }
		).addTo(map);
		cells.push({ ring, line, opacity: 0, target: 1 });
	}
	if (cells.length && !frame) frame = requestAnimationFrame(stepCells);
};

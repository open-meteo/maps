import { GridFactory } from '@openmeteo/weather-map-layer';

import type { Tile } from './model';
import type { PhaseJob, PhaseWeather } from './worker-types';

// The same projection serves both fields and every forecast time. Keep four
// tiles per worker (~16 MiB) and leave other grids to the standard sampler.
const coordinates = new Map<string, Float64Array>();

export const tileSampler = (
	{ domain, ranges }: PhaseWeather,
	tile: Tile,
	interpolation: PhaseJob['interpolation'],
	lons: Float64Array,
	lats: Float64Array
) => {
	const grid = GridFactory.create(domain.grid, ranges);
	// Only projected grids expose the mapping from geographic to cell coordinates.
	if (
		interpolation !== 'linear' ||
		!('findPointInterpolated' in grid) ||
		typeof grid.findPointInterpolated !== 'function'
	) {
		return (values: Float32Array, _pixel: number, lat: number, lon: number) =>
			grid.getInterpolatedValue(values, lat, lon, interpolation);
	}
	const width = ranges ? ranges[1].end - ranges[1].start : domain.grid.nx;
	const key = JSON.stringify([domain.grid, ranges, tile, lons.length]);
	let points = coordinates.get(key);
	if (points) {
		coordinates.delete(key);
	} else {
		points = new Float64Array(lons.length * lats.length * 2);
		let offset = 0;
		for (const lat of lats) {
			for (const lon of lons) {
				const cell = grid.findPointInterpolated(lat, lon);
				points[offset++] = cell.x + cell.xFraction;
				points[offset++] = cell.y + cell.yFraction;
			}
		}
	}
	coordinates.set(key, points);
	if (coordinates.size > 4) coordinates.delete(coordinates.keys().next().value!);

	return (values: Float32Array, pixel: number, lat: number, lon: number) => {
		const x = points[2 * pixel];
		const y = points[2 * pixel + 1];
		const col = Math.floor(x);
		const row = Math.floor(y);
		if (!Number.isFinite(x) || !Number.isFinite(y)) return NaN;
		if (col >= width - 1) return grid.getLinearInterpolatedValue(values, lat, lon);
		const i = row * width + col;
		const dx = x - col;
		const dy = y - row;
		// Match the layer's linear interpolation and rounding for complete
		// cells. Delegate its missing-corner rules at the edge of coverage.
		const value =
			values[i] * ((1 - dx) * (1 - dy)) +
			values[i + 1] * (dx * (1 - dy)) +
			values[i + width] * ((1 - dx) * dy) +
			values[i + width + 1] * (dx * dy);
		return Number.isFinite(value)
			? Math.round((value + Number.EPSILON) * 1e6) / 1e6
			: grid.getLinearInterpolatedValue(values, lat, lon);
	};
};

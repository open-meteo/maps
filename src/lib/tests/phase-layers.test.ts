import { expect, it, vi } from 'vitest';

import { renderer } from '#lib/stores/preferences.js';

import { rainSnowSource } from '#lib/chart-presets.js';
import { BEFORE_LAYER_VECTOR, BEFORE_LAYER_VECTOR_WATER_CLIP } from '#lib/constants.js';
import { buildRenderState } from '#lib/layers.js';

vi.mock('$app/env', () => ({ browser: false }));
vi.mock('$app/navigation', () => ({ goto: vi.fn() }));

const path = {
	domain: 'ncep_nbm_conus',
	modelRun: new Date('2026-10-15T00:00Z'),
	time: new Date('2026-10-16T18:00Z'),
	validTimes: ['2026-10-16T15:00Z', '2026-10-16T18:00Z']
};

it.each(['cpu', 'gpu'] as const)('keeps phase rasters in chart order on %s', (mode) => {
	renderer.set(mode);
	const state = buildRenderState(
		[
			{ variable: 'temperature_2m', raster: true },
			rainSnowSource,
			{ variable: 'cloud_cover', raster: true }
		],
		path
	)!;
	expect(
		[...state.rasters, ...state.vectors].map(({ url }) => new URL(url).searchParams.get('variable'))
	).toEqual(['temperature_2m', 'rain_snow', 'cloud_cover']);
	const phase = state.vectors.find(({ url }) => url.startsWith('precipitation-phase://'))!;
	expect(phase.url).toContain('delta_time_hours=6');
	expect(phase.url).toContain('contours=true');
	expect(state.rasters).toHaveLength(mode === 'cpu' ? 0 : 1);
});

it('draws the boundary alone above GPU fills', () => {
	renderer.set('gpu');
	const state = buildRenderState(
		[
			{ ...rainSnowSource, raster: false },
			{ variable: 'temperature_2m', raster: true }
		],
		path
	)!;
	expect(state.rasters).toHaveLength(1);
	expect(state.vectors).toHaveLength(1);
	expect(state.vectors[0].url).toContain('phase_fill=false');
	expect([BEFORE_LAYER_VECTOR, BEFORE_LAYER_VECTOR_WATER_CLIP]).toContain(
		state.vectors[0].layers[0].beforeLayer
	);
});

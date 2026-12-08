import { beforeEach, describe, expect, it, vi } from 'vitest';

import type * as maplibregl from 'maplibre-gl';

vi.mock('#lib/stores/map.js', async () => {
	const { writable } = await import('svelte/store');
	return { map: writable(undefined) };
});

type Ring = Array<[number, number]>;

const ringA: Ring = [
	[0, 0],
	[1, 0],
	[1, 1],
	[0, 0]
];
const ringB: Ring = [
	[5, 5],
	[6, 5],
	[6, 6],
	[5, 5]
];

/** A map that takes the outline's source and layer and records what is drawn. */
const fakeMap = () => {
	let source: { setData: ReturnType<typeof vi.fn> } | undefined;
	const drawn = (): Array<{ ring: Ring; opacity: number }> => {
		const data = source?.setData.mock.lastCall?.[0];
		return (data?.features ?? []).map(
			(feature: { geometry: { coordinates: Ring[] }; properties: { opacity: number } }) => ({
				ring: feature.geometry.coordinates[0],
				opacity: feature.properties.opacity
			})
		);
	};
	const map = {
		getSource: () => source,
		addSource: () => {
			source = { setData: vi.fn() };
		},
		getLayer: () => undefined,
		addLayer: vi.fn()
	} as unknown as maplibregl.Map;
	return { map, drawn, draws: () => source?.setData.mock.calls.length ?? 0 };
};

// Frames run by hand, until every cell has landed
let frames: Array<() => void> = [];
const settle = () => {
	for (let i = 0; i < 100 && frames.length; i++) frames.shift()?.();
	expect(frames).toEqual([]);
};

beforeEach(() => {
	vi.resetModules();
	frames = [];
	vi.stubGlobal('requestAnimationFrame', (callback: () => void) => frames.push(callback));
});

describe('showPopupCell', () => {
	it('draws the cell on the map it is given', async () => {
		const { showPopupCell } = await import('#lib/popup-cell.js');
		const left = fakeMap();
		const right = fakeMap();

		showPopupCell(ringA, right.map);
		settle();
		expect(right.drawn()).toEqual([{ ring: ringA, opacity: 1 }]);
		expect(left.draws()).toBe(0);
	});

	it('fades the cell out on one map when the popup moves to the other', async () => {
		const { showPopupCell } = await import('#lib/popup-cell.js');
		const left = fakeMap();
		const right = fakeMap();

		showPopupCell(ringA, left.map);
		settle();
		// The same cell of the same grid, now under the popup on the other map
		showPopupCell(ringA, right.map);
		frames.shift()?.();
		expect(left.drawn()[0].opacity).toBeLessThan(1);
		expect(right.drawn()[0].opacity).toBeGreaterThan(0);
		settle();
		expect(left.drawn()).toEqual([]);
		expect(right.drawn()).toEqual([{ ring: ringA, opacity: 1 }]);

		showPopupCell(ringB, right.map);
		settle();
		expect(right.drawn()).toEqual([{ ring: ringB, opacity: 1 }]);
	});

	it('leaves a dropped map alone', async () => {
		const { dropPopupCells, showPopupCell } = await import('#lib/popup-cell.js');
		const right = fakeMap();

		showPopupCell(ringA, right.map);
		settle();
		const draws = right.draws();
		dropPopupCells(right.map);
		showPopupCell(undefined);
		settle();
		expect(right.draws()).toBe(draws);
	});
});

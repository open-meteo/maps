import { describe, expect, it } from 'vitest';

import { createRasterSource } from '#lib/om-adapter.js';

const OM_URL = 'om://https://example.com/data/dwd_icon/2026/12/08/0000Z/2026-12-08T1200.om';

// Protected in OpenLayers' types; it is what the tile layer reads the pixels by
const dataSizeOf = (source: ReturnType<typeof createRasterSource>): number[] =>
	(source as unknown as { getTileSize(z: number): number[] }).getTileSize(5);

describe('createRasterSource', () => {
	it('reads tiles at the size the protocol renders them, on a 512 px grid', () => {
		for (const tileSize of [256, 1024, 2048]) {
			const source = createRasterSource(`${OM_URL}?variable=temperature_2m&tile_size=${tileSize}`);
			expect(dataSizeOf(source)).toEqual([tileSize, tileSize]);
			expect(source.getTileGrid()?.getTileSize(5)).toBe(512);
		}
	});

	it("falls back to the protocol's 512 px without a tile size in the url", () => {
		const source = createRasterSource(`${OM_URL}?variable=temperature_2m`);
		expect(dataSizeOf(source)).toEqual([512, 512]);
	});
});

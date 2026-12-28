import { GridFactory, domainOptions, getColorScale } from '@openmeteo/weather-map-layer';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import {
	UNKNOWN_PHASE_COLOR,
	latitudeAt,
	longitudeAt,
	tilePoint
} from '#lib/precipitation-phase/model.js';
import { weatherRanges } from '#lib/precipitation-phase/protocol.js';

class Bitmap {}
let pixels: Uint8ClampedArray | undefined;
const fetchDem = vi.fn<typeof fetch>(async () => new Response(null, { status: 404 }));
const post = vi.fn();
let handleMessage: (event: MessageEvent) => unknown;

beforeEach(async () => {
	pixels = undefined;
	vi.clearAllMocks();
	vi.resetModules();
	class Canvas {
		hasContext = false;
		getContext() {
			this.hasContext = true;
			return {
				drawImage: vi.fn(),
				getImageData: () => ({
					width: 1,
					height: 1,
					data: new Uint8ClampedArray([129, 0, 0, 255])
				}),
				putImageData(image: ImageData) {
					pixels = image.data;
				}
			};
		}
		transferToImageBitmap() {
			if (!this.hasContext) throw new DOMException('Canvas has no context', 'InvalidStateError');
			return new Bitmap();
		}
	}
	vi.stubGlobal('OffscreenCanvas', Canvas);
	vi.stubGlobal(
		'ImageData',
		class {
			data: Uint8ClampedArray;
			constructor(width: number, height: number) {
				this.data = new Uint8ClampedArray(width * height * 4);
			}
		}
	);
	vi.stubGlobal('ImageBitmap', Bitmap);
	vi.stubGlobal('postMessage', post);
	vi.stubGlobal('fetch', fetchDem);
	vi.stubGlobal('onmessage', undefined);
	await import('#lib/precipitation-phase/phase.worker.js');
	handleMessage = globalThis.onmessage!;
});
afterEach(() => vi.unstubAllGlobals());

const grid = { type: 'regular', nx: 50, ny: 40, lonMin: -2, latMin: 35, dx: 1, dy: 1 };
const render = async (rates?: Float32Array, heights?: Float32Array, zeroAlpha = 0) => {
	await handleMessage(
		new MessageEvent('message', {
			data: {
				id: 1,
				tile: { x: 4, y: 2, z: 3 },
				weather: { domain: { grid }, rates, heights },
				interpolation: 'nearest',
				fill: true,
				contours: false,
				colorScale: {
					type: 'breakpoint',
					breakpoints: [0, 1],
					colors: [
						[20, 50, 220, zeroAlpha],
						[20, 50, 220, 0.6]
					]
				}
			}
		})
	);
	expect(post).toHaveBeenCalledWith({ id: 1, data: expect.any(Bitmap) }, [expect.any(Bitmap)]);
};

it('returns an empty bitmap when a tile has no precipitation data', async () => {
	await render();
	expect(pixels).toBeUndefined();
});

it('skips dry tiles only when their zero precipitation color is transparent', async () => {
	const dry = new Float32Array(grid.nx * grid.ny);
	await render(dry);
	expect(pixels).toBeUndefined();
	await render(dry, undefined, 1);
	expect(Array.from(pixels!.slice(0, 4))).toEqual([20, 50, 220, 255]);
	expect(fetchDem).not.toHaveBeenCalled();
});

it.each([false, true])(
	'marks unknown phase and fetches only needed terrain (height available: %s)',
	async (hasHeight) => {
		const rates = new Float32Array(grid.nx * grid.ny);
		rates[20 * grid.nx + 22] = 1; // One wet cell in the interior of the tile.
		await render(rates, hasHeight ? new Float32Array(rates.length) : undefined);
		const alpha = pixels!.findIndex((value, index) => index % 4 === 3 && value !== 0);
		expect(alpha).toBeGreaterThan(0);
		expect(Array.from(pixels!.slice(alpha - 3, alpha + 1))).toEqual([...UNKNOWN_PHASE_COLOR, 153]);
		expect(fetchDem).toHaveBeenCalledTimes(hasHeight ? 1 : 0);
	}
);

it('shares a terrain request until its last user cancels', async () => {
	fetchDem.mockImplementationOnce(
		(_, options) =>
			new Promise((_, reject) => {
				options!.signal!.addEventListener('abort', () => reject(options!.signal!.reason));
			})
	);
	const sample = (id: number) =>
		handleMessage(
			new MessageEvent('message', {
				data: {
					id,
					tile: { x: 4, y: 2, z: 3 },
					weather: { domain: { grid } },
					point: { lat: 50, lon: 22, u: 0.5, v: 0.5 }
				}
			})
		);
	const cancel = (cancel: number) =>
		handleMessage(new MessageEvent('message', { data: { cancel } }));
	const first = sample(1);
	const second = sample(2);
	expect(fetchDem).toHaveBeenCalledTimes(1);
	const signal = fetchDem.mock.calls[0][1]!.signal!;
	await cancel(1);
	expect(signal.aborted).toBe(false);
	await cancel(2);
	expect(signal.aborted).toBe(true);
	await Promise.all([first, second]);
	expect(post).not.toHaveBeenCalled();
	await sample(3);
	expect(fetchDem).toHaveBeenCalledTimes(2);
});

it('shades snow and transition pixels using decoded terrain and reuses the terrain tile', async () => {
	fetchDem.mockResolvedValueOnce(new Response());
	vi.stubGlobal('createImageBitmap', async () => ({ width: 1, height: 1, close: vi.fn() }));
	const rates = new Float32Array(grid.nx * grid.ny);
	const heights = new Float32Array(rates.length);
	const index = 20 * grid.nx + 22;
	rates[index] = 1;
	const firstWetPixel = () => {
		const alpha = pixels!.findIndex((value, i) => i % 4 === 3 && value > 0);
		expect(alpha).toBeGreaterThan(0);
		return Array.from(pixels!.slice(alpha - 3, alpha + 1));
	};
	// Terrain is 256 m. Change the forecast snowline across it.
	heights[index] = 500;
	await render(rates, heights);
	const rain = firstWetPixel();
	expect(rain).toEqual([20, 50, 220, 153]);
	heights[index] = 256;
	await render(rates, heights);
	const transition = firstWetPixel();
	expect(transition).not.toEqual(rain);
	heights[index] = 0;
	await render(rates, heights);
	const snow = firstWetPixel();
	expect(snow).not.toEqual(rain);
	expect(snow).not.toEqual(transition);
	expect(fetchDem).toHaveBeenCalledTimes(1);
});

it('keeps the CH1 precipitation footprint when shading snow near Flims', async () => {
	const { tile } = tilePoint(46.84, 9.28, 11);
	const { x, y, z } = tile;
	const domain = domainOptions.find((d) => d.value === 'meteoswiss_icon_ch1')!;
	const ranges = weatherRanges(
		domain.grid,
		[longitudeAt(x, z), latitudeAt(y + 1, z), longitudeAt(x + 1, z), latitudeAt(y, z)],
		'linear'
	);
	const grid = GridFactory.create(domain.grid, ranges);
	const rates = new Float32Array(ranges.reduce((size, r) => size * (r.end - r.start), 1));
	// One wet node produces a smooth gradient to zero in its neighboring cells.
	grid.forEachPoint(({ index, lat, lon }) => {
		if (Math.abs(lat - 46.84) < 0.006 && Math.abs(lon - 9.28) < 0.008) rates[index] = 0.1;
	});
	fetchDem.mockResolvedValueOnce(new Response());
	vi.stubGlobal('createImageBitmap', async () => ({ width: 1, height: 1, close: vi.fn() }));
	const renderAtHeight = async (height: number) => {
		await handleMessage(
			new MessageEvent('message', {
				data: {
					id: 1,
					tile,
					weather: { domain, ranges, rates, heights: new Float32Array(rates.length).fill(height) },
					interpolation: 'linear',
					fill: true,
					contours: false,
					colorScale: getColorScale('precipitation', false)
				}
			})
		);
		return pixels!.filter((_, i) => i % 4 === 3).map((alpha) => Number(alpha > 0));
	};
	const rain = await renderAtHeight(500);
	expect(rain.includes(1)).toBe(true);
	expect(rain.includes(0)).toBe(true);
	for (const height of [0, 256]) {
		const mask = await renderAtHeight(height);
		expect(mask.filter((value, index) => value !== rain[index])).toHaveLength(0);
	}
});

import { get } from 'svelte/store';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type * as mapboxgl from 'mapbox-gl';

vi.mock('$app/env', () => ({ browser: false }));
vi.mock('$app/navigation', () => ({ goto: vi.fn() }));

// A marker that records the map it is on and where
vi.mock('mapbox-gl', async (importOriginal) => {
	const actual = await importOriginal<typeof import('mapbox-gl')>();
	return {
		default: {
			...actual.default,
			Marker: class {
				map: unknown;
				lngLat: unknown;
				setLngLat(lngLat: unknown) {
					this.lngLat = lngLat;
					return this;
				}
				getLngLat() {
					return this.lngLat;
				}
				addTo(map: unknown) {
					this.map = map;
					return this;
				}
				remove() {
					this.map = undefined;
					return this;
				}
				on() {
					return this;
				}
			}
		}
	};
});

// The frame of the main map; the compare map's comes with its host
vi.mock('#lib/layers.js', () => ({ getActiveOmUrls: () => mainUrls }));
let mainUrls = new Map<string, string>();

const sampled = vi.fn(async (_lat: number, _lng: number, _url: string) => ({ value: 1 }));
vi.mock('@openmeteo/weather-map-layer', async (importOriginal) => ({
	...(await importOriginal<typeof import('@openmeteo/weather-map-layer')>()),
	getValueFromLatLong: (lat: number, lng: number, url: string) => sampled(lat, lng, url),
	getCellFromLatLong: async () => [[0, 0]]
}));

const showPopupCell = vi.fn();
const dropPopupCells = vi.fn();
vi.mock('#lib/popup-cell.js', () => ({
	showPopupCell: (...args: unknown[]) => showPopupCell(...args),
	dropPopupCells: (...args: unknown[]) => dropPopupCells(...args)
}));

/** Enough of an element for the popup to build itself in. */
const fakeElement = (): unknown => ({
	classList: { add: () => {}, remove: () => {} },
	style: {},
	append: () => {},
	replaceChildren: () => {},
	querySelector: () => fakeElement(),
	setAttribute: () => {}
});

/**
 * A map 1000 px wide on which a longitude of 1° is 10 px, shifted by `pan`.
 * `fire` runs the handlers bound to an event.
 */
const fakeMap = () => {
	const handlers = new Map<string, Array<() => void>>();
	const state = { pan: 0 };
	const map = {
		on: (type: string, handler: () => void) => {
			handlers.set(type, [...(handlers.get(type) ?? []), handler]);
		},
		off: () => {},
		project: ({ lng }: { lng: number }) => ({ x: lng * 10 + state.pan, y: 0 }),
		getContainer: () => ({ clientWidth: 1000 }),
		getCenter: () => ({ lng: 0, lat: 0 }),
		getZoom: () => 5,
		queryTerrainElevation: () => null
	} as unknown as mapboxgl.Map;
	const fire = (type: string) => handlers.get(type)?.forEach((handler) => handler());
	return { map, state, fire };
};

// The document only once the modules are loaded: the persisted stores take a
// document for a browser with localStorage
const load = async () => {
	const { LngLat } = (await import('mapbox-gl')).default;
	const { map, popup, popupMode } = await import('#lib/stores/map.js');
	const { compareSplit } = await import('#lib/stores/compare.js');
	const { preferences } = await import('#lib/stores/preferences.js');
	const { activeChart, pickPrimarySource } = await import('#lib/stores/chart.js');
	const { addPopup, renderPopup, setPopupCompareHost } = await import('#lib/popup.js');
	vi.stubGlobal('document', { createElement: fakeElement });

	const { variable } = pickPrimarySource(get(activeChart));
	mainUrls = new Map([[variable, 'main']]);
	const main = fakeMap();
	const compare = fakeMap();
	map.set(main.map);
	addPopup();
	preferences.update((current) => ({ ...current, popupGridCell: true }));
	compareSplit.set(0.5);
	popupMode.set('drag');
	setPopupCompareHost({ map: compare.map, urls: () => new Map([[variable, 'compare']]) });

	const lastUrl = () => sampled.mock.lastCall?.[2];
	const at = (lng: number) => renderPopup(new LngLat(lng, 0));
	return { main, compare, popup, compareSplit, setPopupCompareHost, lastUrl, at };
};

beforeEach(() => {
	vi.resetModules();
	sampled.mockClear();
	showPopupCell.mockClear();
	dropPopupCells.mockClear();
});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('popup in compare mode', () => {
	it('stays a marker of the main map and reads the frame of the half it is on', async () => {
		const { main, compare, popup, lastUrl, at } = await load();

		await at(20);
		expect(lastUrl()).toBe('main');
		expect(showPopupCell).toHaveBeenLastCalledWith([[0, 0]], main.map);

		// Right of the divider at 500 px: the compare map's frame and cell
		await at(80);
		expect(lastUrl()).toBe('compare');
		expect(showPopupCell).toHaveBeenLastCalledWith([[0, 0]], compare.map);
		expect((get(popup) as unknown as { map: unknown }).map).toBe(main.map);
	});

	it('reads the other frame once the divider or the view moves it across', async () => {
		const { main, compareSplit, lastUrl, at } = await load();
		await at(80);
		expect(lastUrl()).toBe('compare');

		// The divider passes the popup at 800 px
		compareSplit.set(0.9);
		await vi.waitFor(() => expect(lastUrl()).toBe('main'));

		// A move within the same half reads nothing
		sampled.mockClear();
		main.state.pan = 50;
		main.fire('move');
		expect(sampled).not.toHaveBeenCalled();

		// The view carries the popup to 950 px
		main.state.pan = 150;
		main.fire('move');
		await vi.waitFor(() => expect(lastUrl()).toBe('compare'));
	});

	it('goes back to the main frame when the compare map is removed', async () => {
		const { compare, setPopupCompareHost, lastUrl, at } = await load();
		await at(80);
		expect(lastUrl()).toBe('compare');

		setPopupCompareHost(undefined);
		expect(dropPopupCells).toHaveBeenCalledWith(compare.map);
		await vi.waitFor(() => expect(lastUrl()).toBe('main'));
	});
});

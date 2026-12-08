import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$app/env', () => ({ browser: false }));
vi.mock('$app/navigation', () => ({ goto: vi.fn() }));

// A marker that records the map it is on and where
const markers: Array<{ map: unknown; lngLat: [number, number] | undefined }> = [];
vi.mock('maplibre-gl', async (importOriginal) => ({
	...(await importOriginal<typeof import('maplibre-gl')>()),
	Marker: class {
		state: { map: unknown; lngLat: [number, number] | undefined } = {
			map: undefined,
			lngLat: undefined
		};
		constructor() {
			markers.push(this.state);
		}
		setLngLat(lngLat: [number, number]) {
			this.state.lngLat = lngLat;
			return this;
		}
		addTo(map: unknown) {
			this.state.map = map;
			return this;
		}
		remove() {
			this.state.map = undefined;
			return this;
		}
	}
}));

const amsterdam = { latitude: 52.37, longitude: 4.9, name: 'Amsterdam' };
const zurich = { latitude: 47.37, longitude: 8.54, name: 'Zurich' };

// The marker's element needs a document. Only once the modules are loaded:
// the persisted stores take a document for a browser with localStorage.
const load = async () => {
	const { selectedLocation } = await import('#lib/stores/location.js');
	const { mirrorLocationMarker } = await import('#lib/location.js');
	vi.stubGlobal('document', { createElement: () => ({}) });
	return { selectedLocation, mirrorLocationMarker };
};

beforeEach(() => {
	vi.resetModules();
	markers.length = 0;
});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('mirrorLocationMarker', () => {
	it('marks the selected location on the other map and follows it', async () => {
		const { selectedLocation, mirrorLocationMarker } = await load();
		const compareMap = { name: 'compare' } as unknown as import('maplibre-gl').Map;

		selectedLocation.set(amsterdam);
		const stop = mirrorLocationMarker(compareMap);
		expect(markers).toEqual([{ map: compareMap, lngLat: [4.9, 52.37] }]);

		selectedLocation.set(zurich);
		expect(markers[0]).toEqual({ map: compareMap, lngLat: [8.54, 47.37] });

		selectedLocation.set(undefined);
		expect(markers[0].map).toBeUndefined();

		selectedLocation.set(amsterdam);
		expect(markers[0].map).toBe(compareMap);

		// Once stopped the copy is gone and stays gone
		stop();
		expect(markers[0].map).toBeUndefined();
		selectedLocation.set(zurich);
		expect(markers[0].map).toBeUndefined();
	});

	it('shows nothing while no location is selected', async () => {
		const { mirrorLocationMarker } = await load();
		mirrorLocationMarker({} as unknown as import('maplibre-gl').Map);
		expect(markers).toEqual([{ map: undefined, lngLat: undefined }]);
	});
});

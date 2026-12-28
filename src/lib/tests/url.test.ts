import { get } from 'svelte/store';

import { describe, expect, it, vi } from 'vitest';

vi.mock('$app/env', () => ({ browser: false }));
vi.mock('$app/navigation', () => ({ goto: vi.fn() }));

/** Opens a link in a fresh profile: stores start from their defaults. */
const open = async (search: string) => {
	vi.resetModules();
	const { url } = await import('#lib/stores/preferences.js');
	const { vectorOptions } = await import('#lib/stores/vector.js');
	const { activeChart } = await import('#lib/stores/chart.js');
	const { urlParamsToPreferences } = await import('#lib/url.js');
	url.set(new URL('https://maps.example/' + search));
	urlParamsToPreferences();
	return {
		vectorOptions: get(vectorOptions),
		sources: get(activeChart).sources,
		params: get(url).searchParams
	};
};

describe('urlParamsToPreferences', () => {
	it.each(['?variable=rain_snow', '?chart=rain_snow', '?sources=rain_snow:rc'])(
		'normalizes %s to the Rain & Snow preset',
		async (link) => {
			const { sources, params } = await open(link);
			expect(sources).toEqual([{ variable: 'rain_snow', raster: true, contours: true }]);
			expect(params.toString()).toBe('chart=rain_snow');
		}
	);
	it.each(['rain_snow', 'rain_snow:c'])('preserves explicit phase layers %s', async (token) => {
		const { params } = await open('?sources=' + token);
		expect(params.get('sources')).toBe(token);
	});

	it('turns grid points on from the link', async () => {
		const { vectorOptions } = await open('?grid=true');
		expect(vectorOptions.grid).toBe(true);
	});

	it('draws contours on the default chart when an older link has no variable', async () => {
		const { sources, params } = await open('?contours=true');
		expect(sources).toEqual([{ variable: 'temperature_2m', raster: true, contours: true }]);
		expect(params.toString()).toBe('sources=temperature_2m%3Arc');
	});

	it('applies the contour spacing of an older link, then carries it in sources', async () => {
		const { vectorOptions, sources, params } = await open(
			'?variable=pressure_msl&contours=true&contour_interval=5&interval_on_breakpoints=false'
		);
		expect(vectorOptions).toMatchObject({ breakpoints: false, contourInterval: 5 });
		expect(sources[0].contourInterval).toBe(5);
		expect(params.toString()).toBe('sources=pressure_msl%3Arc5');
	});

	it('still reads the interval under its first name', async () => {
		const { vectorOptions, params } = await open('?interval=5');
		expect(vectorOptions.contourInterval).toBe(5);
		expect(params.toString()).toBe('');
	});

	it('reads contours from sources without changing the settings', async () => {
		const { vectorOptions, sources, params } = await open('?sources=temperature_2m:rc5');
		expect(sources).toEqual([
			{ variable: 'temperature_2m', raster: true, contours: true, contourInterval: 5 }
		]);
		expect(vectorOptions).toMatchObject({ contours: false, contourInterval: 2 });
		expect(params.get('sources')).toBe('temperature_2m:rc5');
	});

	it('places the compare divider from the link, keeping its handle on screen', async () => {
		await open('?compare=ncep_gfs025&compare_split=0.3');
		const { compareSplit } = await import('#lib/stores/compare.js');
		expect(get(compareSplit)).toBe(0.3);

		await open('?compare=ncep_gfs025&compare_split=2');
		expect(get((await import('#lib/stores/compare.js')).compareSplit)).toBe(0.95);

		await open('?compare=ncep_gfs025&compare_split=left');
		expect(get((await import('#lib/stores/compare.js')).compareSplit)).toBe(0.5);
	});

	it('opens an older link on the domains its models go by', async () => {
		const { sources, params } = await open(
			'?domain=dwd_icon_d2&compare=dwd_icon&sources=temperature_2m,precipitation_probability@dwd_icon_d2_eps'
		);
		const { domain } = await import('#lib/stores/variables.js');
		const { compareDomain } = await import('#lib/stores/compare.js');
		expect(get(domain)).toBe('dwd_icon_d2_native');
		expect(get(compareDomain)).toBe('dwd_icon_global_native');
		expect(sources[1].domain).toBe('dwd_icon_d2_eps_native');
		expect(params.get('domain')).toBe('dwd_icon_d2_native');
		expect(params.get('compare')).toBe('dwd_icon_global_native');
		expect(params.get('sources')).toBe(
			'temperature_2m,precipitation_probability@dwd_icon_d2_eps_native'
		);
	});

	it('leaves the defaults alone', async () => {
		await open('?contours=true&interval=5');
		const { defaultVectorOptions } = await import('#lib/stores/vector.js');
		expect(defaultVectorOptions).toMatchObject({ contours: false, contourInterval: 2 });
	});
});

describe('updateUrl', () => {
	it('drops a param that is back on a false default', async () => {
		const { params } = await open('?grid=true');
		const { updateUrl } = await import('#lib/url.js');
		await updateUrl('grid', 'false');
		expect(params.has('grid')).toBe(false);
	});

	it('carries the compare divider while comparing, except at the middle', async () => {
		const { params } = await open('?compare=ncep_gfs025');
		const { compareDomain, compareSplit } = await import('#lib/stores/compare.js');
		const { updateCompareSplitUrl } = await import('#lib/url.js');

		compareSplit.set(0.347);
		await updateCompareSplitUrl();
		expect(params.get('compare_split')).toBe('0.35');

		compareSplit.set(0.5);
		await updateCompareSplitUrl();
		expect(params.has('compare_split')).toBe(false);

		compareSplit.set(0.2);
		await updateCompareSplitUrl();
		compareDomain.set(null);
		await updateCompareSplitUrl();
		expect(params.has('compare_split')).toBe(false);
	});
});

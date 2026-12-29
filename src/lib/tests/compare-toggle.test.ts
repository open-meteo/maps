import { get } from 'svelte/store';

import { describe, expect, it } from 'vitest';

import { compareDomain, toggleCompare } from '#lib/stores/compare.js';

import { DEFAULT_COMPARE_DOMAIN, FALLBACK_COMPARE_DOMAIN } from '#lib/constants.js';

describe('toggleCompare', () => {
	it('compares with the default domain and stops on the next press', () => {
		compareDomain.set(null);
		toggleCompare('dwd_icon');
		expect(get(compareDomain)).toBe(DEFAULT_COMPARE_DOMAIN);
		toggleCompare('dwd_icon');
		expect(get(compareDomain)).toBeNull();
	});

	it('takes the fallback where the default is the domain on the map', () => {
		compareDomain.set(null);
		toggleCompare(DEFAULT_COMPARE_DOMAIN);
		expect(get(compareDomain)).toBe(FALLBACK_COMPARE_DOMAIN);
	});
});

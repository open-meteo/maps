import { describe, expect, it } from 'vitest';

import { advectionWinds } from '#lib/advection.js';

const components = [700, 850, 300, 600].map((level) => `wind_u_component_${level}hPa`);

describe('advectionWinds', () => {
	it('carries rain with the 700 hPa flow, and the cloud layers with the flow at their height', () => {
		expect(advectionWinds('precipitation', components)?.[0]).toBe('wind_u_component_700hPa');
		expect(advectionWinds('cloud_cover_low', components)?.[0]).toBe('wind_u_component_850hPa');
		expect(advectionWinds('cloud_cover_mid', components)?.[0]).toBe('wind_u_component_600hPa');
		expect(advectionWinds('cloud_cover_high', components)?.[0]).toBe('wind_u_component_300hPa');
		expect(advectionWinds('cloud_cover', components)?.[0]).toBe('wind_u_component_700hPa');
	});

	it('takes the next level where a model lacks the first, under either name of the wind', () => {
		// ICON D2 stores no 925 or 900 hPa; UKMO stores speed and direction
		expect(advectionWinds('cloud_cover_mid', ['wind_speed_700hPa', 'wind_speed_500hPa'])).toEqual([
			'wind_speed_700hPa',
			'wind_speed_500hPa'
		]);
	});

	it('never falls back to the wind at the ground', () => {
		const surface = ['wind_u_component_10m', 'wind_u_component_100m', 'wind_speed_10m'];
		expect(advectionWinds('precipitation', surface)).toBeUndefined();
		expect(advectionWinds('precipitation', undefined)).toBeUndefined();
	});

	it('leaves fields alone that do not drift with the wind', () => {
		for (const variable of ['temperature_2m', 'pressure_msl', 'precipitation_probability']) {
			expect(advectionWinds(variable, components)).toBeUndefined();
		}
	});
});

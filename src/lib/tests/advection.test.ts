import { describe, expect, it } from 'vitest';

import { advectionWinds, stepVariables } from '#lib/advection.js';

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

describe('stepVariables', () => {
	const cloudChart = ['low', 'mid', 'high'].map((level) => ({
		variable: `cloud_cover_${level}`,
		raster: true
	}));

	it('reads every source of the chart, the primary one first', () => {
		expect(stepVariables('cloud_cover_low', cloudChart, components, false)).toEqual([
			'cloud_cover_low',
			'cloud_cover_mid',
			'cloud_cover_high'
		]);
	});

	it('adds the wind of each field that drifts', () => {
		expect(stepVariables('cloud_cover_low', cloudChart, components, true)).toEqual([
			'cloud_cover_low',
			'wind_u_component_850hPa',
			'cloud_cover_mid',
			'wind_u_component_600hPa',
			'cloud_cover_high',
			'wind_u_component_300hPa'
		]);
	});

	it('reads a wind once for the fields that share it, and none for arrows', () => {
		const sources = [
			{ variable: 'wind_u_component_10m', arrows: true },
			{ variable: 'cloud_cover', raster: true },
			{ variable: 'precipitation', raster: true }
		];
		expect(stepVariables('cloud_cover', sources, components, true)).toEqual([
			'cloud_cover',
			'wind_u_component_10m',
			'wind_u_component_700hPa',
			'precipitation'
		]);
	});

	it('leaves out a source of another domain', () => {
		const sources = [
			{ variable: 'precipitation', raster: true },
			{ variable: 'precipitation_probability', contours: true, domain: 'ncep_gefs025' }
		];
		expect(stepVariables('precipitation', sources, components, false)).toEqual(['precipitation']);
	});
});

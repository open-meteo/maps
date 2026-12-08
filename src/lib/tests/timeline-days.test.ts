import { afterEach, describe, expect, it } from 'vitest';

import { timelineDays } from '#lib/time-utils.js';

const HOUR = 3_600_000;
const QUARTER = HOUR / 4;

const hourly = (from: string, hours: number): Date[] =>
	Array.from({ length: hours }, (_, i) => new Date(Date.parse(from) + i * HOUR));

const localTime = (date: Date): string =>
	`${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;

const inTimeZone = (timeZone: string) => {
	process.env.TZ = timeZone;
};

afterEach(() => {
	delete process.env.TZ;
});

describe('timelineDays', () => {
	it('lays 24 hourly ticks on the local hours of each day', () => {
		inTimeZone('Europe/Amsterdam');
		const days = timelineDays(hourly('2026-12-08T00:00Z', 48), HOUR);
		// 01:00 local on the 8th up to 00:00 local on the 10th
		expect(days.map((day) => day.start.getDate())).toEqual([8, 9, 10]);
		expect(days.every((day) => day.ticks.length === 24)).toBe(true);
		expect(localTime(days[0].ticks[0])).toBe('00:00');
		expect(localTime(days[0].ticks[23])).toBe('23:00');
	});

	it('puts the ticks on the half hours the steps fall on in a half-hour time zone', () => {
		inTimeZone('Asia/Kolkata');
		const steps = hourly('2026-12-08T00:00Z', 24);
		const days = timelineDays(steps, HOUR);
		expect(days[0].ticks).toHaveLength(24);
		expect(localTime(days[0].ticks[0])).toBe('00:30');
		const ticks = new Set(days.flatMap((day) => day.ticks.map((tick) => tick.getTime())));
		expect(steps.every((step) => ticks.has(step.getTime()))).toBe(true);
	});

	it('keeps quarter-hourly ticks on the quarters in a 45-minute time zone', () => {
		inTimeZone('Asia/Kathmandu');
		const days = timelineDays(hourly('2026-12-08T00:00Z', 6), QUARTER);
		expect(days[0].ticks).toHaveLength(96);
		expect(localTime(days[0].ticks[0])).toBe('00:00');
	});

	it('gives the day the clocks go forward 23 ticks, none of them twice', () => {
		inTimeZone('Europe/Amsterdam');
		// 29 March 2026: 02:00 becomes 03:00
		const [day] = timelineDays(hourly('2026-03-29T05:00Z', 3), HOUR);
		expect(day.ticks).toHaveLength(23);
		expect(new Set(day.ticks.map((tick) => tick.getTime())).size).toBe(23);
		expect(day.ticks.map(localTime).slice(0, 4)).toEqual(['00:00', '01:00', '03:00', '04:00']);
	});

	it('gives the day the clocks go back 25 ticks, with both hours of the repeated one', () => {
		inTimeZone('Europe/Amsterdam');
		// 25 October 2026: 03:00 becomes 02:00
		const steps = hourly('2026-10-24T22:00Z', 25);
		const [day] = timelineDays(steps, HOUR);
		expect(day.ticks).toHaveLength(25);
		expect(day.ticks.map(localTime).slice(1, 5)).toEqual(['01:00', '02:00', '02:00', '03:00']);
		const ticks = new Set(day.ticks.map((tick) => tick.getTime()));
		expect(steps.every((step) => ticks.has(step.getTime()))).toBe(true);
	});

	it('keeps days of the same date in different months apart', () => {
		inTimeZone('Europe/Amsterdam');
		const firsts = ['2026-12-01T00:00Z', '2027-01-01T00:00Z', '2027-02-01T00:00Z'];
		const days = timelineDays(
			firsts.map((first) => new Date(first)),
			HOUR
		);
		expect(days.map((day) => day.start.getMonth())).toEqual([11, 0, 1]);
	});

	it('has no days without steps', () => {
		expect(timelineDays(undefined, HOUR)).toEqual([]);
		expect(timelineDays([], HOUR)).toEqual([]);
	});
});

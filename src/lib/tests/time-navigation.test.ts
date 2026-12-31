import { get } from 'svelte/store';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { DomainMetaDataJson } from '@openmeteo/weather-map-layer';

vi.mock('$app/env', () => ({ browser: false }));
vi.mock('$app/navigation', () => ({ goto: vi.fn() }));
vi.mock('svelte-sonner', () => ({ toast: { warning: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock('#lib/layers.js', () => ({
	changeOMfileURL: vi.fn(),
	holdRastersBetween: vi.fn(() => false),
	releaseRasterHold: vi.fn(),
	setRasterFadeMs: vi.fn()
}));
vi.mock('#lib/url.js', () => ({ updateUrl: vi.fn() }));
vi.mock('#lib/metadata.js', () => ({ tryGetMetaData: vi.fn() }));

const HOUR = 3_600_000;
const LATEST = Date.parse('2026-12-08T12:00:00Z');

/** Metadata of a run with `count` steps every `stepHours`, the first `leadHours` after the run. */
const meta = (run: number, count = 48, stepHours = 1, leadHours = 0): DomainMetaDataJson => ({
	completed: true,
	last_modified_time: new Date(run).toISOString(),
	reference_time: new Date(run).toISOString(),
	valid_times: Array.from({ length: count }, (_, i) =>
		new Date(run + (leadHours + i * stepHours) * HOUR).toISOString()
	),
	variables: ['temperature_2m']
});

/** The stores as the page leaves them once a domain has loaded its latest run. */
const load = async () => {
	vi.resetModules();
	const stores = await import('#lib/stores/time.js');
	const { domain } = await import('#lib/stores/variables.js');
	const navigation = await import('#lib/time-navigation.js');
	const { tryGetMetaData } = await import('#lib/metadata.js');
	stores.latest.set(meta(LATEST));
	stores.metaJson.set(meta(LATEST));
	stores.modelRun.set(new Date(LATEST));
	stores.modelRunLocked.set(false);
	stores.time.set(new Date(LATEST + 3 * HOUR));
	return { ...stores, ...navigation, domain, tryGetMetaData: vi.mocked(tryGetMetaData) };
};

beforeEach(() => {
	vi.useFakeTimers({ now: LATEST + 4 * HOUR, toFake: ['Date'] });
});

describe('selectModelRun', () => {
	it('leaves a run alone whose metadata arrives after a newer selection', async () => {
		const { selectModelRun, modelRun, metaJson, tryGetMetaData } = await load();
		const older = LATEST - 12 * HOUR;
		const newer = LATEST - 6 * HOUR;
		let finishOlder!: (value: DomainMetaDataJson) => void;
		tryGetMetaData
			.mockReturnValueOnce(new Promise((resolve) => (finishOlder = resolve)))
			.mockResolvedValueOnce(meta(newer));

		const first = selectModelRun(new Date(older));
		await selectModelRun(new Date(newer));
		finishOlder(meta(older));
		await first;

		expect(get(modelRun)).toEqual(new Date(newer));
		expect(get(metaJson)?.reference_time).toBe(new Date(newer).toISOString());
	});

	it('moves a time before the run onto its first step, not onto its reference time', async () => {
		const { selectModelRun, time, modelRunLocked, tryGetMetaData } = await load();
		const run = LATEST - 6 * HOUR;
		time.set(new Date(run - 24 * HOUR));
		// The first step of this run is an hour after its reference time
		tryGetMetaData.mockResolvedValueOnce(meta(run, 48, 1, 1));

		await selectModelRun(new Date(run));

		expect(get(modelRunLocked)).toBe(true);
		expect(get(time)).toEqual(new Date(run + HOUR));
	});

	it('puts the selection back when the metadata of the run cannot be loaded', async () => {
		const { selectModelRun, modelRun, modelRunLocked, tryGetMetaData } = await load();
		tryGetMetaData.mockResolvedValueOnce(undefined);

		await selectModelRun(new Date(LATEST - 6 * HOUR));

		expect(get(modelRun)).toEqual(new Date(LATEST));
		expect(get(modelRunLocked)).toBe(false);
	});
});

describe('stepBlendMs', () => {
	it('keeps the usual blend for a step on its own', async () => {
		const { stepBlendMs } = await load();
		expect(stepBlendMs(Infinity)).toBe(250);
		expect(stepBlendMs(1000)).toBe(250);
	});

	it('ends before the next step when steps follow each other quickly', async () => {
		const { stepBlendMs } = await load();
		// the pace of a held arrow key
		expect(stepBlendMs(150)).toBe(120);
		expect(stepBlendMs(200)).toBe(160);
		for (const sinceLast of [150, 180, 220, 300]) {
			expect(stepBlendMs(sinceLast)).toBeLessThan(sinceLast);
		}
	});

	it('is never shorter than the blend of a scrub', async () => {
		const { stepBlendMs } = await load();
		expect(stepBlendMs(20)).toBe(120);
	});
});

describe('selectTime', () => {
	it('gives quick steps a blend that ends before the next one', async () => {
		const { selectTime } = await load();
		const { setRasterFadeMs } = await import('#lib/layers.js');
		const fade = vi.mocked(setRasterFadeMs);
		const now = vi.spyOn(performance, 'now');

		now.mockReturnValue(10_000);
		await selectTime(new Date(LATEST + 4 * HOUR));
		expect(fade).toHaveBeenLastCalledWith(250);
		now.mockReturnValue(10_150);
		await selectTime(new Date(LATEST + 5 * HOUR));
		expect(fade).toHaveBeenLastCalledWith(120);
		now.mockReturnValue(12_000);
		await selectTime(new Date(LATEST + 6 * HOUR));
		expect(fade).toHaveBeenLastCalledWith(250);
		now.mockRestore();
	});

	it('keeps a locked run from being left', async () => {
		const { selectTime, time, modelRunLocked } = await load();
		modelRunLocked.set(true);

		expect(await selectTime(new Date(LATEST - HOUR))).toBe(false);
		expect(await selectTime(new Date(LATEST + 100 * HOUR))).toBe(false);
		expect(get(time)).toEqual(new Date(LATEST + 3 * HOUR));
		expect(await selectTime(new Date(LATEST + 5 * HOUR))).toBe(true);
		expect(get(time)).toEqual(new Date(LATEST + 5 * HOUR));
	});

	it('follows a time before the run into an earlier run, onto one of its steps', async () => {
		const { selectTime, time, modelRun, metaJson, domain, tryGetMetaData } = await load();
		domain.set('ncep_gfs025');
		// The earlier run only has a step every three hours
		tryGetMetaData.mockResolvedValueOnce(meta(LATEST - 6 * HOUR, 16, 3));

		await selectTime(new Date(LATEST - HOUR));

		expect(get(modelRun)).toEqual(new Date(LATEST - 6 * HOUR));
		expect(get(metaJson)?.reference_time).toBe(new Date(LATEST - 6 * HOUR).toISOString());
		// 11:00 is no step of that run: the nearest one is 12:00
		expect(get(time)).toEqual(new Date(LATEST));
	});
});

describe('an archive domain', () => {
	it('follows a time years back into the run of that day', async () => {
		const { selectTime, time, modelRun, domain, tryGetMetaData } = await load();
		domain.set('ncep_gfs025_archive');
		const run = Date.parse('2023-05-01T00:00:00Z');
		tryGetMetaData.mockResolvedValueOnce(meta(run));

		await selectTime(new Date(run + 3 * HOUR));

		expect(get(modelRun)).toEqual(new Date(run));
		expect(get(time)).toEqual(new Date(run + 3 * HOUR));
	});

	it('does not go back past the start of the archive', async () => {
		const { selectTime, time, domain, tryGetMetaData } = await load();
		domain.set('ncep_gfs025_archive');
		const start = Date.parse('2021-01-01T00:00:00Z');
		tryGetMetaData.mockResolvedValueOnce(meta(start));

		await selectTime(new Date('2019-06-01T00:00:00Z'));

		expect(get(time)).toEqual(new Date(start));
	});

	it('leaves the week of runs on a domain of the data server', async () => {
		const { timeBounds, domain } = await load();
		domain.set('ncep_gfs025');
		expect(get(timeBounds).earliest).toEqual(new Date(LATEST + 4 * HOUR - 7 * 24 * HOUR));
		domain.set('ncep_gfs025_archive');
		expect(get(timeBounds).earliest).toEqual(new Date('2021-01-01T00:00:00Z'));
	});
});

describe('stepping', () => {
	it('steps along the run and stops at the end of the latest one', async () => {
		const { stepTime, time } = await load();
		stepTime(1);
		expect(get(time)).toEqual(new Date(LATEST + 4 * HOUR));
		stepTime(-1);
		stepTime(-1);
		expect(get(time)).toEqual(new Date(LATEST + 2 * HOUR));

		time.set(new Date(LATEST + 47 * HOUR));
		stepTime(1);
		expect(get(time)).toEqual(new Date(LATEST + 47 * HOUR));
	});

	it('steps a day onto the nearest step of the run', async () => {
		const { stepDay, time } = await load();
		stepDay(1);
		expect(get(time)).toEqual(new Date(LATEST + 27 * HOUR));
		stepDay(-1);
		stepDay(-1);
		// A day before 15:00 is before the run: its first step is the nearest
		expect(get(time)).toEqual(new Date(LATEST));
	});
});

describe('selectDateTime', () => {
	it('takes the step of the loaded run nearest to a time within it', async () => {
		const { selectDateTime, time, modelRun } = await load();

		await selectDateTime(new Date(LATEST + 5.3 * HOUR));

		expect(get(time)).toEqual(new Date(LATEST + 5 * HOUR));
		expect(get(modelRun)).toEqual(new Date(LATEST));
	});

	it('follows a time before the run into the run that holds it', async () => {
		const { selectDateTime, time, modelRun, domain, tryGetMetaData } = await load();
		domain.set('ncep_gfs025');
		const earlier = LATEST - 6 * HOUR;
		tryGetMetaData.mockResolvedValueOnce(meta(earlier));

		await selectDateTime(new Date(LATEST - 2.4 * HOUR));

		expect(get(modelRun)).toEqual(new Date(earlier));
		expect(get(time)).toEqual(new Date(LATEST - 3 * HOUR));
	});
});

describe('scrubbing', () => {
	it('moves the blend on every frame, the selected time at its own pace and the URL at the end', async () => {
		vi.useFakeTimers({
			now: LATEST + 4 * HOUR,
			toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout']
		});
		const { beginScrub, scrubTo, endScrub, time } = await load();
		const { holdRastersBetween } = await import('#lib/layers.js');
		const { updateUrl } = await import('#lib/url.js');
		vi.mocked(holdRastersBetween).mockReturnValue(true);
		const residency = new Map(
			Array.from({ length: 48 }, (_, i) => [LATEST + i * HOUR, 'vram' as const])
		);

		beginScrub();
		// Three frames, each one pair of steps further
		for (const hour of [4.8, 5.8, 6.8]) {
			scrubTo(LATEST + hour * HOUR, new Date(LATEST + Math.round(hour) * HOUR), residency);
			vi.advanceTimersByTime(16);
		}

		expect(holdRastersBetween).toHaveBeenCalledTimes(3);
		expect(get(time)).toEqual(new Date(LATEST + 5 * HOUR));
		// A pointer that rests still gets the time it stopped at
		vi.advanceTimersByTime(120);
		expect(get(time)).toEqual(new Date(LATEST + 7 * HOUR));
		expect(updateUrl).not.toHaveBeenCalled();

		endScrub();
		expect(updateUrl).toHaveBeenCalledTimes(1);
		expect(updateUrl).toHaveBeenCalledWith('time', '2026-12-08T1900');
	});
});

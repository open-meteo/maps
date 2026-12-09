import { afterEach, describe, expect, it, vi } from 'vitest';

import {
	ARCHIVE_DOMAINS,
	archiveCycles,
	archiveDomain,
	archiveForecastHours,
	archiveIndexUrl,
	archiveMetaData,
	archiveStart,
	forecastHour
} from '#lib/archive.js';
import { dataFileQuery, dataFileUrl } from '#lib/data-url.js';
import { BASE_URI } from '#lib/helpers.js';

const gfs025 = archiveDomain('ncep_gfs025_archive')!;
const gfs013 = archiveDomain('ncep_gfs013_archive')!;
const ifs025 = archiveDomain('ecmwf_ifs025_archive')!;

const PORTAL = 'https://data.ecmwf.int/forecasts';
const MIRROR = 'https://ecmwf-forecasts.s3.eu-central-1.amazonaws.com';

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe('archiveIndexUrl', () => {
	it('names the pressure product inside the atmos directory of a recent cycle', () => {
		expect(archiveIndexUrl(gfs025, new Date('2026-10-27T00:00:00Z'), 3)).toBe(
			'https://noaa-gfs-bdp-pds.s3.amazonaws.com/gfs.20261027/00/atmos/gfs.t00z.pgrb2.0p25.f003.idx'
		);
	});

	it('names the surface flux product with its grib2 suffix', () => {
		expect(archiveIndexUrl(gfs013, new Date('2026-10-27T18:00:00Z'), 120)).toBe(
			'https://noaa-gfs-bdp-pds.s3.amazonaws.com/gfs.20261027/18/atmos/gfs.t18z.sfluxgrbf120.grib2.idx'
		);
	});

	it('leaves out the atmos directory for cycles before GFS v16', () => {
		expect(archiveIndexUrl(gfs025, new Date('2021-03-22T06:00:00Z'), 0)).toBe(
			'https://noaa-gfs-bdp-pds.s3.amazonaws.com/gfs.20210322/06/gfs.t06z.pgrb2.0p25.f000.idx'
		);
		expect(archiveIndexUrl(gfs025, new Date('2021-03-22T12:00:00Z'), 0)).toContain('/12/atmos/');
	});
});

describe('archiveIndexUrl of the ECMWF archive', () => {
	it('names the step by run time and unpadded forecast hour', () => {
		expect(archiveIndexUrl(ifs025, new Date('2026-10-27T00:00:00Z'), 3)).toBe(
			`${MIRROR}/20261027/00z/ifs/0p25/oper/20261027000000-3h-oper-fc.index`
		);
		expect(archiveIndexUrl(ifs025, new Date('2026-10-27T12:00:00Z'), 150)).toBe(
			`${MIRROR}/20261027/12z/ifs/0p25/oper/20261027120000-150h-oper-fc.index`
		);
	});

	it('names the 06 and 18 UTC runs by the scda stream until May 2026', () => {
		expect(archiveIndexUrl(ifs025, new Date('2026-05-11T18:00:00Z'), 0)).toBe(
			`${MIRROR}/20260511/18z/ifs/0p25/scda/20260511180000-0h-scda-fc.index`
		);
		expect(archiveIndexUrl(ifs025, new Date('2026-05-11T12:00:00Z'), 0)).toContain('/oper/');
		expect(archiveIndexUrl(ifs025, new Date('2026-05-12T06:00:00Z'), 0)).toBe(
			`${MIRROR}/20260512/06z/ifs/0p25/oper/20260512060000-0h-oper-fc.index`
		);
	});

	it('reads the runs of today and the two days before from the portal', () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date('2026-12-09T16:00:00Z'));
		const path = (day: string) =>
			`/202612${day}/00z/ifs/0p25/oper/202612${day}000000-3h-oper-fc.index`;
		expect(archiveIndexUrl(ifs025, new Date('2026-12-09T00:00:00Z'), 3)).toBe(PORTAL + path('09'));
		expect(archiveIndexUrl(ifs025, new Date('2026-12-07T00:00:00Z'), 3)).toBe(PORTAL + path('07'));
		expect(archiveIndexUrl(ifs025, new Date('2026-12-06T18:00:00Z'), 3)).toContain(MIRROR);
	});
});

describe('the ECMWF archive listing', () => {
	const xml = (body: string) =>
		`<?xml version="1.0" encoding="UTF-8"?><ListBucketResult>${body}</ListBucketResult>`;
	const serve = (answers: Record<string, string>) => {
		const requested: string[] = [];
		vi.stubGlobal(
			'DOMParser',
			class {
				// Enough of a parser for a listing: the text of every Key or Prefix element
				parseFromString(text: string) {
					return {
						querySelectorAll: (selector: string) => {
							const [parent, tag] = selector.split(' > ');
							const blocks = text.match(new RegExp(`<${parent}>.*?</${parent}>`, 'g')) ?? [];
							return blocks.flatMap((block) =>
								Array.from(block.matchAll(new RegExp(`<${tag}>(.*?)</${tag}>`, 'g')), (match) => ({
									textContent: match[1]
								}))
							);
						}
					};
				}
			}
		);
		vi.stubGlobal(
			'fetch',
			vi.fn(async (input: URL | string) => {
				const url = decodeURIComponent(String(input));
				requested.push(url);
				const key = Object.keys(answers).find((candidate) => url.endsWith(candidate));
				return key ? new Response(answers[key]) : new Response('missing', { status: 404 });
			})
		);
		return requested;
	};
	const run = new Date('2026-10-27T06:00:00Z');
	const key = (name: string) =>
		`<Contents><Key>20261027/06z/ifs/0p25/oper/${name}</Key></Contents>`;

	it('finds the cycles of a day in the mirror', async () => {
		const requested = serve({
			'prefix=20261027/&delimiter=/': xml(
				'<CommonPrefixes><Prefix>20261027/00z/</Prefix></CommonPrefixes>' +
					'<CommonPrefixes><Prefix>20261027/06z/</Prefix></CommonPrefixes>'
			)
		});

		expect(await archiveCycles(ifs025, new Date('2026-10-27T15:00:00Z'))).toEqual([
			new Date('2026-10-27T00:00:00Z'),
			run
		]);
		expect(requested[0]).toContain(MIRROR);
	});

	it('finds the forecast hours of a run from its index files', async () => {
		serve({
			'prefix=20261027/06z/ifs/0p25/oper/': xml(
				key('20261027060000-0h-oper-fc.grib2') +
					key('20261027060000-0h-oper-fc.index') +
					key('20261027060000-144h-oper-fc.index') +
					key('20261027060000-3h-oper-fc.index')
			)
		});

		expect(await archiveForecastHours(ifs025, run)).toEqual([0, 3, 144]);
	});

	it('asks again when the mirror throttles, and gives up on the third answer', async () => {
		const listing = xml(key('20261027060000-0h-oper-fc.index'));
		// A throttling answer has no CORS headers, so a browser rejects the request instead
		const answers = [503, 'rejected', 200, 503, 503, 503, 404];
		const fetched = vi.fn(async () => {
			const answer = answers.shift()!;
			if (answer === 'rejected') throw new TypeError('NetworkError');
			return new Response(answer === 200 ? listing : 'Slow Down', { status: answer as number });
		});
		serve({});
		vi.stubGlobal('fetch', fetched);

		expect(await archiveForecastHours(ifs025, run)).toEqual([0]);
		expect(fetched).toHaveBeenCalledTimes(3);
		await expect(archiveForecastHours(ifs025, run)).rejects.toThrow('HTTP 503');
		expect(fetched).toHaveBeenCalledTimes(6);
		// A client error is final
		await expect(archiveForecastHours(ifs025, run)).rejects.toThrow('HTTP 404');
		expect(fetched).toHaveBeenCalledTimes(7);
	});

	it('builds the run metadata, with the variables of the first step past the analysis', async () => {
		const line = (fields: object) => JSON.stringify({ step: '3', ...fields });
		const requested = serve({
			'prefix=20261027/06z/ifs/0p25/oper/': xml(
				key('20261027060000-0h-oper-fc.index') + key('20261027060000-3h-oper-fc.index')
			),
			'20261027060000-3h-oper-fc.index': [
				line({ levtype: 'sfc', param: '2t', _offset: 0, _length: 10 }),
				line({ levtype: 'pl', levelist: '850', param: 't', _offset: 10, _length: 10 })
			].join('\n')
		});

		const meta = await archiveMetaData(ifs025, run);

		expect(meta.reference_time).toBe('2026-10-27T06:00:00.000Z');
		expect(meta.valid_times).toEqual(['2026-10-27T06:00:00.000Z', '2026-10-27T09:00:00.000Z']);
		expect(meta.variables).toEqual(['temperature_2m', 'temperature_850hPa']);
		expect(meta.completed).toBe(true);
		expect(requested[1]).toBe(archiveIndexUrl(ifs025, run, 3));
	});
});

describe('forecastHour', () => {
	it('is the lead time in whole hours', () => {
		const run = new Date('2026-10-27T00:00:00Z');
		expect(forecastHour(run, new Date('2026-10-27T00:00:00Z'))).toBe(0);
		expect(forecastHour(run, new Date('2026-11-12T00:00:00Z'))).toBe(384);
	});
});

describe('dataFileUrl', () => {
	const run = new Date('2026-10-27T06:00:00Z');
	const time = new Date('2026-10-28T09:00:00Z');

	it('is the data server file for a served domain, with the plain query start', () => {
		expect(dataFileUrl('dwd_icon', run, time)).toBe(
			`${BASE_URI}/dwd_icon/2026/10/27/0600Z/2026-10-28T0900.om`
		);
		expect(dataFileQuery('dwd_icon')).toBe('?');
	});

	it('is the inventory of the archived step for an archive domain, which names its domain', () => {
		expect(dataFileUrl('ncep_gfs025_archive', run, time)).toBe(archiveIndexUrl(gfs025, run, 27));
		expect(dataFileQuery('ncep_gfs025_archive')).toBe('?domain=ncep_gfs025_archive&');
		expect(dataFileUrl('ecmwf_ifs025_archive', run, time)).toBe(archiveIndexUrl(ifs025, run, 27));
		expect(dataFileQuery('ecmwf_ifs025_archive')).toBe('?domain=ecmwf_ifs025_archive&');
	});
});

describe('ARCHIVE_DOMAINS', () => {
	it('run on the grids of the served domains of the same products', () => {
		expect(ARCHIVE_DOMAINS.map(({ grid }) => grid.nx)).toEqual([1440, 3072, 1440]);
	});

	it('start with the first run their source holds', () => {
		expect(archiveStart(gfs025)).toEqual(new Date('2021-01-01T00:00:00Z'));
		expect(archiveStart(ifs025)).toEqual(new Date('2024-03-01T00:00:00Z'));
	});
});

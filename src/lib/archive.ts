/**
 * Forecast archives read straight from their publishers: GRIB2 files with an
 * index of their messages, which the layer reads through the om protocol.
 * NOAA's GFS on AWS Open Data has every run since 2021 with `.idx`
 * inventories, ECMWF's open data every IFS run since March 2024 with `.index`
 * files. Neither has run metadata of its own, so runs and their forecast
 * hours are discovered by listing the bucket, and the variable list comes
 * from a time step's index.
 */
import {
	type Domain,
	type DomainMetaDataJson,
	domainOptions,
	ecmwfStoredVariables,
	gfsStoredVariables,
	parseEcmwfIndex,
	parseGribIndex
} from '@openmeteo/weather-map-layer';

import { MILLISECONDS_PER_DAY, MILLISECONDS_PER_HOUR } from './constants';
import { pad } from './helpers';

export interface ArchiveDomain extends Domain {
	archive: {
		/**
		 * File family within a cycle: GFS's 0.25° pressure product or its
		 * native-grid surface fluxes, or ECMWF's 0.25° IFS forecast.
		 */
		product: 'pgrb2.0p25' | 'sfluxgrbf' | 'ifs.0p25';
	};
}

/** What differs between the archives: where the runs are and how their files are named. */
interface ArchiveSource {
	/** The first run the source holds. */
	start: Date;
	/** The S3 bucket whose listing tells the cycles of a day and the forecast hours of a run. */
	bucket: string;
	/** Key prefix of a UTC day, and the cycle hour in the prefix of one of its cycles. */
	dayPrefix(day: Date): string;
	cycle: RegExp;
	/** Key prefix of a run's time steps, and the forecast hour in the key of a step's index. */
	stepPrefix(archive: ArchiveDomain, run: Date): string;
	step(archive: ArchiveDomain): RegExp;
	indexUrl(archive: ArchiveDomain, run: Date, forecastHour: number): string;
	/** Whether a run with these forecast hours has all it will get. */
	completed(run: Date, hours: number[]): boolean;
	/** The Open-Meteo variable names an index holds. */
	variables(index: string): Set<string>;
}

const GFS_BUCKET = 'https://noaa-gfs-bdp-pds.s3.amazonaws.com';

/** From this cycle on (GFS v16) the files sit in an `atmos/` directory. */
const ATMOS_LAYOUT_SINCE = Date.UTC(2021, 2, 22, 12);
/** The highest forecast hour of a finished GFS run. */
const GFS_FINAL_FORECAST_HOUR = 384;

/** ECMWF's own portal, which keeps the runs of four days. */
const ECMWF_PORTAL = 'https://data.ecmwf.int/forecasts';
/** Its mirror on AWS Open Data, which keeps every run in the same layout. */
const ECMWF_MIRROR = 'https://ecmwf-forecasts.s3.eu-central-1.amazonaws.com';
/**
 * Runs of today and the two days before are read from the portal, older ones
 * from the mirror: the mirror throttles downloads, the portal has no history.
 */
const ECMWF_PORTAL_DAYS = 3;
/** Until this day the 06 and 18 UTC runs were published as the `scda` stream. */
const ECMWF_OPER_AT_EVERY_CYCLE_SINCE = Date.UTC(2026, 4, 12);

const gridOf = (value: string) => {
	const domain = domainOptions.find((option) => option.value === value);
	if (!domain) throw new Error(`Unknown base domain ${value}`);
	return domain.grid;
};

/** Archive entries, on the grids of the domains the data server serves for the same products. */
export const ARCHIVE_DOMAINS: ArchiveDomain[] = [
	{
		value: 'ncep_gfs025_archive',
		label: 'GFS Global 0.25° Archive (since 2021)',
		grid: gridOf('ncep_gfs025'),
		time_interval: 'hourly',
		model_interval: '6_hourly',
		archive: { product: 'pgrb2.0p25' }
	},
	{
		value: 'ncep_gfs013_archive',
		label: 'GFS Global 0.13° Archive (since 2021)',
		grid: gridOf('ncep_gfs013'),
		time_interval: 'hourly',
		model_interval: '6_hourly',
		archive: { product: 'sfluxgrbf' }
	},
	{
		value: 'ecmwf_ifs025_archive',
		label: 'ECMWF IFS 0.25° Archive (since 2024)',
		grid: gridOf('ecmwf_ifs025'),
		time_interval: '3_hourly',
		model_interval: '6_hourly',
		archive: { product: 'ifs.0p25' }
	}
];

export const archiveDomain = (value: string): ArchiveDomain | undefined =>
	ARCHIVE_DOMAINS.find((domain) => domain.value === value);

const yyyymmdd = (run: Date) =>
	`${run.getUTCFullYear()}${pad(run.getUTCMonth() + 1)}${pad(run.getUTCDate())}`;

/** The key prefix of a cycle's files. */
const cyclePrefix = (run: Date) =>
	`gfs.${yyyymmdd(run)}/${pad(run.getUTCHours())}/${run.getTime() >= ATMOS_LAYOUT_SINCE ? 'atmos/' : ''}`;

/** A time step's file name, without the forecast hour when `hour` is undefined (a listing prefix). */
const fileName = (archive: ArchiveDomain, run: Date, hour?: number) => {
	const hh = pad(run.getUTCHours());
	const fff = hour === undefined ? '' : String(hour).padStart(3, '0');
	return archive.archive.product === 'sfluxgrbf'
		? `gfs.t${hh}z.sfluxgrbf${fff}${hour === undefined ? '' : '.grib2'}`
		: `gfs.t${hh}z.pgrb2.0p25.f${fff}`;
};

const gfs: ArchiveSource = {
	start: new Date(Date.UTC(2021, 0, 1)),
	bucket: GFS_BUCKET,
	dayPrefix: (day) => `gfs.${yyyymmdd(day)}/`,
	cycle: /\/(\d\d)\/$/,
	stepPrefix: (archive, run) => `${cyclePrefix(run)}${fileName(archive, run)}`,
	step: (archive) =>
		archive.archive.product === 'sfluxgrbf' ? /sfluxgrbf(\d{3})\.grib2\.idx$/ : /\.f(\d{3})\.idx$/,
	indexUrl: (archive, run, hour) =>
		`${GFS_BUCKET}/${cyclePrefix(run)}${fileName(archive, run, hour)}.idx`,
	completed: (_run, hours) => hours.includes(GFS_FINAL_FORECAST_HOUR),
	variables: (index) => gfsStoredVariables(parseGribIndex(index))
};

/** The stream a run's deterministic forecast is published as. */
const ecmwfStream = (run: Date) =>
	run.getUTCHours() % 12 === 0 || run.getTime() >= ECMWF_OPER_AT_EVERY_CYCLE_SINCE
		? 'oper'
		: 'scda';

/** The key prefix of a run's 0.25° forecast files. */
const ecmwfRunPrefix = (run: Date) =>
	`${yyyymmdd(run)}/${pad(run.getUTCHours())}z/ifs/0p25/${ecmwfStream(run)}/`;

const ecmwfHost = (run: Date) => {
	const today = new Date();
	const firstPortalDay = Date.UTC(
		today.getUTCFullYear(),
		today.getUTCMonth(),
		today.getUTCDate() - (ECMWF_PORTAL_DAYS - 1)
	);
	return run.getTime() >= firstPortalDay ? ECMWF_PORTAL : ECMWF_MIRROR;
};

const ecmwf: ArchiveSource = {
	// The first day in the layout of today; the 0.4° files before it are not read
	start: new Date(Date.UTC(2024, 2, 1)),
	bucket: ECMWF_MIRROR,
	dayPrefix: (day) => `${yyyymmdd(day)}/`,
	cycle: /\/(\d\d)z\/$/,
	stepPrefix: (_archive, run) => ecmwfRunPrefix(run),
	step: () => /-(\d+)h-\w+-fc\.index$/,
	indexUrl: (_archive, run, hour) =>
		`${ecmwfHost(run)}/${ecmwfRunPrefix(run)}` +
		`${yyyymmdd(run)}${pad(run.getUTCHours())}0000-${hour}h-${ecmwfStream(run)}-fc.index`,
	// The forecast length grew over the years, so no hour marks the end of
	// every run; a day after its start a run has long been published
	completed: (run) => Date.now() - run.getTime() > MILLISECONDS_PER_DAY,
	variables: (index) => ecmwfStoredVariables(parseEcmwfIndex(index))
};

const sourceOf = (archive: ArchiveDomain): ArchiveSource =>
	archive.archive.product === 'ifs.0p25' ? ecmwf : gfs;

/** The first run an archive holds. */
export const archiveStart = (archive: ArchiveDomain): Date => sourceOf(archive).start;

/** The index URL of one time step; the om protocol reads the GRIB file next to it. */
export const archiveIndexUrl = (archive: ArchiveDomain, run: Date, forecastHour: number): string =>
	sourceOf(archive).indexUrl(archive, run, forecastHour);

/** Lead time of `time` in the run, the forecast hour the file is named by. */
export const forecastHour = (run: Date, time: Date): number =>
	Math.round((time.getTime() - run.getTime()) / MILLISECONDS_PER_HOUR);

const FETCH_ATTEMPTS = 3;

/**
 * `fetch` that asks again after a server error, as the layer's reader does:
 * ECMWF's mirror answers part of its requests with `503 Slow Down`. Those
 * answers carry no CORS headers, so the browser reports them as a failed
 * request, which is tried again too.
 */
const fetchOk = async (url: URL | string): Promise<Response> => {
	for (let attempt = 1; ; attempt++) {
		const response = await fetch(url).catch(() => undefined);
		if (response?.ok) return response;
		if ((response && response.status < 500) || attempt === FETCH_ATTEMPTS) {
			throw new Error(response ? `HTTP ${response.status}` : 'request failed');
		}
	}
};

interface Listing {
	keys: string[];
	prefixes: string[];
}

/** One page of a bucket listing (ListObjectsV2); a cycle's files fit in it. */
const list = async (bucket: string, prefix: string, delimiter?: string): Promise<Listing> => {
	const url = new URL(bucket);
	url.searchParams.set('list-type', '2');
	url.searchParams.set('prefix', prefix);
	if (delimiter) url.searchParams.set('delimiter', delimiter);
	const response = await fetchOk(url);
	const xml = new DOMParser().parseFromString(await response.text(), 'application/xml');
	const texts = (selector: string) =>
		Array.from(xml.querySelectorAll(selector), (node) => node.textContent ?? '');
	return { keys: texts('Contents > Key'), prefixes: texts('CommonPrefixes > Prefix') };
};

/** The cycles of one UTC day, oldest first. */
export const archiveCycles = async (archive: ArchiveDomain, day: Date): Promise<Date[]> => {
	const source = sourceOf(archive);
	const { prefixes } = await list(source.bucket, source.dayPrefix(day), '/');
	return prefixes
		.map((prefix) => prefix.match(source.cycle)?.[1])
		.filter((hour): hour is string => hour !== undefined)
		.map(
			(hour) =>
				new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), Number(hour)))
		);
};

/** The newest cycle with files: today's last, else yesterday's. */
export const newestArchiveRun = async (archive: ArchiveDomain): Promise<Date | undefined> => {
	const today = new Date();
	for (const daysBack of [0, 1]) {
		const day = new Date(today);
		day.setUTCDate(day.getUTCDate() - daysBack);
		const cycles = await archiveCycles(archive, day);
		if (cycles.length > 0) return cycles[cycles.length - 1];
	}
	return undefined;
};

/** The forecast hours a run has indexes for, ascending. */
export const archiveForecastHours = async (
	archive: ArchiveDomain,
	run: Date
): Promise<number[]> => {
	const source = sourceOf(archive);
	const { keys } = await list(source.bucket, source.stepPrefix(archive, run));
	const pattern = source.step(archive);
	return keys
		.map((key) => key.match(pattern)?.[1])
		.filter((hour): hour is string => hour !== undefined)
		.map(Number)
		.sort((a, b) => a - b);
};

/**
 * Run metadata in the data server's shape, so the rest of the app needs no
 * special case: valid times from the indexes present, variables from the
 * index of the first step past the analysis (which lacks the period
 * statistics), completed once the source has all of the run.
 */
export const archiveMetaData = async (
	archive: ArchiveDomain,
	run: Date
): Promise<DomainMetaDataJson> => {
	const hours = await archiveForecastHours(archive, run);
	if (hours.length === 0) throw new Error('no files for this run');
	const sample = hours.find((hour) => hour >= 3) ?? hours[hours.length - 1];
	const response = await fetchOk(archiveIndexUrl(archive, run, sample));
	const variables = Array.from(sourceOf(archive).variables(await response.text())).sort();
	return {
		reference_time: run.toISOString(),
		valid_times: hours.map((hour) =>
			new Date(run.getTime() + hour * MILLISECONDS_PER_HOUR).toISOString()
		),
		variables,
		completed: sourceOf(archive).completed(run, hours),
		last_modified_time: new Date().toISOString()
	};
};

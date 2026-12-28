import { tick } from 'svelte';
import { get } from 'svelte/store';

import {
	defaultOmProtocolSettings,
	deltaTimeHoursAt,
	domainOptions,
	variableUsesDeltaTime
} from '@openmeteo/weather-map-layer';
import { mode } from 'mode-watcher';
import { toast } from 'svelte-sonner';

import { goto } from '$app/navigation';

import {
	activeChart,
	applyPreset,
	isDefaultsPlainChart,
	setPlainVariable,
	setSources
} from '#lib/stores/chart.js';
import {
	DEFAULT_COMPARE_SPLIT,
	clampCompareSplit,
	compareDomain,
	compareSplit
} from '#lib/stores/compare.js';
import { epsMeta } from '#lib/stores/eps.js';
import { type SelectedLocation, parseCoordinates, selectedLocation } from '#lib/stores/location.js';
import { map as m } from '#lib/stores/map.js';
import {
	DEFAULT_RENDERER,
	type Preferences,
	colorBlend as cB,
	completeDefaultValues,
	interpolation as iP,
	preferences as p,
	renderer as rD,
	tileSize as tS,
	url as u
} from '#lib/stores/preferences.js';
import { modelRun as mR, modelRunLocked as mRL, metaJson, time } from '#lib/stores/time.js';
import {
	currentDomainValue,
	domain as d,
	isKnownDomain,
	variable as v
} from '#lib/stores/variables.js';
import {
	VALID_WIND_STYLES,
	type WindStyle,
	defaultVectorOptions,
	vectorOptions as vO
} from '#lib/stores/vector.js';

import { parseSources, serializeSources } from '#lib/chart-encoding.js';
import { getChartPreset } from '#lib/chart-presets.js';

import {
	CLIP_COUNTRIES_PARAM,
	parseClipCountriesParam,
	serializeClipCountriesParam
} from './clipping';
import { BASE_URI, fmtModelRun, fmtSelectedTime, hashValue } from './helpers';
import { RAIN_SNOW, precipitationInterval } from './precipitation-phase/model';
import { clippingCountryCodes } from './stores/clipping';
import { omProtocolSettings } from './stores/om-protocol-settings';
import { formatUTCDateTime, parseISOWithoutTimezone } from './time-format';
import { findTimeStep } from './time-utils';

import type { ChartSource, ChartState } from '#lib/chart-types.js';

export const updateUrl = async (
	urlParam?: string,
	newValue?: string,
	defaultValue?: string
): Promise<void> => {
	const url = get(u);
	if (!url) return;

	if (!defaultValue && urlParam && completeDefaultValues[urlParam] !== undefined) {
		defaultValue = String(completeDefaultValues[urlParam]);
	}

	if (urlParam) {
		if (newValue && newValue !== defaultValue) {
			url.searchParams.set(urlParam, newValue);
		} else {
			url.searchParams.delete(urlParam);
		}
	}

	await tick();
	let fullUrl: string;
	try {
		const map = get(m);
		if (map) {
			// The stored URL keeps the hash the page was opened with; drop it so the
			// map's current hash isn't appended after the stale one.
			url.hash = '';
			fullUrl = String(url) + map._hash.getHashString();
		} else {
			fullUrl = String(url);
		}
	} catch {
		fullUrl = String(url);
	}

	// Commas and colons are legal in query values; keep them readable
	// (the `sources` chart encoding uses both).
	fullUrl = fullUrl.replace(/%2C/gi, ',').replace(/%3A/gi, ':');

	goto(fullUrl, { shallow: true, replace: true });
};

/**
 * Write the compare divider's position to the `compare_split` param, to two
 * decimals. Left out at the middle, and while compare mode is off.
 */
export const updateCompareSplitUrl = (): Promise<void> =>
	updateUrl(
		'compare_split',
		get(compareDomain) ? String(Math.round(get(compareSplit) * 100) / 100) : undefined,
		String(DEFAULT_COMPARE_SPLIT)
	);

/** A malformed time in a link is ignored instead of failing the whole startup. */
const parseUrlTime = (raw: string | null): Date | undefined => {
	if (raw?.length !== 15) return undefined;
	try {
		return parseISOWithoutTimezone(raw);
	} catch {
		return undefined;
	}
};

export const urlParamsToPreferences = () => {
	const url = get(u);
	const preferences = get(p);
	// A copy: a fresh profile's store holds the defaults object itself
	const vectorOptions = { ...get(vO) };
	// Before the link's vector params apply, since a plain chart is built from them
	const plainChart = isDefaultsPlainChart(get(activeChart));

	const params = new URLSearchParams(url.search);

	const urlModelRun = parseUrlTime(params.get('model_run'));
	if (urlModelRun) {
		mR.set(urlModelRun);
		mRL.set(true);
	}

	const urlTime = parseUrlTime(params.get('time'));
	if (urlTime) {
		time.set(urlTime);
	}

	const syncBoolParam = (paramKey: string, prefKey: keyof Preferences, writeIfDefault: boolean) => {
		const raw = params.get(paramKey);
		if (raw !== null) {
			preferences[prefKey] = raw === 'true';
		} else if (writeIfDefault ? true : preferences[prefKey]) {
			url.searchParams.set(paramKey, String(preferences[prefKey]));
		}
	};

	syncBoolParam('globe', 'globe', false);
	syncBoolParam('terrain', 'terrain', false);
	syncBoolParam('hillshade', 'hillshade', false);
	syncBoolParam('clip_water', 'clipWater', false);

	const rendererRaw = params.get('renderer');
	if (rendererRaw === 'auto' || rendererRaw === 'gpu' || rendererRaw === 'cpu') {
		rD.set(rendererRaw);
	} else if (get(rD) !== DEFAULT_RENDERER) {
		url.searchParams.set('renderer', get(rD));
	}

	const domainParam = params.get('domain');
	const domain = domainParam && currentDomainValue(domainParam);
	if (domain && isKnownDomain(domain)) {
		d.set(domain);
		if (domain !== domainParam) url.searchParams.set('domain', domain);
	} else {
		if (domain) {
			toast('Unknown domain: ' + domain);
			url.searchParams.delete('domain');
		}
		if (get(d) !== completeDefaultValues.domain) {
			url.searchParams.set('domain', get(d));
		}
	}

	const compareParam = params.get('compare');
	const compare = compareParam && currentDomainValue(compareParam);
	const storedCompare = get(compareDomain);
	if (compare) {
		if (domainOptions.some(({ value }) => value === compare)) {
			compareDomain.set(compare);
			if (compare !== compareParam) url.searchParams.set('compare', compare);
		} else {
			toast('Unknown compare domain: ' + compare);
		}
	} else if (storedCompare) {
		url.searchParams.set('compare', storedCompare);
	}

	const split = parseFloat(params.get('compare_split') ?? '');
	if (!Number.isNaN(split)) compareSplit.set(clampCompareSplit(split));

	// Only stored here: the map does not exist yet, it opens on the location
	// (createMap) and marks it once loaded (addLocationMarker)
	const locationFromUrl = parseCoordinates(params.get('lat'), params.get('lon'));
	if (locationFromUrl) selectedLocation.set(locationFromUrl);

	const gridRaw = params.get('grid');
	if (gridRaw !== null) {
		vectorOptions.grid = gridRaw === 'true';
	} else if (vectorOptions.grid) {
		url.searchParams.set('grid', String(vectorOptions.grid));
	}

	const arrowsRaw = params.get('arrows');
	if (arrowsRaw !== null) {
		vectorOptions.arrows = arrowsRaw === 'true';
	} else if (!vectorOptions.arrows) {
		url.searchParams.set('arrows', String(vectorOptions.arrows));
	}

	const arrowStyleRaw = params.get('arrow_style');
	if (arrowStyleRaw !== null) {
		if (VALID_WIND_STYLES.includes(arrowStyleRaw as WindStyle)) {
			vectorOptions.arrowStyle = arrowStyleRaw as WindStyle;
		}
	} else if (vectorOptions.arrowStyle !== defaultVectorOptions.arrowStyle) {
		url.searchParams.set('arrow_style', vectorOptions.arrowStyle);
	}
	// The animated flow only exists on the GPU path (see renderer-settings).
	if (get(rD) === 'cpu' && vectorOptions.arrowStyle === 'particles') {
		vectorOptions.arrowStyle = 'arrow';
		url.searchParams.set('arrow_style', 'arrow');
	}

	// Contours travel in the chart's `sources` param. Older links carried them
	// as settings: those still apply, then leave the URL.
	const contoursRaw = params.get('contours');
	if (contoursRaw !== null) vectorOptions.contours = contoursRaw === 'true';
	const breakpointsRaw = params.get('interval_on_breakpoints');
	if (breakpointsRaw !== null) vectorOptions.breakpoints = breakpointsRaw === 'true';
	const intervalRaw = params.get('contour_interval') ?? params.get('interval');
	if (intervalRaw !== null && Number.isFinite(Number(intervalRaw))) {
		vectorOptions.contourInterval = Number(intervalRaw);
	}
	for (const param of ['contours', 'interval_on_breakpoints', 'contour_interval', 'interval']) {
		url.searchParams.delete(param);
	}

	const clipCountries = parseClipCountriesParam(params.get(CLIP_COUNTRIES_PARAM));
	if (clipCountries.length > 0) {
		clippingCountryCodes.set(clipCountries);
	} else {
		const currentCodes = get(clippingCountryCodes);
		const serialized = serializeClipCountriesParam(currentCodes);
		if (serialized) {
			url.searchParams.set(CLIP_COUNTRIES_PARAM, serialized);
		}
	}

	vO.set(vectorOptions);
	p.set(preferences);

	// Chart parsing precedence: explicit `sources` > `chart` preset id > legacy
	// `variable` param. Runs after the vector params above are committed since a
	// plain chart is built from those persisted defaults.
	const sourcesRaw = params.get('sources');
	const chartRaw = params.get('chart');
	const parsedSources = sourcesRaw
		? parseSources(sourcesRaw)?.map((source) =>
				source.domain ? { ...source, domain: currentDomainValue(source.domain) } : source
			)
		: undefined;
	const chartPresetFromUrl = chartRaw ? getChartPreset(chartRaw) : undefined;
	if (sourcesRaw && !parsedSources) toast('Invalid sources parameter, ignoring it.');
	if (chartRaw && !chartPresetFromUrl) toast('Unknown chart: ' + chartRaw);

	if (parsedSources) {
		setSources(parsedSources);
	} else if (chartPresetFromUrl) {
		applyPreset(chartPresetFromUrl.id);
	} else {
		const variableRaw = params.get('variable');
		if (variableRaw) {
			// Explicit variable param means plain mode, also when a custom chart
			// was persisted (its URL form is the `sources` param instead)
			setPlainVariable(variableRaw);
		} else if (plainChart && !isDefaultsPlainChart(get(activeChart))) {
			// The link's vector params changed what the plain chart is built from
			setPlainVariable(get(v));
		}
	}
	// Also when the link named no chart: a persisted one shows in the URL, so
	// it survives reloads
	setChartParams(url, get(activeChart));
};

// Hashes for the clipping/color URL params, re-derived only when the settings
// object identity changes: both are replaced wholesale on modification, and
// stringifying them per URL build ran once per source per store change. The
// default color scales never change, so their JSON is computed once.
const DEFAULT_COLOR_SCALES_JSON = JSON.stringify(defaultOmProtocolSettings.colorScales);

let cachedClippingRef: unknown;
let cachedClippingHash = '';
let cachedColorRef: unknown;
let cachedColorHash = '';
let cachedColorIsDefault = true;

/** The file a chart source is read from: a domain, one of its runs and a valid time of that run. */
export interface OmPath {
	domain: string;
	modelRun: Date;
	time: Date;
	/** The run's valid times, for the time step of rate variables. */
	validTimes?: string[];
}

/** The main map's path, undefined until its run is known. */
const currentOmPath = (): OmPath | undefined => {
	const modelRun = get(mR);
	if (!modelRun) return undefined;
	return { domain: get(d), modelRun, time: get(time), validTimes: get(metaJson)?.valid_times };
};

/**
 * Build the om:// source URL (without protocol prefix) for one chart source.
 * The path part (domain/model run/time) and the global render params are
 * shared by all sources; variable and vector flags are per source. The path
 * is the main map's unless given (the compare map reads another domain), at
 * its selected time unless `time` names another one.
 */
export const getOmUrlForSource = (
	source: ChartSource,
	path?: OmPath,
	time?: Date
): string | undefined => {
	// A path that is given is the compare map's. The EPS siblings belong to the
	// main model, so the other half leaves cross-domain sources out.
	if (path && source.domain) return undefined;
	// A cross-domain (EPS) source uses the sibling's own model run and clamps
	// the time to its own steps; unavailable until its metadata has loaded.
	const eps = source.domain ? get(epsMeta) : undefined;
	if (source.domain && eps?.domain !== source.domain) return undefined;

	path ??= currentOmPath();
	if (!path) return undefined;
	if (time) path = { ...path, time };
	const domain = eps?.domain ?? path.domain;
	const base = `${BASE_URI}/${domain}`;
	const modelRun = eps?.referenceTime ?? path.modelRun;
	let selectedTime = path.time;
	if (eps) selectedTime = (findTimeStep(selectedTime, eps.validTimes) as Date) ?? selectedTime;

	let result = `${base}/${fmtModelRun(modelRun)}/${fmtSelectedTime(selectedTime)}.om`;
	result += `?variable=${source.variable}`;
	// A rate is the stored sum over the file's time step: the layer's rule
	// needs the step length, which only the run's valid times give
	const phase = source.variable === RAIN_SNOW;
	if (phase || variableUsesDeltaTime(source.variable)) {
		const step = deltaTimeHoursAt(selectedTime, path.validTimes);
		if (phase) {
			const leadHours = (selectedTime.getTime() - modelRun.getTime()) / 3_600_000;
			result += `&delta_time_hours=${precipitationInterval(domain, leadHours, step ?? 1)}`;
		} else if (step) result += `&delta_time_hours=${step}`;
	}

	if (mode.current === 'dark') result += '&dark=true';
	if (phase) {
		if (!source.raster) result += '&phase_fill=false';
		if (source.contours) result += '&contours=true';
	} else {
		const vectorOptions = get(vO);
		if (vectorOptions.grid) result += '&grid=true';
		if (source.arrows) {
			result += '&arrows=true';
			// 'particles' is a maps-only style (the GPU particle pass); the om URL
			// grammar only knows the icon alphabets, so it falls back to arrows.
			const omArrowStyle = vectorOptions.arrowStyle === 'barb' ? 'barb' : 'arrow';
			if (omArrowStyle !== 'arrow') result += `&arrow_style=${omArrowStyle}`;
		}
		if (source.contours) {
			result += '&contours=true';
			if (source.contourInterval !== undefined) result += `&intervals=${source.contourInterval}`;
		}

		const tileSize = get(tS);
		if (tileSize !== 256) result += `&tile_size=${tileSize}`;
	}
	const interpolation = get(iP);
	if (interpolation !== 'linear') result += `&interpolation=${interpolation}`;

	if (get(cB)) result += '&color_blend=true';

	const omProtocolSettingsState = get(omProtocolSettings);
	if (
		omProtocolSettingsState.clippingOptions !== undefined &&
		omProtocolSettingsState.clippingOptions !== defaultOmProtocolSettings.clippingOptions
	) {
		if (omProtocolSettingsState.clippingOptions !== cachedClippingRef) {
			cachedClippingRef = omProtocolSettingsState.clippingOptions;
			cachedClippingHash = hashValue(JSON.stringify(omProtocolSettingsState.clippingOptions));
		}
		result += `&clipping_options_hash=${cachedClippingHash}`;
	}

	if (omProtocolSettingsState.colorScales !== undefined) {
		if (omProtocolSettingsState.colorScales !== cachedColorRef) {
			cachedColorRef = omProtocolSettingsState.colorScales;
			const colorJson = JSON.stringify(omProtocolSettingsState.colorScales);
			cachedColorIsDefault = colorJson === DEFAULT_COLOR_SCALES_JSON;
			cachedColorHash = hashValue(colorJson);
		}
		if (!cachedColorIsDefault) result += `&color_hash=${cachedColorHash}`;
	}

	return result;
};

/** Legacy single-variable URL: a plain source from the global stores. */
export const getOMUrl = (): string | undefined => {
	const vectorOptions = get(vO);
	return getOmUrlForSource({
		variable: get(v),
		raster: true,
		arrows: vectorOptions.arrows,
		contours: vectorOptions.contours,
		contourInterval:
			vectorOptions.contours && !vectorOptions.breakpoints
				? vectorOptions.contourInterval
				: undefined
	});
};

/** Write the selected location's coordinates to the URL, or drop them. */
export const syncLocationToUrl = async (location: SelectedLocation | undefined): Promise<void> => {
	const url = get(u);
	if (!url) return;

	if (location) {
		url.searchParams.set('lat', String(location.latitude));
		url.searchParams.set('lon', String(location.longitude));
	} else {
		url.searchParams.delete('lat');
		url.searchParams.delete('lon');
	}

	await updateUrl();
};

/**
 * Set the chart's URL params. A defaults-derived plain chart keeps the legacy
 * `variable` param (backward-compatible links), unless it draws contours:
 * those have no param of their own. An unmodified preset uses `chart=<id>`;
 * anything else the explicit `sources` encoding.
 */
const setChartParams = (url: URL, chart: ChartState) => {
	url.searchParams.delete('chart');
	url.searchParams.delete('sources');
	url.searchParams.delete('variable');

	if (isDefaultsPlainChart(chart) && !chart.sources[0].contours) {
		const variable = chart.sources[0].variable;
		if (variable !== completeDefaultValues.variable) {
			url.searchParams.set('variable', variable);
		}
	} else if (chart.presetId) {
		url.searchParams.set('chart', chart.presetId);
	} else {
		url.searchParams.set('sources', serializeSources(chart.sources));
	}
};

/** Write the active chart to the URL. */
export const syncChartToUrl = async (chart: ChartState): Promise<void> => {
	const url = get(u);
	if (!url) return;

	setChartParams(url, chart);
	await updateUrl();
};

// The installed app always opens on the manifest's start_url, and the map
// position and the selected place live only in the URL, so every launch would
// reset them. The app keeps the URL it was left on and reopens that instead,
// minus time and model run: a reopened app shows the current forecast.
const LAST_VIEW_KEY = 'last_view';
// `<domain> <ISO time>` of the run on screen when the app was left, so the
// reopened view can point out that its forecast comes from a newer run
const LAST_MODEL_RUN_KEY = 'last_view_model_run';

const isInstalledApp = () => matchMedia('(display-mode: standalone)').matches;

/** Hidden is the last state a closing or backgrounded app reliably reaches. */
export const saveLastView = () => {
	if (document.visibilityState !== 'hidden' || !isInstalledApp()) return;
	const url = new URL(location.href);
	url.searchParams.delete('time');
	url.searchParams.delete('model_run');
	localStorage.setItem(LAST_VIEW_KEY, url.search + url.hash);
	const modelRun = get(mR);
	if (modelRun) localStorage.setItem(LAST_MODEL_RUN_KEY, `${get(d)} ${modelRun.toISOString()}`);
};

// Set by a launch that reopened the last view, until its run info has loaded
let lastModelRun: string | undefined;

/** Only a launch on the bare start_url reopens the last view; links into the app keep theirs. */
export const restoreLastView = async () => {
	if (location.search || location.hash || !isInstalledApp()) return;
	const lastView = localStorage.getItem(LAST_VIEW_KEY);
	if (!lastView) return;
	lastModelRun = localStorage.getItem(LAST_MODEL_RUN_KEY) ?? undefined;
	await goto(new URL(lastView, location.href), { shallow: true, replace: true });
};

/** Runs once the reopened view has its run info; compares runs of the same domain only. */
export const notifyNewerModelRun = () => {
	const [domain, lastRun] = lastModelRun?.split(' ') ?? [];
	lastModelRun = undefined;
	const modelRun = get(mR);
	if (!modelRun || domain !== get(d)) return;
	const previous = new Date(lastRun);
	if (modelRun.getTime() <= previous.getTime()) return;
	toast.info(`New model run: ${formatUTCDateTime(modelRun)}Z`, {
		description: `Last time you saw the ${formatUTCDateTime(previous)}Z run.`
	});
};

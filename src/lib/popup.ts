import { get } from 'svelte/store';

import {
	GridFactory,
	LEVEL_PREFIX,
	LEVEL_UNIT_REGEX,
	createClippingTester,
	getCachedResolvedClipping,
	getCellFromLatLong,
	getColor,
	getColorScale,
	getConcreteDomainValue,
	getValueFromLatLong,
	variableOptions
} from '@openmeteo/weather-map-layer';
import * as maplibregl from 'maplibre-gl';
import { mode } from 'mode-watcher';

import {
	activeChart,
	chartSources,
	pickPrimarySource,
	sourceDrawsSomething
} from '#lib/stores/chart.js';
import { compareSplit } from '#lib/stores/compare.js';
import { map as m, popup as p, popupMode } from '#lib/stores/map.js';
import { omProtocolSettings } from '#lib/stores/om-protocol-settings.js';
import { convertValue, getDisplayUnit, unitPreferences } from '#lib/stores/units.js';
import { selectedDomain } from '#lib/stores/variables.js';

import { sourceKey } from './chart-encoding';
import { defaultArrowStyle } from './chart-styles';
import { textWhite } from './helpers';
import { getActiveOmUrls } from './layers';
import { dropPopupCells, showPopupCell } from './popup-cell';
import { classifyPhase, phaseLabels } from './precipitation-phase/model';
import { getPhasePoint, isPhaseUrl } from './precipitation-phase/protocol';
import { terraDrawActive } from './stores/clipping';
import { colorBlend, desktop, opacity, preferences } from './stores/preferences';

import type { Phase } from './precipitation-phase/model';

let el: HTMLDivElement | undefined;
let wrapperDiv: HTMLDivElement | undefined;
let contentDiv: HTMLDivElement | undefined;
let arrowSpan: HTMLSpanElement | undefined;
let arrowSvg: SVGSVGElement | undefined;
let arrowPath: SVGPathElement | undefined;
let valueSpan: HTMLSpanElement | undefined;
let unitSpan: HTMLSpanElement | undefined;
let elevationSpan: HTMLSpanElement | undefined;
let extrasDiv: HTMLDivElement | undefined;
let stemDiv: HTMLDivElement | undefined;

// The popup is a marker of the main map, which takes every gesture. While
// comparing, the compare map covers it right of the divider: there the popup
// reads the compare map's frame and its cell is outlined on that map.
interface CompareHost {
	map: maplibregl.Map;
	/** The frame the compare map shows. */
	urls: () => Map<string, string>;
}
let compareHost: CompareHost | undefined;
// The map whose frame the popup last read: the one covering its position
let popupMap: maplibregl.Map | undefined;
const activeUrls = (): Map<string, string> =>
	compareHost && popupMap === compareHost.map ? compareHost.urls() : getActiveOmUrls();

/** The map that shows at `lngLat`: the compare map right of the divider. */
const hostAt = (lngLat: maplibregl.LngLat): maplibregl.Map | undefined => {
	const main = get(m);
	if (!main || !compareHost) return main;
	const { x } = main.project(lngLat);
	return x > get(compareSplit) * main.getContainer().clientWidth ? compareHost.map : main;
};

// Cached clipping tester — recomputed only when clippingOptions reference changes.
let cachedClippingOptionsRef: unknown = undefined;
let cachedClippingTester: ((lon: number, lat: number) => boolean) | undefined;

// ── Direction arrow ─────────────────────────────────────────────────────
// A miniature of the arrows layer: same geometry (fixed head, tail growing
// with the value) and the same value-driven encoding of tail length, opacity
// and line width. The layer's steps are smoothed into continuous ramps and
// its opacity range is lifted (see ARROW_OPACITY_RANGE), so the arrow grows
// and fades gradually while the popup moves and stays readable when weak.

/** On-screen box in px. Stroke widths are converted into these units. */
const ARROW_PX = 18;
/** Viewbox units per box, i.e. `size` in the arrows-layer geometry. */
const ARROW_UNITS = 100;
/** Head half-width and depth, as fractions of `size` in `generateArrows`. */
const HEAD_HALF = 13;
const HEAD_DEPTH = 22;

/**
 * Tail length as a fraction of the box, per speed. The anchors are the steps
 * `generateArrows` uses; values in between are interpolated.
 */
const ARROW_LENGTH_ANCHORS: [speed: number, length: number][] = [
	[0, 0.5],
	[1, 0.55],
	[2, 0.6],
	[3, 0.7],
	[5, 0.75],
	[10, 0.8],
	[20, 0.85]
];

/** Alpha of an `rgb()`/`rgba()` string; 1 when it carries no alpha. */
const alphaOf = (color: string): number => {
	const parts = color.slice(color.indexOf('(') + 1, color.lastIndexOf(')')).split(',');
	return parts.length > 3 ? Number(parts[3]) : 1;
};

/** Opacity and line width per speed, from the arrows layer's own style. */
const arrowStyleAnchors = (dark: boolean): [speed: number, alpha: number, width: number][] =>
	[...defaultArrowStyle.levels]
		.sort((a, b) => a.minSpeed - b.minSpeed)
		.map((level) => [
			level.minSpeed,
			alphaOf(dark ? level.darkColor : level.lightColor),
			level.width
		]);

/**
 * Opacity the arrow is drawn at. The layer's own alpha ramp bottoms out at
 * 0.2, which disappears on a glyph this small next to bold text, so its shape
 * is kept but remapped into a range that stays readable at low values.
 */
const ARROW_OPACITY_RANGE: [min: number, max: number] = [0.4, 1];

/**
 * Line width in px, likewise remapped: the layer's 1.5–2.8 px is drawn over a
 * ~20 px arrow on the map but looks heavy on this one.
 */
const ARROW_WIDTH_RANGE: [min: number, max: number] = [1.1, 2];

/** Piecewise-linear read of an anchor table, clamped outside its range. */
const rampAt = (anchors: number[][], speed: number, column: number): number => {
	const first = anchors[0];
	if (speed <= first[0]) return first[column];
	for (let i = 1; i < anchors.length; i++) {
		const [x1] = anchors[i];
		if (speed > x1) continue;
		const [x0] = anchors[i - 1];
		const t = x1 === x0 ? 1 : (speed - x0) / (x1 - x0);
		return anchors[i - 1][column] + t * (anchors[i][column] - anchors[i - 1][column]);
	}
	return anchors[anchors.length - 1][column];
};

/**
 * Read the layer ramp at `speed` and rescale it into `range`: the arrow keeps
 * the layer's progression from weak to strong values, at its own intensity.
 */
const rescaledRamp = (
	anchors: number[][],
	speed: number,
	column: number,
	[min, max]: [number, number]
): number => {
	const values = anchors.map((anchor) => anchor[column]);
	const weakest = Math.min(...values);
	const strongest = Math.max(...values);
	const t =
		strongest === weakest ? 1 : (rampAt(anchors, speed, column) - weakest) / (strongest - weakest);
	return min + t * (max - min);
};

interface ArrowPose {
	/** Continuous (unwrapped) degrees: see `arrowAngle`. */
	angle: number;
	length: number;
	opacity: number;
	width: number;
}

// Continuous (unwrapped) arrow angle in degrees: easing toward the raw value
// would spin the long way round whenever the direction crosses 0/360.
let arrowAngle = 0;

/** Currently drawn pose, the latest sample, and the pending frame. */
let arrowPose: ArrowPose | undefined;
let arrowTarget: ArrowPose | undefined;
let arrowFrame = 0;

/** Latest sample, so the arrow can be re-aimed when only the view changes. */
let arrowDirection: number | undefined;
let arrowSpeed = 0;

/** Share of the remaining distance covered per frame. */
const ARROW_EASE = 0.25;

/**
 * Redraw the arrow as a single path, rotation baked into the coordinates.
 *
 * Everything here used to be CSS transforms with a transition, which looked
 * pixelated: the browser is free to rasterize a transformed element once and
 * reuse that bitmap, and the tail in particular was a unit-length line scaled
 * up ~70x. Recomputing the geometry costs nothing at this size and always
 * renders at the display's full resolution.
 */
const drawArrow = (pose: ArrowPose): void => {
	if (!arrowSvg || !arrowPath) return;

	const centre = ARROW_UNITS / 2;
	const radians = (pose.angle * Math.PI) / 180;
	const sin = Math.sin(radians);
	const cos = Math.cos(radians);
	// Rotated around the centre, clockwise like the layer's `rotatePoint`
	const at = (x: number, y: number): string =>
		`${(centre + x * cos - y * sin).toFixed(2)} ${(centre + x * sin + y * cos).toFixed(2)}`;

	const half = pose.length / 2;
	const barb = HEAD_DEPTH - half;
	arrowPath.setAttribute(
		'd',
		`M${at(0, half)}L${at(0, -half)}M${at(-HEAD_HALF, barb)}L${at(0, -half)}L${at(HEAD_HALF, barb)}`
	);
	arrowSvg.style.opacity = String(pose.opacity);
	// Widths are px; the viewbox is ARROW_PX wide on screen
	arrowSvg.style.strokeWidth = String(pose.width * (ARROW_UNITS / ARROW_PX));
};

/** Ease the drawn pose toward the latest sample until it lands on it. */
const stepArrow = (): void => {
	arrowFrame = 0;
	if (!arrowPose || !arrowTarget) return;

	const from = arrowPose;
	const to = arrowTarget;
	const next: ArrowPose = {
		angle: from.angle + (to.angle - from.angle) * ARROW_EASE,
		length: from.length + (to.length - from.length) * ARROW_EASE,
		opacity: from.opacity + (to.opacity - from.opacity) * ARROW_EASE,
		width: from.width + (to.width - from.width) * ARROW_EASE
	};
	// Below a tenth of a degree / a hundredth of a unit nothing is visible
	const settled =
		Math.abs(to.angle - next.angle) < 0.1 &&
		Math.abs(to.length - next.length) < 0.01 &&
		Math.abs(to.opacity - next.opacity) < 0.005 &&
		Math.abs(to.width - next.width) < 0.01;

	arrowPose = settled ? { ...to } : next;
	drawArrow(arrowPose);
	if (!settled) arrowFrame = requestAnimationFrame(stepArrow);
};

/**
 * On-screen angle, degrees clockwise from up, of a compass `heading` at
 * `lngLat`. The marker stays viewport-aligned so the text reads upright, so
 * bearing, pitch and perspective are all applied here instead: a short step
 * along the heading is pushed through the map's projection and the direction
 * of the resulting screen vector is what the arrows layer underneath shows.
 * Only the orientation is taken; the glyph keeps its shape, since a
 * foreshortened arrow next to upright text reads as broken rather than tilted.
 */
const screenAngle = (map: maplibregl.Map, lngLat: maplibregl.LngLat, heading: number): number => {
	const from = maplibregl.MercatorCoordinate.fromLngLat(lngLat);
	const radians = (heading * Math.PI) / 180;
	// About one screen pixel at the current zoom, so perspective is sampled
	// locally; Mercator y grows southward
	const step = 2 ** -(map.getZoom() + 9);
	const to = new maplibregl.MercatorCoordinate(
		from.x + Math.sin(radians) * step,
		from.y - Math.cos(radians) * step,
		0
	);
	const a = map.project(lngLat);
	const b = map.project(to.toLngLat());
	return (Math.atan2(b.x - a.x, a.y - b.y) * 180) / Math.PI;
};

/**
 * Point the popup arrow the way the flow goes and size it for `speed` (the
 * raw value, in the same unit the arrows layer thresholds use). `direction`
 * is the meteorological direction the flow comes *from*, matching the map
 * arrows (which rotate by direction + 180). Undefined/NaN hides the arrow.
 */
const setArrow = (direction: number | undefined, speed: number): void => {
	if (!arrowSpan || !arrowSvg || !arrowPath) return;
	arrowDirection = direction;
	arrowSpeed = speed;
	if (direction === undefined || !isFinite(direction)) {
		if (arrowFrame) cancelAnimationFrame(arrowFrame);
		arrowFrame = 0;
		// Dropped so the next sample starts from it rather than easing out of
		// a pose that has since gone stale
		arrowPose = undefined;
		arrowSpan.classList.remove('popup-arrow-visible');
		return;
	}

	const map = get(m);
	const lngLat = get(p)?.getLngLat();
	const target = map && lngLat ? screenAngle(map, lngLat, direction + 180) : direction + 180;
	// Shortest way round from the angle currently targeted
	arrowAngle += ((((target - arrowAngle) % 360) + 540) % 360) - 180;

	const style = arrowStyleAnchors(mode.current === 'dark');
	arrowTarget = {
		angle: arrowAngle,
		length: rampAt(ARROW_LENGTH_ANCHORS, speed, 1) * ARROW_UNITS,
		opacity: rescaledRamp(style, speed, 1, ARROW_OPACITY_RANGE),
		width: rescaledRamp(style, speed, 2, ARROW_WIDTH_RANGE)
	};

	if (!arrowPose) {
		// First sample since the arrow was hidden: land on it, don't ease in
		arrowPose = { ...arrowTarget };
		drawArrow(arrowPose);
		arrowSpan.classList.add('popup-arrow-visible');
		return;
	}
	if (!arrowFrame) arrowFrame = requestAnimationFrame(stepArrow);
};

/** Re-aim the arrow at the last sample after the view changed under it. */
const realignArrow = (): void => {
	if (get(p)) setArrow(arrowDirection, arrowSpeed);
};

const initPopupDiv = (): void => {
	el = document.createElement('div');
	el.classList.add('popup');

	stemDiv = document.createElement('div');
	stemDiv.classList.add('popup-stem');
	const dotDiv = document.createElement('div');
	dotDiv.classList.add('popup-dot');
	stemDiv.append(dotDiv);
	el.append(stemDiv);

	wrapperDiv = document.createElement('div');
	wrapperDiv.classList.add('popup-wrapper');

	contentDiv = document.createElement('div');
	contentDiv.classList.add('popup-content');

	// Points where the flow goes, like the map arrows; hidden for variables
	// without direction data. `drawArrow` writes the whole shape into the path
	// on every frame, so nothing here is positioned by CSS.
	arrowSpan = document.createElement('span');
	arrowSpan.classList.add('popup-arrow');
	arrowSpan.innerHTML =
		`<svg viewBox="0 0 ${ARROW_UNITS} ${ARROW_UNITS}" fill="none" stroke="currentColor" ` +
		'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
		'<path class="popup-arrow-path" /></svg>';
	arrowSvg = arrowSpan.querySelector('svg') ?? undefined;
	arrowPath = arrowSpan.querySelector('.popup-arrow-path') ?? undefined;

	valueSpan = document.createElement('span');
	valueSpan.classList.add('popup-value');
	unitSpan = document.createElement('span');
	unitSpan.classList.add('popup-unit');
	elevationSpan = document.createElement('span');
	elevationSpan.classList.add('popup-elevation');

	contentDiv.append(arrowSpan);
	contentDiv.append(valueSpan);
	contentDiv.append(unitSpan);
	contentDiv.append(elevationSpan);

	extrasDiv = document.createElement('div');
	extrasDiv.classList.add('popup-extras');

	wrapperDiv.append(contentDiv);
	wrapperDiv.append(extrasDiv);
	el.append(wrapperDiv);
};

const STEM_BASE_HEIGHT = 24;

/**
 * Shorten a long variable label while keeping its level suffix, e.g.
 * "Geopotential Height (500hPa)" -> "Geopotenti… (500hPa)".
 */
const truncateLabel = (label: string, max = 20): string => {
	if (label.length <= max) return label;
	const suffix = label.match(/\s*\(\d+\s*(?:m|cm|hPa)\)$/)?.[0] ?? '';
	const base = suffix ? label.slice(0, label.length - suffix.length) : label;
	const room = Math.max(max - suffix.length - 1, 4);
	if (base.length <= room + 1) return label;
	return base.slice(0, room).trimEnd() + '…' + suffix;
};

/**
 * Very short names for the secondary popup lines, keyed by the variable's
 * level-group prefix (or full id for level-less variables).
 */
const SHORT_LABELS: Record<string, string> = {
	cape: 'CAPE',
	cloud_cover: 'CC',
	cloud_cover_low: 'CC low',
	cloud_cover_mid: 'CC mid',
	cloud_cover_high: 'CC high',
	freezing_level_height: 'Frz lvl',
	geopotential_height: 'Z',
	precipitation: 'Precip',
	precipitation_probability: 'Prob',
	pressure_msl: 'MSLP',
	relative_humidity: 'RH',
	snowfall: 'Snow',
	temperature: 'T',
	total_column_integrated_water_vapour: 'TCWV',
	vertical_velocity: 'VV',
	wave_height: 'Waves',
	wind: 'Wind',
	wind_gusts_10m: 'Gusts'
};

/**
 * Compact label for a secondary source line: known variables shrink to an
 * abbreviation ("CC", "Precip"), pressure levels keep their number ("T 850",
 * "Z 500"), unknown ones fall back to a truncated full label.
 */
const shortLabel = (variable: string): string => {
	const level = variable.match(LEVEL_UNIT_REGEX)?.groups;
	const base = level ? (variable.match(LEVEL_PREFIX)?.groups?.prefix ?? variable) : variable;
	const short = SHORT_LABELS[base];
	if (!short) {
		const label = variableOptions.find((option) => option.value === variable)?.label ?? variable;
		return truncateLabel(label, 14);
	}
	return level?.unit === 'hPa' ? `${short} ${level.level}` : short;
};

/** Pressure/height context lines render even smaller than the other extras. */
const isPressureOrHeight = (variable: string): boolean =>
	variable === 'pressure_msl' || variable.startsWith('geopotential_height');

/**
 * Lift the popup box and lengthen the stem by the height of the extra source
 * lines, so the box never crowds the anchor dot.
 */
const adjustStemForExtras = (): void => {
	if (!wrapperDiv || !stemDiv || !extrasDiv) return;
	const extraHeight = extrasDiv.offsetHeight;
	wrapperDiv.style.transform = extraHeight ? `translateY(-${extraHeight}px)` : '';
	stemDiv.style.height = `${STEM_BASE_HEIGHT + extraHeight}px`;
};

interface PopupLine {
	text: string;
	small?: boolean;
	muted?: boolean;
}

const setExtraLines = (lines: PopupLine[]): void => {
	if (!extrasDiv) return;
	extrasDiv.replaceChildren(
		...lines.map((line) => {
			const lineDiv = document.createElement('div');
			lineDiv.classList.add('popup-extra-line');
			if (line.small) lineDiv.classList.add('popup-extra-line-sm');
			if (line.muted) lineDiv.classList.add('popup-extra-line-muted');
			lineDiv.innerText = line.text;
			return lineDiv;
		})
	);
	adjustStemForExtras();
};

const phaseDetails = (point: Awaited<ReturnType<typeof getPhasePoint>>): PopupLine[] => {
	const units = get(unitPreferences);
	const line = (label: string, value: number, unit: string, precision: number): PopupLine => {
		if (!Number.isFinite(value)) return { text: `${label}: –`, muted: true };
		const display = convertValue(value, unit, units);
		return { text: `${label}: ${display.toFixed(precision)} ${getDisplayUnit(unit, units)}` };
	};
	return [
		line('Snowfall height', point.height, 'm', 0),
		line('Surface elevation', point.elevation, 'm', 0),
		line(
			`Total precipitation (${point.intervalHours} h)`,
			point.rate * point.intervalHours,
			'mm',
			2
		)
	];
};

/** Values of the chart's secondary sources, in chart order. */
const getExtraLines = async (
	coordinates: maplibregl.LngLat,
	primaryKey: string,
	signal: AbortSignal
): Promise<PopupLine[]> => {
	const urls = activeUrls();
	const extras = get(chartSources).filter(
		(source) => sourceKey(source) !== primaryKey && urls.has(sourceKey(source))
	);
	if (!extras.length) return [];

	const settings = get(omProtocolSettings);
	const units = get(unitPreferences);

	// A composite is sampled from the sub-domains active at the map zoom, so
	// the value matches the pixel under the cursor.
	const zoom = (popupMap ?? get(m))?.getZoom();
	const lines = await Promise.all(
		extras.map(async (source): Promise<PopupLine[]> => {
			try {
				const url = urls.get(sourceKey(source))!;
				const sample = await getPopupSample(coordinates, url, zoom, signal);
				const phase = isPhaseUrl(url);
				const details = sample.phasePoint ? phaseDetails(sample.phasePoint) : [];
				const colorScale = getColorScale(
					phase ? 'precipitation' : source.variable,
					mode.current === 'dark',
					settings.colorScales
				);
				const label = phase
					? sample.phase
						? phaseLabels[sample.phase]
						: 'Precip'
					: shortLabel(source.variable);
				if (!Number.isFinite(sample.value))
					return [{ text: `${label}: –`, muted: true }, ...details];
				const displayValue = convertValue(sample.value, colorScale.unit, units);
				return [
					{
						text: `${label}: ${displayValue.toFixed(1)} ${getDisplayUnit(colorScale.unit, units)}`,
						small: isPressureOrHeight(source.variable),
						muted: Math.round(Math.abs(displayValue) * 10) === 0
					},
					...details
				];
			} catch {
				return [];
			}
		})
	);
	return lines.flat();
};

// A new position or a closed popup cancels phase reads and invalidates
// outstanding lookups from sources that don't support cancellation.
let popupLookup: AbortController | undefined;

interface PopupSample {
	value: number;
	direction?: number;
	phase?: Phase;
	phasePoint?: Awaited<ReturnType<typeof getPhasePoint>>;
}

const getPopupSample = async (
	coordinates: maplibregl.LngLat,
	url: string,
	zoom: number | undefined,
	signal: AbortSignal
): Promise<PopupSample> => {
	if (!isPhaseUrl(url)) return getValueFromLatLong(coordinates.lat, coordinates.lng, url, zoom);
	try {
		const point = await getPhasePoint(
			url,
			coordinates.lat,
			coordinates.lng,
			zoom ?? 0,
			get(omProtocolSettings),
			signal
		);
		return {
			value: point.rate,
			phase: point.rate > 0 ? classifyPhase(point.elevation - point.height) : undefined,
			phasePoint: point
		};
	} catch {
		return { value: NaN };
	}
};

/** Fade out the cell outline and drop lookups in flight, which would draw it back. */
const clearPopupCell = (): void => {
	popupLookup?.abort();
	showPopupCell(undefined);
};

/** Update the popup content for the given coordinates without moving the marker. */
const updatePopupContent = async (coordinates: maplibregl.LngLat): Promise<void> => {
	if (!el || !contentDiv || !valueSpan || !unitSpan || !elevationSpan) return;

	// Where the marker is drawn: its own position names the world copy it is on
	popupMap = hostAt(get(p)?.getLngLat() ?? coordinates);
	const map = popupMap;
	popupLookup?.abort();
	popupLookup = new AbortController();
	const { signal } = popupLookup;

	const elevation = map?.queryTerrainElevation(coordinates);
	const hasElevation = typeof elevation === 'number' && isFinite(elevation);

	// The primary source, not the `variable` store: an EPS source keeps its
	// domain, and its data is keyed `variable@domain`
	const primary = pickPrimarySource(get(activeChart));
	const primaryKey = sourceKey(primary);
	const activeUrl = activeUrls().get(primaryKey);
	if (!activeUrl) {
		// A primary that draws something is merely still loading; the commit
		// callback refreshes once its layer is up. One drawing nothing means the
		// chart has no layers at all, so the value shown would be a stale one.
		if (sourceDrawsSomething(primary)) return;
		contentDiv.style.backgroundColor = '';
		contentDiv.style.color = '';
		setArrow(undefined, 0);
		showPopupCell(undefined);
		valueSpan.innerText = 'No layers';
		unitSpan.innerText = '';
		elevationSpan.innerText = hasElevation ? `${Math.round(elevation)}m` : '';
		elevationSpan.style.color = '';
		const extras = await getExtraLines(coordinates, primaryKey, signal);
		if (!signal.aborted) setExtraLines(extras);
		return;
	}

	// Primary value and extra lines resolve concurrently. A composite is
	// sampled from the sub-domains active at the map zoom, like its tiles.
	const extraLines = getExtraLines(coordinates, primaryKey, signal);
	const [sample, cell] = await Promise.all([
		getPopupSample(coordinates, activeUrl, map?.getZoom(), signal),
		get(preferences).popupGridCell && !isPhaseUrl(activeUrl)
			? getCellFromLatLong(coordinates.lat, coordinates.lng, activeUrl, map?.getZoom())
			: undefined
	]);
	if (signal.aborted) return;

	const { value, direction, phase, phasePoint } = sample;
	const settings = get(omProtocolSettings);
	const clippingOptions = settings.clippingOptions;
	if (clippingOptions !== cachedClippingOptionsRef) {
		cachedClippingOptionsRef = clippingOptions;
		cachedClippingTester = createClippingTester(getCachedResolvedClipping(clippingOptions));
	}
	const outsideClip =
		cachedClippingTester && !cachedClippingTester(coordinates.lng, coordinates.lat);
	if (outsideClip && (Number.isFinite(value) || phasePoint)) {
		contentDiv.style.backgroundColor = '';
		contentDiv.style.color = '';
		setArrow(undefined, 0);
		showPopupCell(undefined);
		valueSpan.innerText = 'Outside clip';
		unitSpan.innerText = '';
		elevationSpan.innerText = hasElevation ? `${Math.round(elevation)}m` : '';
		elevationSpan.style.color = '';
		setExtraLines([]);
		return;
	}

	// A secondary terrain tile can still be loading when the primary is ready.
	const details = phasePoint ? phaseDetails(phasePoint) : [];
	setExtraLines(details);
	if (Number.isFinite(value)) {
		const isDark = mode.current === 'dark';
		const phaseStyle = isPhaseUrl(activeUrl);
		const colorScale = getColorScale(
			phaseStyle ? 'precipitation' : primary.variable,
			isDark,
			settings.colorScales
		);
		const color = getColor(colorScale, value, phaseStyle && get(colorBlend));
		const popupOpacity = ((color[3] || 1) * get(opacity)) / 100;

		contentDiv.style.backgroundColor = `rgba(${color[0]}, ${color[1]}, ${color[2]}, ${popupOpacity})`;
		const textColor = textWhite(color, isDark) ? 'white' : 'black';
		contentDiv.style.color = textColor;
		const units = get(unitPreferences);
		const displayValue = convertValue(value, colorScale.unit, units);
		setArrow(direction, value);
		showPopupCell(cell, map);
		valueSpan.innerText = displayValue.toFixed(1);
		const unit = getDisplayUnit(colorScale.unit, units);
		unitSpan.innerText = phase ? `${unit} · ${phaseLabels[phase]}` : unit;
		elevationSpan.innerText = hasElevation && !phasePoint ? `${Math.round(elevation)}m` : '';
		elevationSpan.style.color = textColor;
	} else {
		contentDiv.style.backgroundColor = '';
		contentDiv.style.color = '';
		setArrow(undefined, 0);
		showPopupCell(undefined);

		// A composite's extent is its base domain's.
		const concreteDomainValue = getConcreteDomainValue(get(selectedDomain));
		const concreteDomain = get(omProtocolSettings).domainOptions.find(
			({ value }) => value === concreteDomainValue
		);
		let insideDomain = false;
		if (concreteDomain) {
			// A native ICON grid fetches its cell index before it can be built
			await GridFactory.preload(concreteDomain.grid);
			const [minLon, minLat, maxLon, maxLat] = GridFactory.create(concreteDomain.grid).getBounds();
			insideDomain =
				coordinates.lat >= minLat &&
				coordinates.lat <= maxLat &&
				coordinates.lng >= minLon &&
				coordinates.lng <= maxLon;
		}

		valueSpan.innerText = insideDomain ? 'No data' : 'Outside domain';
		unitSpan.innerText = '';
		elevationSpan.innerText = hasElevation && !phasePoint ? `${Math.round(elevation)}m` : '';
		elevationSpan.style.color = '';
	}

	const extras = await extraLines;
	if (!signal.aborted && extras.length) setExtraLines([...details, ...extras]);
};

/** Ensure the marker exists, place it at `coordinates`, and update its content. */
export const renderPopup = async (coordinates: maplibregl.LngLat): Promise<void> => {
	const map = get(m);
	if (!get(popupMode) || !map) return;

	if (!el || !contentDiv || !valueSpan || !unitSpan || !elevationSpan) initPopupDiv();
	if (!el || !contentDiv || !valueSpan || !unitSpan || !elevationSpan) return;

	let popup = get(p);
	if (!popup) {
		popup = new maplibregl.Marker({ element: el, draggable: get(popupMode) === 'drag' })
			.setLngLat(coordinates)
			.addTo(map);
		p.set(popup);

		popup.on('drag', async () => {
			const lngLat = popup?.getLngLat();
			if (lngLat) await updatePopupContent(lngLat);
		});
	} else {
		popup.setLngLat(coordinates).addTo(map);
	}

	await updatePopupContent(coordinates);
};

export const refreshPopup = async (): Promise<void> => {
	const popup = get(p);
	const lngLat = popup?.getLngLat();
	if (lngLat) await updatePopupContent(lngLat);
};

/** Read the popup again once the view or the divider has moved it onto the other half. */
const followHalf = (): void => {
	const lngLat = get(p)?.getLngLat();
	if (lngLat && hostAt(lngLat) !== popupMap) void updatePopupContent(lngLat);
};

/**
 * The compare map and the frame it shows, while it exists: the popup reads
 * that frame right of the divider. Undefined ahead of the map's removal.
 */
let unfollowSplit: (() => void) | undefined;
export const setPopupCompareHost = (host: CompareHost | undefined): void => {
	unfollowSplit?.();
	unfollowSplit = undefined;
	if (compareHost) dropPopupCells(compareHost.map);
	compareHost = host;
	if (host) unfollowSplit = compareSplit.subscribe(followHalf);
	else if (popupMap !== get(m)) {
		popupMap = undefined;
		followHalf();
	}
};

const updatePopup = async (e: maplibregl.MapMouseEvent): Promise<void> => {
	if (get(popupMode) === 'follow' && !get(terraDrawActive)) {
		const popup = get(p);
		if (popup) {
			popup.setLngLat(e.lngLat);
		}
		await renderPopup(e.lngLat);
	}
};

export const switchPopupMode = (): void => {
	if (get(popupMode) === null) {
		if (desktop.current) {
			popupMode.set('follow');
		} else {
			popupMode.set('drag');
		}
	} else if (get(popupMode) === 'follow') {
		popupMode.set('drag');
		return;
	} else if (get(popupMode) === 'drag') {
		popupMode.set(null);
		return;
	}
};

// Double-tap-to-zoom and the tap-to-toggle-popup gesture overlap. On the first
// tap we must NOT immediately create the popup marker: it is a draggable marker
// that would swallow the second tap before MapLibre's double-tap zoom recognizes
// it. Instead we defer the toggle past the double-tap window
// (MapLibre's MAX_TAP_INTERVAL is 500ms) and skip it if a zoom started — a
// double-tap fires `zoomstart`.
const DOUBLE_TAP_WINDOW_MS = 400;

// While set (just after a zoom/double-tap began, or after a tap that closed
// the selection panel) taps are ignored, so such gestures never also toggle
// the popup, regardless of event ordering.
let suppressTapsUntil = 0;

/** Ignore popup-toggling taps for a moment (e.g. the tap closing the panel). */
export const suppressPopupTap = (ms: number = DOUBLE_TAP_WINDOW_MS): void => {
	suppressTapsUntil = Date.now() + ms;
};

export const addPopup = (): void => {
	const map = get(m);
	if (!map) return;
	// Escape, `p` and the settings switch close the popup through the popupMode
	// subscriber in stores/map.ts, which knows nothing about the cell outline
	popupMode.subscribe((mode) => {
		if (mode === null) clearPopupCell();
	});

	map.on('mousemove', updatePopup);
	// Bearing, pitch and, under pitch, the marker's screen position all change
	// the apparent direction; `move` covers every one of them
	map.on('move', realignArrow);
	map.on('move', followHalf);

	const togglePopupAt = async (lngLat: maplibregl.LngLat): Promise<void> => {
		if (!map || get(terraDrawActive)) return;

		switchPopupMode();

		if (get(popupMode) === null) {
			removePopup();
			return;
		}

		// Re-add mousemove listener (may have been removed by a previous removePopup)
		map.off('mousemove', updatePopup);
		map.on('mousemove', updatePopup);

		await renderPopup(lngLat);
	};

	let pendingTap: ReturnType<typeof setTimeout> | null = null;

	const cancelPendingTap = (): void => {
		if (pendingTap !== null) {
			clearTimeout(pendingTap);
			pendingTap = null;
		}
	};
	const onZoomOrDoubleClick = (): void => {
		suppressPopupTap();
		cancelPendingTap();
	};
	map.on('zoomstart', onZoomOrDoubleClick);
	map.on('dblclick', onZoomOrDoubleClick);

	map.on('click', (e: maplibregl.MapLayerMouseEvent) => {
		if (!map || get(terraDrawActive)) return;

		// When the popup is already active, toggle immediately.
		if (get(popupMode) !== null) {
			void togglePopupAt(e.lngLat);
			return;
		}

		if (Date.now() < suppressTapsUntil) return; // part of an in-progress zoom
		cancelPendingTap();
		const { lngLat } = e;
		pendingTap = setTimeout(() => {
			pendingTap = null;
			if (Date.now() < suppressTapsUntil) return; // a zoom slipped in while waiting
			void togglePopupAt(lngLat);
		}, DOUBLE_TAP_WINDOW_MS);
	});
};

export const removePopup = (): void => {
	const map = get(m);
	if (!map) return;

	map.off('mousemove', updatePopup);
	clearPopupCell();

	const popup = get(p);
	popup?.remove();
	p.set(undefined);
};

import { derived, get } from 'svelte/store';

import { variableHasDirections } from '@openmeteo/weather-map-layer';
import { persisted } from 'svelte-persisted-store';

import { cloneSources, matchPreset, sourceKey, sourcesEqual } from '#lib/chart-encoding.js';
import { getChartPreset } from '#lib/chart-presets.js';
import { DEFAULT_VARIABLE } from '#lib/constants.js';

import { variable } from './variables';
import { vectorOptions } from './vector';

import type { ChartSource, ChartState, SavedChart } from '#lib/chart-types.js';

interface SavedChartsState {
	version: 1;
	charts: SavedChart[];
}

/** A source with every layer type toggled off draws nothing on the map. */
export const sourceDrawsSomething = (source: ChartSource): boolean =>
	!!(source.raster || source.contours || source.arrows);

/**
 * First raster source, else the first source drawing anything, else the first
 * source: drives legend, popup, prefetch.
 */
export const pickPrimarySource = (chart: ChartState): ChartSource =>
	chart.sources.find((source) => source.raster) ??
	chart.sources.find(sourceDrawsSomething) ??
	chart.sources[0];

/** Variable of the primary source. */
export const pickPrimaryVariable = (chart: ChartState): string => pickPrimarySource(chart).variable;

/**
 * A single-source chart for `v`, applying the persisted vector defaults.
 * Contours are not among them: a chart draws them where its editor or its
 * preset says so, and a variable picked from the list starts without.
 */
export const plainChartFor = (v: string): ChartState => {
	const vo = get(vectorOptions);
	const source: ChartSource = { variable: v, raster: true };
	// Arrows follow the settings toggle, wherever the variable can provide
	// directions (ignoring vo.arrows here would make the toggle a no-op)
	if (vo.arrows && variableHasDirections(v)) source.arrows = true;
	return chartFromSources([source]);
};

export const defaultChart = (): ChartState => plainChartFor(DEFAULT_VARIABLE);

/**
 * Build the chart state for `sources`, labelled with the preset or saved
 * chart they match exactly. Labels are never carried over: a chart's identity
 * is its source list, so any edit must re-derive presetId/name from scratch.
 */
const chartFromSources = (sources: ChartSource[]): ChartState => {
	const chart: ChartState = { sources };
	const preset = matchPreset(sources);
	if (preset) chart.presetId = preset.id;
	const saved = get(savedCharts).charts.find((c) => sourcesEqual(c.sources, sources));
	if (saved) chart.name = saved.name;
	return chart;
};

export const savedCharts = persisted<SavedChartsState>('saved-charts', {
	version: 1,
	charts: []
});

export const activeChart = persisted<ChartState>('active-chart', plainChartFor(get(variable)));

export const chartSources = derived(activeChart, (chart) => chart.sources);

// ── Sync with the legacy single-variable store ──────────────────────────
// `variable` stays the primary variable of the chart, so level derivations,
// legend, popup and prefetch keep working. Equality guards break the loop.

activeChart.subscribe((chart) => {
	const primary = pickPrimaryVariable(chart);
	if (get(variable) !== primary) variable.set(primary);
});

variable.subscribe((v) => {
	if (pickPrimaryVariable(get(activeChart)) !== v) activeChart.set(plainChartFor(v));
});

// ── Actions ─────────────────────────────────────────────────────────────

export const setPlainVariable = (v: string): void => {
	activeChart.set(plainChartFor(v));
};

/** Replace the chart sources wholesale (URL parsing, domain-switch pruning). */
export const setSources = (sources: ChartSource[]): void => {
	activeChart.set(chartFromSources(cloneSources(sources)));
};

/**
 * Apply the contour settings' interval to the active chart's contour source,
 * keeping the layers and styling the chart editor gave it. Only plain-ish
 * charts follow the settings; presets and saved charts keep their own
 * intervals.
 */
export const applyContourIntervalToActiveChart = (): void => {
	const chart = get(activeChart);
	if (chart.sources.length !== 1 || chart.presetId || chart.name) return;
	const [source] = cloneSources(chart.sources);
	if (!source.contours) return;
	const { breakpoints, contourInterval } = get(vectorOptions);
	if (breakpoints) delete source.contourInterval;
	else source.contourInterval = contourInterval;
	activeChart.set(chartFromSources([source]));
};

/**
 * True when the chart is one variable's own chart, whatever per-source styling
 * it carries: a preset's opacity, for instance, survives removing the other
 * source. The selection panel reads this as "this variable is selected", for
 * its highlight and its level selector; writing `variable=` to the URL needs
 * the stricter `isDefaultsPlainChart` below, since styling would be lost.
 */
export const isSingleVariableChart = (chart: ChartState): boolean =>
	chart.sources.length === 1 && !chart.sources[0].domain;

/**
 * True when the chart is exactly what picking its primary variable from the
 * variable list would produce, i.e. representable by the legacy `variable`
 * URL param plus the persisted vector defaults.
 */
export const isDefaultsPlainChart = (chart: ChartState): boolean =>
	chart.sources.length === 1 &&
	sourcesEqual(chart.sources, plainChartFor(chart.sources[0].variable).sources);

export const applyPreset = (id: string): void => {
	const preset = getChartPreset(id);
	if (!preset) return;
	activeChart.set(chartFromSources(cloneSources(preset.sources)));
};

export const applySavedChart = (id: string): void => {
	const saved = get(savedCharts).charts.find((chart) => chart.id === id);
	if (!saved) return;
	activeChart.set(chartFromSources(cloneSources(saved.sources)));
};

export const updateSource = (index: number, patch: Partial<ChartSource>): void => {
	const chart = get(activeChart);
	const sources = cloneSources(chart.sources);
	if (!sources[index]) return;
	const next = { ...sources[index], ...patch };
	// Source keys must stay unique (the editor keys rows by them): a level
	// change that collides with an existing source drops the edit
	if (sources.some((source, i) => i !== index && sourceKey(source) === sourceKey(next))) return;
	sources[index] = next;
	activeChart.set(chartFromSources(sources));
};

export const addSource = (v: string): void => {
	const chart = get(activeChart);
	if (chart.sources.some((source) => sourceKey(source) === v)) return;
	const sources = cloneSources(chart.sources);
	const arrows = get(vectorOptions).arrows && variableHasDirections(v);
	// Second field defaults to contours when a raster fill is already shown,
	// except for variables carrying directions: those default to arrows
	const source: ChartSource = sources.some((s) => s.raster)
		? arrows
			? { variable: v, arrows: true }
			: { variable: v, contours: true }
		: { variable: v, raster: true };
	if (arrows) source.arrows = true;
	sources.push(source);
	activeChart.set(chartFromSources(sources));
};

export const removeSource = (index: number): void => {
	const chart = get(activeChart);
	if (chart.sources.length <= 1 || !chart.sources[index]) return;
	const sources = cloneSources(chart.sources);
	sources.splice(index, 1);
	activeChart.set(chartFromSources(sources));
};

/** Move a source to another place in the drawing order (later sources draw on top). */
export const moveSource = (index: number, to: number): void => {
	const chart = get(activeChart);
	if (!chart.sources[index] || !chart.sources[to]) return;
	const sources = cloneSources(chart.sources);
	sources.splice(to, 0, ...sources.splice(index, 1));
	activeChart.set(chartFromSources(sources));
};

export const saveCurrentChart = (name: string): void => {
	const trimmed = name.trim();
	if (!trimmed) return;
	const chart = get(activeChart);
	const saved: SavedChart = {
		id: `${trimmed.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36)}`,
		name: trimmed,
		sources: cloneSources(chart.sources),
		createdAt: Date.now()
	};
	savedCharts.update((state) => ({ ...state, charts: [...state.charts, saved] }));
	activeChart.set(chartFromSources(chart.sources));
};

export const deleteSavedChart = (id: string): void => {
	savedCharts.update((state) => ({
		...state,
		charts: state.charts.filter((chart) => chart.id !== id)
	}));
	// Drop a now-dangling name label on the active chart
	activeChart.set(chartFromSources(get(activeChart).sources));
};

<script lang="ts">
	import { onDestroy, onMount, tick } from 'svelte';

	import { domainOptions } from '@openmeteo/weather-map-layer';
	import { GPUInitializationError } from 'maplibre-gl';
	import 'maplibre-gl/dist/maplibre-gl.css';
	import { mode, userPrefersMode } from 'mode-watcher';
	import { toast } from 'svelte-sonner';

	import { activeChart } from '#lib/stores/chart.js';
	import { compareDomain, compareLoading } from '#lib/stores/compare.js';
	import { epsMeta } from '#lib/stores/eps.js';
	import { gridLoading } from '#lib/stores/grid-loading.js';
	import { map } from '#lib/stores/map.js';
	import { initStoredState, loading, url } from '#lib/stores/preferences.js';
	import { installRequestCounter } from '#lib/stores/request-counter.js';
	import { modelRun } from '#lib/stores/time.js';
	import { domain, selectedDomain } from '#lib/stores/variables.js';

	import {
		ClippingButton,
		CompareButton,
		DarkModeButton,
		HelpButton,
		HillshadeButton,
		LocationSearchButton,
		SettingsButton
	} from '#lib/components/buttons/index.js';
	import ClippingPanel from '#lib/components/clipping/clipping-panel.svelte';
	import CompareMap from '#lib/components/compare/compare-map.svelte';
	import Dropzone from '#lib/components/dropzone/dropzone.svelte';
	import GithubCorner from '#lib/components/github/github-corner.svelte';
	import HelpDialog from '#lib/components/help/help-dialog.svelte';
	import KeyboardHandler from '#lib/components/keyboard/keyboard-handler.svelte';
	import GridLoading from '#lib/components/loading/grid-loading.svelte';
	import Spinner from '#lib/components/loading/spinner.svelte';
	import LocationSearch from '#lib/components/location/location-search.svelte';
	import Scale from '#lib/components/scale/scale.svelte';
	import SelectionPanel from '#lib/components/selection/selection-panel.svelte';
	import { variableLabel } from '#lib/components/selection/selection-utils.js';
	import Settings from '#lib/components/settings/settings.svelte';
	import TimeSelector from '#lib/components/time/time-selector.svelte';

	import { unwatchAttributionOverlap, watchAttributionOverlap } from '#lib/attribution.js';
	import { getChartPreset } from '#lib/chart-presets.js';
	import { postEmbedderReady, startEmbedderBridge, stopEmbedderBridge } from '#lib/embed.js';
	import { addOmFileLayers, changeOMfileURL } from '#lib/layers.js';
	import { addLocationMarker } from '#lib/location.js';
	import {
		addTerrainSource,
		createMap,
		getAppliedStyleMode,
		reloadStyles
	} from '#lib/map-controls.js';
	import { loadDomainMetaData } from '#lib/metadata.js';
	import { addPopup } from '#lib/popup.js';
	import {
		notifyNewerModelRun,
		restoreLastView,
		saveLastView,
		syncChartToUrl,
		updateCompareSplitUrl,
		updateUrl,
		urlParamsToPreferences
	} from '#lib/url.js';

	import '../styles.css';

	import type { ChartState } from '#lib/chart-types.js';

	let clippingPanel: ReturnType<typeof ClippingPanel>;

	let mapContainer: HTMLElement | null;
	// The compare map starts on the main map's camera, so it waits for the load
	let mapReady = $state(false);
	let webgl2Unavailable = $state(false);

	const darkModeButton = new DarkModeButton();

	// Before any data access: every request to the data API counts against the
	// daily limit, and the wrapper also reroutes them once it is exhausted.
	installRequestCounter();

	// The single place that keeps the basemap in sync with the RESOLVED theme:
	// covers the button cycle, an OS light/dark switch while the theme is
	// 'system', and an embedder propagating its colour scheme into ours. The
	// style only reloads when the resolved mode actually drifts from what the
	// map has applied, so redundant transitions (e.g. picking 'system' on a
	// dark OS while already dark) reload nothing.
	$effect(() => {
		const resolved = mode.current === 'dark' ? 'dark' : 'light';
		void userPrefersMode.current; // icon shows the preference, not the resolved mode
		if (!$map) return;
		darkModeButton.refresh();
		if (resolved !== getAppliedStyleMode()) {
			reloadStyles();
		}
	});

	onMount(async () => {
		await restoreLastView();
		$url = new URL(document.location.href);
		urlParamsToPreferences();
		await initStoredState();

		try {
			await createMap(mapContainer as HTMLElement);
		} catch (error) {
			// MapLibre draws only through WebGL2: without it there is no map at
			// all, so explain that instead of leaving the loading spinner up.
			if (!(error instanceof GPUInitializationError)) throw error;
			webgl2Unavailable = true;
			$loading = false;
			return;
		}
		startEmbedderBridge();

		$map.on('load', async () => {
			$map.addControl(new LocationSearchButton());
			$map.addControl(darkModeButton);
			$map.addControl(new SettingsButton());
			$map.addControl(new HelpButton());
			$map.addControl(new ClippingButton());
			$map.addControl(new CompareButton());

			if (getInitialMetaDataPromise) await getInitialMetaDataPromise;
			// Initial URL-driven setup is finished; from now on domain changes are
			// user-initiated and should reset the selected model run.
			initialLoadComplete = true;
			notifyNewerModelRun();

			addTerrainSource($map);
			addTerrainSource($map, 'terrainSource2');
			$map.addControl(new HillshadeButton());
			clippingPanel?.initTerraDraw();

			addOmFileLayers();
			addPopup();
			addLocationMarker();
			changeOMfileURL();

			watchAttributionOverlap();
			postEmbedderReady();
			mapReady = true;
		});

		// After a WebGL context loss (background tab, GPU reset) MapLibre restores
		// its style but drops custom layers; rebuilding the layer managers once
		// the restored style has loaded brings the GPU layers back.
		$map.on('webglcontextrestored', () => {
			$map.once('style.load', () => addOmFileLayers());
		});
	});

	let getInitialMetaDataPromise: Promise<void> | undefined;
	// Guards the domain subscription so the very first domain change (driven by the
	// URL on page load) does not discard a model_run/time that was just parsed from
	// the URL. Only genuine, user-initiated domain switches should reset the run.
	let initialLoadComplete = false;
	const domainSubscription = domain.subscribe(async (newDomain) => {
		if ($domain !== newDomain) {
			await tick(); // await the selectedDomain to be set
			updateUrl('domain', newDomain);
			if (initialLoadComplete) {
				$modelRun = undefined;
				toast('Domain set to: ' + $selectedDomain.label);
			}
		}

		getInitialMetaDataPromise = loadDomainMetaData(newDomain);
		await getInitialMetaDataPromise;
		changeOMfileURL();
	});

	const chartToastMessage = (chart: ChartState): string => {
		if (chart.presetId) {
			return 'Chart set to: ' + (getChartPreset(chart.presetId)?.label ?? chart.presetId);
		}
		if (chart.name) return 'Chart set to: ' + chart.name;
		if (chart.sources.length === 1) {
			const variable = chart.sources[0].variable;
			const label = variableLabel(variable);
			return 'Variable set to: ' + label;
		}
		return 'Custom chart applied';
	};

	// Serialized sources of the last seen chart. Undefined only before the
	// subscription's initial synchronous call, which must not toast or touch
	// the URL (urlParamsToPreferences just parsed it).
	let lastChartSources: string | undefined;
	const chartSubscription = activeChart.subscribe(async (chart) => {
		const serialized = JSON.stringify(chart.sources);
		const changed = lastChartSources !== undefined && serialized !== lastChartSources;
		lastChartSources = serialized;

		if (changed) {
			await tick();
			syncChartToUrl(chart);
			toast(chartToastMessage(chart));
		}

		changeOMfileURL();
	});

	// An EPS chart source can only render once the sibling's metadata has loaded.
	const epsSubscription = epsMeta.subscribe((meta) => {
		if (meta) changeOMfileURL();
	});

	// Undefined only before the subscription's initial synchronous call, which
	// reflects the stored or URL-parsed state and must not toast or touch the URL
	let lastCompareDomain: string | null | undefined;
	const compareSubscription = compareDomain.subscribe((compared) => {
		const changed = lastCompareDomain !== undefined && compared !== lastCompareDomain;
		lastCompareDomain = compared;
		if (!changed) return;

		updateUrl('compare', compared ?? undefined);
		updateCompareSplitUrl();
		toast(
			compared
				? 'Comparing with: ' +
						(domainOptions.find(({ value }) => value === compared)?.label ?? compared)
				: 'Compare mode off'
		);
	});

	onDestroy(() => {
		stopEmbedderBridge();
		unwatchAttributionOverlap();
		if ($map) {
			$map.remove();
		}
		domainSubscription(); // unsubscribe
		chartSubscription(); // unsubscribe
		epsSubscription(); // unsubscribe
		compareSubscription(); // unsubscribe
	});
</script>

<svelte:head>
	<title>Open-Meteo Maps</title>
</svelte:head>

<svelte:document onvisibilitychange={saveLastView} />

{#if $gridLoading.length > 0}
	<GridLoading loads={$gridLoading} />
{:else if $loading || $compareLoading}
	<Spinner />
{/if}

<div class="map maplibregl-map" id="#map_container" bind:this={mapContainer}></div>
{#if mapReady && $compareDomain}
	<CompareMap />
{/if}

{#if webgl2Unavailable}
	<div
		role="alert"
		class="absolute top-1/2 left-1/2 z-90 w-[min(28rem,90vw)] -translate-1/2 rounded-xl bg-background/80 p-5 text-sm shadow-lg"
	>
		<h2 class="mb-2 text-base font-semibold">This map needs WebGL2</h2>
		<p>
			Your browser could not start WebGL2, which the map uses to draw. Turning on hardware
			acceleration in the browser settings, updating the browser or graphics driver, or trying
			another browser usually helps.
		</p>
		<a
			class="mt-2 inline-block underline"
			href="https://wiki.openstreetmap.org/wiki/This_map_requires_WebGL"
			target="_blank"
			rel="noopener noreferrer">More about WebGL support</a
		>
	</div>
{/if}

<GithubCorner />
<Scale />
<SelectionPanel />
<ClippingPanel bind:this={clippingPanel} />
<TimeSelector />
<Settings />
<HelpDialog />
<LocationSearch />
<KeyboardHandler />
<Dropzone
	ondrop={(features) => {
		clippingPanel?.addImportedFeatures(features);
	}}
/>

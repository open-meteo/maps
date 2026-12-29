<script lang="ts">
	import { helpOpen, sheet } from '#lib/stores/preferences.js';

	import * as Kbd from '#lib/components/ui/kbd/index.js';
	import * as Sheet from '#lib/components/ui/sheet/index.js';

	import ArrowsSettings from './arrows-settings.svelte';
	import BasemapSettings from './basemap-settings.svelte';
	import CacheSettings from './cache-settings.svelte';
	import ContourSettings from './contour-settings.svelte';
	import EndpointSettings from './endpoint-settings.svelte';
	import GpuSettings from './gpu-settings.svelte';
	import GridSettings from './grid-settings.svelte';
	import InterpolationSettings from './interpolation-settings.svelte';
	import MapSettings from './map-settings.svelte';
	import OpacitySetting from './opacity-setting.svelte';
	import PopupSettings from './popup-settings.svelte';
	import RendererSettings from './renderer-settings.svelte';
	import SeamlessBorderSettings from './seamless-border-settings.svelte';
	import SettingsGroup from './settings-group.svelte';
	import StateSettings from './state-settings.svelte';
	import TileSizeSettings from './tile-size-settings.svelte';
	import UnitSettings from './unit-settings.svelte';
	import WaterClipSetting from './water-clip-setting.svelte';
</script>

<Sheet.Root bind:open={$sheet}>
	<Sheet.Content
		preventScroll={false}
		class="z-100 bg-glass/80 backdrop-blur-sm max-h-screen w-96 max-w-full border-none"
	>
		<!-- overscroll-contain: at either end of the list a touch scroll would
		     otherwise carry on into the page and drag the whole viewport along -->
		<div
			class="flex flex-col px-6 pt-12 pb-18 gap-3 min-h-full overflow-y-scroll overscroll-contain"
		>
			<!-- The help has no button on the map; it opens over the map, so the
			     pane makes way for it -->
			<button
				class="flex cursor-pointer items-center gap-3 rounded-md py-1 text-left text-sm underline-offset-4 hover:underline"
				onclick={() => {
					$sheet = false;
					$helpOpen = true;
				}}
			>
				Help and keyboard shortcuts
				<Kbd.Root class="ml-auto">h</Kbd.Root>
			</button>
			<SettingsGroup title="Map">
				<MapSettings />
				<WaterClipSetting />
				<SeamlessBorderSettings />
				<BasemapSettings />
			</SettingsGroup>
			<SettingsGroup title="Weather">
				<OpacitySetting />
				<GridSettings />
				<InterpolationSettings />
				<ArrowsSettings />
				<ContourSettings />
			</SettingsGroup>
			<SettingsGroup title="Display">
				<UnitSettings />
				<PopupSettings />
			</SettingsGroup>
			<!-- How the app draws and loads, which few visitors change -->
			<SettingsGroup title="Advanced" startCollapsed>
				<RendererSettings />
				<GpuSettings />
				<TileSizeSettings />
				<CacheSettings />
				<EndpointSettings />
				<StateSettings />
			</SettingsGroup>
		</div>
	</Sheet.Content>
</Sheet.Root>

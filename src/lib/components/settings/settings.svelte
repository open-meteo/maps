<script lang="ts">
	import CircleHelpIcon from '@lucide/svelte/icons/circle-question-mark';

	import { activeRenderer, helpOpen, sheet } from '#lib/stores/preferences.js';

	import Button from '#lib/components/ui/button/button.svelte';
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
			<!-- The help has no button on the map, so it leads the pane; it opens
			     over the map, and the pane makes way for it. A touch screen has
			     no keys, and no shortcuts to mention. -->
			<Button
				class="h-11 w-full cursor-pointer justify-start gap-2.5 text-base"
				onclick={() => {
					$sheet = false;
					$helpOpen = true;
				}}
			>
				<CircleHelpIcon class="size-5" />
				<span>Help<span class="pointer-coarse:hidden">&nbsp;and keyboard shortcuts</span></span>
				<Kbd.Root class="ml-auto pointer-coarse:hidden">h</Kbd.Root>
			</Button>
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
				<!-- Only the tiles of CPU rendering have a size to choose -->
				{#if $activeRenderer === 'cpu'}
					<TileSizeSettings />
				{/if}
				<CacheSettings />
				<EndpointSettings />
				<StateSettings />
			</SettingsGroup>
		</div>
	</Sheet.Content>
</Sheet.Root>

<script lang="ts">
	import { sheet } from '#lib/stores/preferences.js';

	import * as Sheet from '#lib/components/ui/sheet/index.js';

	import ArrowsSettings from './arrows-settings.svelte';
	import BasemapSettings from './basemap-settings.svelte';
	import CacheSettings from './cache-settings.svelte';
	import ContourSettings from './contour-settings.svelte';
	import EndpointSettings from './endpoint-settings.svelte';
	import GpuSettings from './gpu-settings.svelte';
	import GridSettings from './grid-settings.svelte';
	import InterpolationSettings from './interpolation-settings.svelte';
	import OpacitySetting from './opacity-setting.svelte';
	import PopupSettings from './popup-settings.svelte';
	import RendererSettings from './renderer-settings.svelte';
	import SeamlessBorderSettings from './seamless-border-settings.svelte';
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
			class="flex flex-col px-6 pt-12 pb-18 gap-2 min-h-full overflow-y-scroll overscroll-contain"
		>
			<UnitSettings />
			<RendererSettings />
			<GridSettings />
			<ArrowsSettings />
			<ContourSettings />
			<TileSizeSettings />
			<InterpolationSettings />
			<PopupSettings />
			<BasemapSettings />
			<WaterClipSetting />
			<SeamlessBorderSettings />
			<OpacitySetting />
			<GpuSettings />
			<CacheSettings />
			<EndpointSettings />
			<StateSettings />
		</div>
	</Sheet.Content>
</Sheet.Root>

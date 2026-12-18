<script lang="ts">
	import {
		DEFAULT_RENDERER,
		type Renderer,
		activeRenderer,
		gpuFailed,
		preferences,
		renderer
	} from '#lib/stores/preferences.js';
	import { defaultVectorOptions, vectorOptions } from '#lib/stores/vector.js';

	import Button from '#lib/components/ui/button/button.svelte';

	import { changeOMfileURL } from '#lib/layers.js';
	import { updateUrl } from '#lib/url.js';

	import SettingsSection from './settings-section.svelte';

	const setRenderer = (value: Renderer) => {
		if (value === $renderer && !$gpuFailed) return;
		// Picking a renderer after a GPU failure retries the GPU path.
		gpuFailed.set(false);
		renderer.set(value);
		updateUrl('renderer', value, DEFAULT_RENDERER);
		// The animated flow is a GPU pass: CPU tiles fall back to plain arrows,
		// so the setting follows rather than showing a style that cannot draw.
		if (value === 'cpu' && $vectorOptions.arrowStyle === 'particles') {
			$vectorOptions.arrowStyle = 'arrow';
			updateUrl('arrow_style', 'arrow', defaultVectorOptions.arrowStyle);
		}
		changeOMfileURL();
	};
</script>

<SettingsSection title="Rendering">
	<div class="mt-3 flex gap-3">
		<Button
			class="min-w-16 cursor-pointer {$renderer === 'auto' ? 'bg-primary' : 'bg-primary/75'}"
			onclick={() => setRenderer('auto')}>Auto</Button
		>
		<Button
			class="min-w-16 cursor-pointer {$renderer === 'gpu' ? 'bg-primary' : 'bg-primary/75'}"
			onclick={() => setRenderer('gpu')}>GPU</Button
		>
		<Button
			class="min-w-16 cursor-pointer {$renderer === 'cpu' ? 'bg-primary' : 'bg-primary/75'}"
			onclick={() => setRenderer('cpu')}>CPU</Button
		>
	</div>
	<p class="mt-2 text-xs opacity-75">
		{#if $gpuFailed}
			GPU rendering failed on this device, so this session renders everything as tiles on the CPU
			pipeline.
		{:else if $preferences.globe || $preferences.terrain}
			The GPU layers draw on the flat map only: with the globe or 3D terrain on, everything renders
			as tiles on the CPU pipeline.
		{:else if $activeRenderer === 'gpu'}
			Rasters, arrows, contour lines and the animated flow render as GPU layers; contour labels,
			wind barbs and grid points still come from CPU tiles.
		{:else if $renderer === 'auto'}
			The browser renders WebGL in software, where tiles are faster: everything renders as tiles on
			the CPU pipeline.
		{:else}
			Everything renders as tiles on the CPU pipeline.
		{/if}
	</p>
</SettingsSection>

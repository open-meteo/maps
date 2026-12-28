<script lang="ts">
	import { untrack } from 'svelte';
	import { get } from 'svelte/store';
	import { slide } from 'svelte/transition';

	import { clearBlockCache } from '@openmeteo/weather-map-layer';

	import { cacheMaxBytesMb, gpuCacheMb } from '#lib/stores/om-protocol-settings.js';
	import { activeRenderer } from '#lib/stores/preferences.js';

	import Button from '#lib/components/ui/button/button.svelte';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Label } from '#lib/components/ui/label/index.js';

	import SettingsSection from './settings-section.svelte';

	const appliedMaxBytes = get(cacheMaxBytesMb);
	const appliedGpuCache = get(gpuCacheMb);

	const reload = () => window.location.reload();

	let initialized = false;

	$effect(() => {
		const _maxBytes = $cacheMaxBytesMb;
		untrack(() => {
			if (initialized) {
				clearBlockCache();
			}
			initialized = true;
		});
	});
</script>

<SettingsSection title="Cache">
	<div class="mt-3 flex flex-col gap-3">
		<div class="flex items-center gap-3">
			<Label for="cache-max-bytes" class="w-28 shrink-0">Max Cache (MB)</Label>
			<Input
				id="cache-max-bytes"
				type="number"
				min={1}
				class="w-24 bg-background/60"
				bind:value={$cacheMaxBytesMb}
			/>
		</div>
		<!-- The VRAM texture cache only exists for the GPU layers. -->
		<div class="flex items-center gap-3 {$activeRenderer === 'cpu' ? 'opacity-50' : ''}">
			<Label for="gpu-cache-mb" class="w-28 shrink-0">GPU Cache (MB)</Label>
			<Input
				id="gpu-cache-mb"
				type="number"
				min={64}
				class="w-24 bg-background/60"
				disabled={$activeRenderer === 'cpu'}
				bind:value={$gpuCacheMb}
			/>
		</div>
		{#if $cacheMaxBytesMb !== appliedMaxBytes || $gpuCacheMb !== appliedGpuCache}
			<div transition:slide>
				<Button class="cursor-pointer self-start" onclick={reload}>Reload to apply</Button>
			</div>
		{/if}
	</div>
</SettingsSection>

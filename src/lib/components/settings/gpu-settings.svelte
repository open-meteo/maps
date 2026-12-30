<script lang="ts">
	import { gpuRenderOptions } from '#lib/stores/gpu-render.js';
	import { activeRenderer } from '#lib/stores/preferences.js';

	import * as Select from '#lib/components/ui/select/index.js';
	import { Switch } from '#lib/components/ui/switch/index.js';

	import { changeOMfileURL } from '#lib/layers.js';

	import SettingsRow from './settings-row.svelte';

	// 0 stands for every frame the display shows
	const frameRates = [
		{ value: 0, label: 'Display rate' },
		{ value: 60, label: '60 fps' },
		{ value: 30, label: '30 fps' },
		{ value: 20, label: '20 fps' }
	];
</script>

<!-- Only the GPU layers blend between time steps: tiles have nothing to set here -->
{#if $activeRenderer === 'gpu'}
	<SettingsRow label="Blend between time steps" for="temporal-blend">
		<Switch
			id="temporal-blend"
			class="cursor-pointer"
			bind:checked={$gpuRenderOptions.temporalBlend}
		/>
	</SettingsRow>
	<!-- Part of that blend: without it there is nothing to carry -->
	<SettingsRow
		label="Rain and cloud drift with the wind"
		for="advected-blend"
		disabled={!$gpuRenderOptions.temporalBlend}
	>
		<Switch
			id="advected-blend"
			class="cursor-pointer"
			disabled={!$gpuRenderOptions.temporalBlend}
			bind:checked={$gpuRenderOptions.advectedBlend}
			onCheckedChange={() => changeOMfileURL()}
		/>
	</SettingsRow>
	<!-- A lower rate spares a slow GPU or a battery: every frame of a blend redraws the whole map -->
	<SettingsRow
		label="Blend frame rate"
		for="blend-frame-rate"
		disabled={!$gpuRenderOptions.temporalBlend}
	>
		<Select.Root
			type="single"
			disabled={!$gpuRenderOptions.temporalBlend}
			value={String($gpuRenderOptions.maxBlendFps)}
			onValueChange={(v) => ($gpuRenderOptions.maxBlendFps = Number(v))}
		>
			<Select.Trigger
				id="blend-frame-rate"
				class="h-8 w-32 cursor-pointer bg-background/60 text-sm"
			>
				{frameRates.find((rate) => rate.value === $gpuRenderOptions.maxBlendFps)?.label ??
					`${$gpuRenderOptions.maxBlendFps} fps`}
			</Select.Trigger>
			<Select.Content class="z-110 border-none bg-glass/65 backdrop-blur-sm">
				{#each frameRates as { value, label } (value)}
					<Select.Item value={String(value)} {label} class="cursor-pointer text-sm" />
				{/each}
			</Select.Content>
		</Select.Root>
	</SettingsRow>
{/if}

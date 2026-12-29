<script lang="ts">
	import { gpuRenderOptions } from '#lib/stores/gpu-render.js';
	import { activeRenderer } from '#lib/stores/preferences.js';

	import { Switch } from '#lib/components/ui/switch/index.js';

	import SettingsRow from './settings-row.svelte';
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
{/if}

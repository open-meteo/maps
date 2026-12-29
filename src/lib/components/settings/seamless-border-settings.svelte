<script lang="ts">
	import { isSeamlessDomain } from '@openmeteo/weather-map-layer';

	import { preferences } from '#lib/stores/preferences.js';
	import { selectedDomain } from '#lib/stores/variables.js';

	import { Switch } from '#lib/components/ui/switch/index.js';

	import { updateSeamlessBorderLayer } from '#lib/layers.js';

	import SettingsRow from './settings-row.svelte';

	// Only a seamless domain has sub-domain borders to draw
	const isSeamless = $derived(isSeamlessDomain($selectedDomain));
</script>

{#if isSeamless}
	<SettingsRow label="Domain borders" for="seamless-borders">
		<Switch
			id="seamless-borders"
			bind:checked={$preferences.showSeamlessBorders}
			onCheckedChange={() => {
				updateSeamlessBorderLayer();
			}}
		/>
	</SettingsRow>
{/if}

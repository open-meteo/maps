<script lang="ts">
	import { opacity } from '#lib/stores/preferences.js';

	// Opacity is part of the raster frame identity, so a re-render swaps in a
	// frame with the new opacity — no full basemap style reload needed.
	import { changeOMfileURL } from '#lib/layers.js';

	import SettingsRow from './settings-row.svelte';
</script>

<SettingsRow label="Raster opacity" for="raster_opacity">
	<input
		id="raster_opacity"
		class="w-25 delay-75 duration-200"
		type="range"
		min="0"
		max="100"
		onchange={changeOMfileURL}
		bind:value={$opacity}
	/>
	<span class="w-7 text-right tabular-nums">{$opacity}</span>
</SettingsRow>

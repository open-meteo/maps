<script lang="ts">
	import { defaultPreferences, preferences } from '#lib/stores/preferences.js';

	import { Switch } from '#lib/components/ui/switch/index.js';

	import { reloadStyles } from '#lib/map-controls.js';
	import { updateUrl } from '#lib/url.js';

	import SettingsRow from './settings-row.svelte';

	const clipWater = $derived($preferences.clipWater);
</script>

<SettingsRow label="Clip water" for="clip_water">
	<Switch
		id="clip_water"
		bind:checked={$preferences.clipWater}
		onCheckedChange={() => {
			updateUrl('clip_water', String(clipWater), String(defaultPreferences.clipWater)); // different key,

			reloadStyles();
		}}
	/>
</SettingsRow>

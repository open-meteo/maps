<script lang="ts">
	import { preferences } from '#lib/stores/preferences.js';

	import Button from '#lib/components/ui/button/button.svelte';
	import { Switch } from '#lib/components/ui/switch/index.js';

	import { setGlobe, setHillshade, setTerrain } from '#lib/map-controls.js';
	import { THEMES, setTheme, themePreference } from '#lib/theme.js';

	import SettingsRow from './settings-row.svelte';

	const THEME_LABELS = { light: 'Light', system: 'System', dark: 'Dark' };
	const theme = $derived(themePreference());
</script>

<!-- What the map itself looks like, whatever weather is on it. Each has a
     shortcut key instead of a button on the map. -->
<SettingsRow label="Theme" key="t">
	<div class="flex gap-1.5">
		{#each THEMES as value (value)}
			<Button
				size="sm"
				class="cursor-pointer {theme === value ? 'bg-primary' : 'bg-primary/75'}"
				onclick={() => setTheme(value)}>{THEME_LABELS[value]}</Button
			>
		{/each}
	</div>
</SettingsRow>
<SettingsRow label="Globe" for="globe" key="o">
	<Switch id="globe" checked={$preferences.globe} onCheckedChange={setGlobe} />
</SettingsRow>
<SettingsRow label="Hillshade" for="hillshade" key="r">
	<Switch id="hillshade" checked={$preferences.hillshade} onCheckedChange={setHillshade} />
</SettingsRow>
<!-- 3D terrain builds on the hillshade -->
<SettingsRow label="3D terrain" for="terrain" disabled={!$preferences.hillshade}>
	<Switch
		id="terrain"
		checked={$preferences.terrain && $preferences.hillshade}
		disabled={!$preferences.hillshade}
		onCheckedChange={setTerrain}
	/>
</SettingsRow>

<script lang="ts">
	import { preferences } from '#lib/stores/preferences.js';

	import Button from '#lib/components/ui/button/button.svelte';
	import * as Kbd from '#lib/components/ui/kbd/index.js';
	import { Label } from '#lib/components/ui/label/index.js';
	import { Switch } from '#lib/components/ui/switch/index.js';

	import { setGlobe, setHillshade, setTerrain } from '#lib/map-controls.js';
	import { THEMES, setTheme, themePreference } from '#lib/theme.js';

	import SettingsSection from './settings-section.svelte';

	const THEME_LABELS = { light: 'Light', system: 'System', dark: 'Dark' };
	const theme = $derived(themePreference());
</script>

<!-- What the map itself looks like, whatever weather is on it. Each has a
     shortcut key instead of a button on the map. -->
<SettingsSection title="Map">
	<div class="mt-3 flex items-center gap-3">
		{#each THEMES as value (value)}
			<Button
				class="min-w-16 cursor-pointer {theme === value ? 'bg-primary' : 'bg-primary/75'}"
				onclick={() => setTheme(value)}>{THEME_LABELS[value]}</Button
			>
		{/each}
		<Kbd.Root class="ml-auto">t</Kbd.Root>
	</div>
	<div class="mt-3 flex items-center gap-3">
		<Switch id="globe" checked={$preferences.globe} onCheckedChange={setGlobe} />
		<Label for="globe" class="cursor-pointer">Globe</Label>
		<Kbd.Root class="ml-auto">o</Kbd.Root>
	</div>
	<div class="mt-3 flex items-center gap-3">
		<Switch id="hillshade" checked={$preferences.hillshade} onCheckedChange={setHillshade} />
		<Label for="hillshade" class="cursor-pointer">Hillshade</Label>
		<Kbd.Root class="ml-auto">r</Kbd.Root>
	</div>
	<div class="mt-3 flex items-center gap-3">
		<Switch
			id="terrain"
			checked={$preferences.terrain && $preferences.hillshade}
			disabled={!$preferences.hillshade}
			onCheckedChange={setTerrain}
		/>
		<Label for="terrain" class="cursor-pointer {$preferences.hillshade ? '' : 'opacity-50'}">
			3D terrain
		</Label>
	</div>
	<p class="mt-2 text-xs opacity-75">3D terrain builds on the hillshade.</p>
</SettingsSection>

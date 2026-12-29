<script lang="ts">
	import {
		type Basemap,
		DEFAULT_BASEMAP,
		basemap,
		basemapOpacity,
		imageryLabels
	} from '#lib/stores/preferences.js';

	import Button from '#lib/components/ui/button/button.svelte';
	import { Switch } from '#lib/components/ui/switch/index.js';

	import { reloadStyles } from '#lib/map-controls.js';
	import { updateUrl } from '#lib/url.js';

	import SettingsRow from './settings-row.svelte';
	import SettingsSection from './settings-section.svelte';

	const setBasemap = (value: Basemap) => {
		if (value === $basemap) return;
		basemap.set(value);
		updateUrl('basemap', value, DEFAULT_BASEMAP);
		// The imagery is part of the style, below the layers of the weather
		reloadStyles();
	};
</script>

<SettingsSection title="Basemap">
	<div class="mt-3 flex gap-3">
		<Button
			class="min-w-16 cursor-pointer {$basemap === 'map' ? 'bg-primary' : 'bg-primary/75'}"
			onclick={() => setBasemap('map')}>Map</Button
		>
		<Button
			class="min-w-16 cursor-pointer {$basemap === 'imagery' ? 'bg-primary' : 'bg-primary/75'}"
			onclick={() => setBasemap('imagery')}>Imagery</Button
		>
	</div>
	<div class="mt-2">
		<SettingsRow label="Opacity" for="basemap_opacity">
			<!-- The map follows the store while the slider moves (map-controls.ts) -->
			<input
				id="basemap_opacity"
				class="w-25 delay-75 duration-200"
				type="range"
				min="0"
				max="100"
				bind:value={$basemapOpacity}
			/>
			<span class="w-7 text-right tabular-nums">{$basemapOpacity}</span>
		</SettingsRow>
		{#if $basemap === 'imagery'}
			<SettingsRow label="Borders and labels" for="imagery_labels">
				<!-- Which layers of the map show is decided where the style is built -->
				<Switch id="imagery_labels" bind:checked={$imageryLabels} onCheckedChange={reloadStyles} />
			</SettingsRow>
		{/if}
	</div>
	<p class="mt-2 text-xs opacity-75">
		{#if $basemap === 'imagery'}
			Aerial and satellite imagery from
			<a class="underline" href="https://mapterhorn.com/" target="_blank" rel="noreferrer"
				>Mapterhorn</a
			>, faded towards the map beneath it by the slider. Borders and labels are white from 80%
			opacity on and black below.
		{:else}
			The plain map, in the light or dark colours of the page. The slider fades it; borders and
			labels stay.
		{/if}
	</p>
</SettingsSection>

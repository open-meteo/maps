<script lang="ts">
	import { get } from 'svelte/store';

	import { toast } from 'svelte-sonner';

	import { map, popup, popupMode } from '#lib/stores/map.js';
	import { desktop, preferences } from '#lib/stores/preferences.js';

	import { Label } from '#lib/components/ui/label/index.js';
	import { Switch } from '#lib/components/ui/switch/index.js';

	import { refreshPopup, renderPopup } from '#lib/popup.js';

	import SettingsSection from './settings-section.svelte';

	let popupOn = $state(!!$popupMode);
	let popupModeDrag = $state(!!$popupMode && $popupMode === 'drag');
</script>

<SettingsSection title="Popup settings">
	<div class="mt-3 flex gap-3">
		<Switch
			id="popup_on"
			class="cursor-pointer"
			bind:checked={popupOn}
			onCheckedChange={() => {
				const p = get(popup);
				let lastLngLat;
				if (p) {
					lastLngLat = p.getPosition();
				}

				if (get(popupMode) === null) {
					if (desktop.current) {
						popupMode.set('follow');
					} else {
						popupMode.set('drag');
					}
				} else if (get(popupMode) === 'drag' || get(popupMode) === 'follow') {
					popupMode.set(null);
				}

				popupModeDrag = !!$popupMode && $popupMode === 'drag';
				toast.info('Popup: ' + (popupOn ? 'On' : 'Off'));

				renderPopup(lastLngLat ?? $map.getView().getCenter() ?? [0, 0]);
			}}
		/>
		<Label class="cursor-pointer" for="popup_mode">Popup</Label>
	</div>
	<div class="mt-3 flex gap-3">
		<Switch
			id="popup_mode"
			class="cursor-pointer"
			disabled={!desktop.current || !$popupMode}
			bind:checked={popupModeDrag}
			onCheckedChange={() => {
				if ($popupMode === 'drag') {
					popupMode.set('follow');
				} else if ($popupMode === 'follow') {
					popupMode.set('drag');
				}
				popupModeDrag = !!$popupMode && $popupMode === 'drag';
				toast.info(
					'Popup mode: ' +
						($popupMode ? ($popupMode === 'follow' ? 'Follows mouse' : 'Draggable') : 'Off')
				);
			}}
		/>
		<Label class="cursor-pointer" for="popup_mode"
			>Popup mode: {$popupMode
				? $popupMode === 'follow'
					? 'Follows mouse'
					: 'Draggable'
				: 'Off'}</Label
		>
	</div>
	<div class="mt-3 flex gap-3">
		<Switch
			id="popup_cell"
			class="cursor-pointer"
			disabled={!$popupMode}
			bind:checked={$preferences.popupGridCell}
			onCheckedChange={(checked) => {
				toast.info('Grid cell highlight: ' + (checked ? 'On' : 'Off'));
				refreshPopup();
			}}
		/>
		<Label class="cursor-pointer" for="popup_cell"
			>Grid cell highlight {$preferences.popupGridCell ? 'on' : 'off'}</Label
		>
	</div>
</SettingsSection>

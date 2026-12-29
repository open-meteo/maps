<script lang="ts">
	import { get } from 'svelte/store';

	import { toast } from 'svelte-sonner';

	import { map, popup, popupMode } from '#lib/stores/map.js';
	import { desktop, preferences } from '#lib/stores/preferences.js';

	import { Switch } from '#lib/components/ui/switch/index.js';

	import { refreshPopup, renderPopup } from '#lib/popup.js';

	import SettingsRow from './settings-row.svelte';
	import SettingsSection from './settings-section.svelte';

	let popupOn = $state(!!$popupMode);
	let popupModeDrag = $state(!!$popupMode && $popupMode === 'drag');
</script>

<SettingsSection title="Popup">
	<SettingsRow label="Show the popup" for="popup_on" key="p">
		<Switch
			id="popup_on"
			class="cursor-pointer"
			bind:checked={popupOn}
			onCheckedChange={() => {
				const p = get(popup);
				let lastLngLat;
				if (p) {
					lastLngLat = p.getLngLat();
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

				renderPopup(lastLngLat ?? $map.getCenter());
			}}
		/>
	</SettingsRow>
	<SettingsRow
		label={$popupMode === 'follow' ? 'Draggable (now follows the mouse)' : 'Draggable'}
		for="popup_mode"
		disabled={!desktop.current || !$popupMode}
	>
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
	</SettingsRow>
	<SettingsRow label="Grid cell highlight" for="popup_cell" key="g" disabled={!$popupMode}>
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
	</SettingsRow>
</SettingsSection>

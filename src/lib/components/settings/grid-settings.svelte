<script lang="ts">
	import { toast } from 'svelte-sonner';

	import { vectorOptions } from '#lib/stores/vector.js';

	import { Switch } from '#lib/components/ui/switch/index.js';

	import { changeOMfileURL } from '#lib/layers.js';
	import { updateUrl } from '#lib/url.js';

	import SettingsRow from './settings-row.svelte';

	let grid = $derived($vectorOptions.grid);
</script>

<SettingsRow label="Grid points" for="grid">
	<Switch
		id="grid"
		class="cursor-pointer"
		bind:checked={$vectorOptions.grid}
		onCheckedChange={() => {
			updateUrl('grid', String(grid));

			changeOMfileURL();
			toast.info('Grid turned ' + (grid ? 'on' : 'off'));
		}}
	/>
</SettingsRow>

<script lang="ts">
	import { onDestroy, onMount } from 'svelte';

	import { ModeWatcher } from 'mode-watcher';
	import { toast } from 'svelte-sonner';

	import { updated } from '$app/state';

	import { timeSelectorCollapsed } from '#lib/stores/preferences.js';
	import { now } from '#lib/stores/time.js';

	import { Toaster } from '#lib/components/ui/sonner/index.js';

	import { METADATA_REFRESH_INTERVAL, MILLISECONDS_PER_MINUTE } from '#lib/constants.js';
	import { getInitialMetaData } from '#lib/metadata.js';

	let { children } = $props();

	let metaDataInterval: ReturnType<typeof setInterval>;
	let updateNowInterval: ReturnType<typeof setTimeout> | undefined;
	onMount(() => {
		if (metaDataInterval) clearInterval(metaDataInterval);
		metaDataInterval = setInterval(() => {
			getInitialMetaData();
		}, METADATA_REFRESH_INTERVAL);

		if (updateNowInterval) clearInterval(updateNowInterval);
		updateNowInterval = setInterval(() => {
			$now = new Date();
		}, MILLISECONDS_PER_MINUTE);
	});

	onDestroy(() => {
		if (metaDataInterval) clearInterval(metaDataInterval);
	});

	// `updated` flips once the polled _app/version.json reports a newer build
	// (see svelte.config.js); it never flips back, so this fires at most once.
	$effect(() => {
		if (!updated.current) return;
		toast('Open-Meteo Maps has been updated', {
			description: 'A newer version is available.',
			duration: Infinity,
			action: { label: 'Reload', onClick: () => location.reload() }
		});
	});
</script>

<!-- Above the time selector and its time label, which a toast would cover and take the touches of -->
<Toaster
	closeButton={true}
	richColors={true}
	offset={{ bottom: '125px', right: '10px' }}
	mobileOffset={{ bottom: $timeSelectorCollapsed ? '107px' : '154px' }}
/>

{@render children()}
<!-- theme colours are --background from styles.css, tinting the browser bar and the installed app's title bar -->
<ModeWatcher themeColors={{ light: '#ffffff', dark: '#020618' }} />

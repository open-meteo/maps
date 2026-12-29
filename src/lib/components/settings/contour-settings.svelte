<script lang="ts">
	import { toast } from 'svelte-sonner';

	import { activeChart, applyContourIntervalToActiveChart } from '#lib/stores/chart.js';
	import { vectorOptions } from '#lib/stores/vector.js';

	import { Input } from '#lib/components/ui/input/index.js';
	import { Label } from '#lib/components/ui/label/index.js';
	import { Switch } from '#lib/components/ui/switch/index.js';

	import { changeOMfileURL } from '#lib/layers.js';

	import SettingsRow from './settings-row.svelte';
	import SettingsSection from './settings-section.svelte';

	// Whether contours are drawn is decided per source in the chart editor;
	// the interval settings only matter while some source draws them
	let contours = $derived($activeChart.sources.some((source) => source.contours));
	let breakpoints = $derived($vectorOptions.breakpoints);

	const handleContourIntervalChange = () => {
		if (contours) {
			applyContourIntervalToActiveChart();
			changeOMfileURL();
		}
	};
</script>

<SettingsSection title="Contours">
	<SettingsRow label="Interval on the colour scale's breakpoints" for="breakpoints">
		<Switch
			id="breakpoints"
			class="cursor-pointer"
			bind:checked={$vectorOptions.breakpoints}
			onCheckedChange={() => {
				if (contours) {
					applyContourIntervalToActiveChart();
					changeOMfileURL();
					toast.info('Contour interval on colorscale turned ' + (breakpoints ? 'on' : 'off'));
				}
			}}
		/>
	</SettingsRow>
	<div class="mt-3 flex gap-3 duration-300 {breakpoints ? 'opacity-50' : ''}">
		<input
			disabled={breakpoints}
			id="interval_slider"
			class="w-25 delay-75 duration-200"
			type="range"
			min="0"
			max="50"
			bind:value={$vectorOptions.contourInterval}
			onchange={handleContourIntervalChange}
		/>
		<Label for="interval">Contouring interval:</Label>
		<Input
			id="interval"
			class="w-20 bg-background/60"
			step="0.5"
			bind:value={$vectorOptions.contourInterval}
			onchange={handleContourIntervalChange}
		/>
	</div>
</SettingsSection>

<script lang="ts">
	import { toast } from 'svelte-sonner';

	import { activeChart, applyContourIntervalToActiveChart } from '#lib/stores/chart.js';
	import { vectorOptions } from '#lib/stores/vector.js';

	import { Input } from '#lib/components/ui/input/index.js';
	import { Label } from '#lib/components/ui/label/index.js';
	import { Switch } from '#lib/components/ui/switch/index.js';

	import { changeOMfileURL } from '#lib/layers.js';
	import { RAIN_SNOW } from '#lib/precipitation-phase/model.js';

	import SettingsSection from './settings-section.svelte';

	// The phase boundary follows the snowline and has no adjustable interval.
	const contours = $derived(
		$activeChart.sources.some((source) => source.contours && source.variable !== RAIN_SNOW)
	);
	const phaseOnly = $derived(
		!contours &&
			$activeChart.sources.some((source) => source.variable === RAIN_SNOW && source.contours)
	);
	let breakpoints = $derived($vectorOptions.breakpoints);

	const handleContourIntervalChange = () => {
		if (contours) {
			applyContourIntervalToActiveChart();
			changeOMfileURL();
		}
	};
</script>

<SettingsSection
	title="Contour settings"
	disabled={phaseOnly}
	note="The rain–snow boundary follows the forecast snowfall height and has no contour interval."
>
	<div class="mt-3 flex gap-3">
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
		<Label class="cursor-pointer" for="breakpoints"
			>Interval on breakpoints {breakpoints ? 'on' : 'off'}</Label
		>
	</div>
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

<script lang="ts">
	import { slide } from 'svelte/transition';

	import {
		type EndpointMode,
		apiQuota,
		endpointChoice,
		liveQuota,
		quotaWindowLabel,
		rateLimitOptions,
		s3Fallback,
		setEndpointMode
	} from '#lib/stores/request-counter.js';

	import { Input } from '#lib/components/ui/input/index.js';
	import { Label } from '#lib/components/ui/label/index.js';
	import * as Select from '#lib/components/ui/select/index.js';
	import { Switch } from '#lib/components/ui/switch/index.js';

	import { BASE_URI, DATA_SPATIAL_BASE_URI, S3_BASE_URI } from '#lib/helpers.js';

	import SettingsSection from './settings-section.svelte';

	// The known endpoints, skipping whichever one BASE_URI already is (in dev a
	// VITE_DATA_BASE_URI override can point the default at S3 or localhost).
	const endpointOptions: { value: EndpointMode; label: string }[] = [
		{ value: 'default' as EndpointMode, label: new URL(BASE_URI).host },
		{ value: 'data-spatial' as EndpointMode, label: new URL(DATA_SPATIAL_BASE_URI).host },
		{ value: 's3' as EndpointMode, label: new URL(S3_BASE_URI).host },
		{ value: 'custom' as EndpointMode, label: 'Custom' }
	].filter((option, i) => i === 0 || option.label !== new URL(BASE_URI).host);

	// The quota as the data API last reported it; every response renews it
	const quota = $derived(liveQuota($apiQuota, Date.now()));
</script>

<SettingsSection title="Data endpoint">
	<div class="mt-3 flex flex-col gap-3">
		<Select.Root
			type="single"
			value={$endpointChoice.mode}
			onValueChange={(v) => {
				if (v) setEndpointMode(v as EndpointMode);
			}}
		>
			<Select.Trigger class="w-full bg-background/60" aria-label="Select data endpoint">
				{endpointOptions.find((o) => o.value === $endpointChoice.mode)?.label ??
					new URL(BASE_URI).host}
			</Select.Trigger>
			<Select.Content class="z-110 border-none bg-glass/65 backdrop-blur-sm min-w-25">
				{#each endpointOptions as option (option.value)}
					<Select.Item value={option.value}>{option.label}</Select.Item>
				{/each}
			</Select.Content>
		</Select.Root>
		{#if $endpointChoice.mode === 'custom'}
			<div class="flex flex-col gap-1.5" transition:slide>
				<Label for="custom-endpoint">Custom URI</Label>
				<Input
					id="custom-endpoint"
					type="text"
					placeholder="https://host/data_spatial"
					class="w-full bg-background/60"
					bind:value={$endpointChoice.customUri}
				/>
			</div>
		{/if}
		<div class="flex gap-3">
			<Switch
				id="rate-limit-auto-switch"
				class="cursor-pointer"
				bind:checked={$rateLimitOptions.autoSwitch}
			/>
			<Label for="rate-limit-auto-switch" class="cursor-pointer">
				Switch to S3 automatically when rate limited
			</Label>
		</div>
		<div class="flex gap-3">
			<Switch
				id="rate-limit-notifications"
				class="cursor-pointer"
				bind:checked={$rateLimitOptions.notifications}
			/>
			<Label for="rate-limit-notifications" class="cursor-pointer">Rate limit notifications</Label>
		</div>
		<div class="text-xs text-foreground/70 flex flex-col gap-0.5">
			{#if quota}
				<div>
					{`API calls ${quotaWindowLabel(quota.windowSeconds)}`.trim()}: {Math.ceil(
						quota.limit - quota.remaining
					).toLocaleString()} / {quota.limit.toLocaleString()}, resets at {new Date(
						quota.resetAt
					).toLocaleTimeString()}
				</div>
			{/if}
			{#if $s3Fallback.activeUntil > Date.now()}
				<div>
					Auto-switched to the S3 endpoint until {new Date(
						$s3Fallback.activeUntil
					).toLocaleTimeString()}
				</div>
			{/if}
		</div>
	</div>
</SettingsSection>

<script lang="ts">
	import CalendarClockIcon from '@lucide/svelte/icons/calendar-clock';

	import { now, time } from '#lib/stores/time.js';

	import * as Popover from '#lib/components/ui/popover/index.js';

	import { pad } from '#lib/helpers.js';
	import { formatLocalDate, formatLocalTime, formatUTCOffset } from '#lib/time-format.js';
	import { jumpToNow, selectDateTime, timeBounds } from '#lib/time-navigation.js';

	interface Props {
		disabled: boolean;
	}
	let { disabled }: Props = $props();

	const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

	/** The value of a datetime-local input: local time, without a zone. */
	const inputValue = (date: Date): string =>
		`${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${formatLocalTime(date)}`;

	let open = $state(false);
	// What is typed in; the selected time whenever the picker opens
	let value = $state('');

	const go = (event: SubmitEvent) => {
		event.preventDefault();
		// A string without a zone is read as local time, like it was typed in
		const date = new Date(value);
		if (Number.isNaN(date.getTime())) return;
		open = false;
		void selectDateTime(date);
	};
</script>

<Popover.Root
	bind:open
	onOpenChange={(opened) => {
		if (opened) value = inputValue($time);
	}}
>
	<Popover.Trigger
		class="flex h-6 cursor-pointer items-center gap-1.5 rounded-full px-2 text-xs tabular-nums hover:bg-foreground/10 md:h-5.5"
		aria-label="Go to a date and time"
		title="Go to a date and time"
		{disabled}
	>
		<CalendarClockIcon size={14} strokeWidth={2} class="text-foreground/70" />
		<!-- Left out where the row has no room for it, between a phone's two rows and a wide screen -->
		<span class="md:max-lg:hidden">
			{formatLocalDate($time)}-{$time.getFullYear()}
			{formatLocalTime($time)}
		</span>
		<span class="hidden text-foreground/50 xl:inline">UTC{formatUTCOffset($now)}</span>
	</Popover.Trigger>
	<!-- Above the colour scale, which a narrow screen has right over the button -->
	<Popover.Content
		class="z-70 w-auto rounded-xl border-foreground/10 bg-glass/85 p-3 backdrop-blur-md"
		side="top"
		align="start"
		sideOffset={10}
		collisionPadding={8}
	>
		<form class="flex flex-col gap-2.5 text-xs" onsubmit={go}>
			<label class="flex flex-col gap-1.5 font-medium">
				Go to date and time
				<input
					type="datetime-local"
					class="h-8 rounded-md border border-foreground/15 bg-background/60 px-2 text-sm font-normal tabular-nums focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
					bind:value
					min={$timeBounds.earliest ? inputValue($timeBounds.earliest) : undefined}
					max={$timeBounds.latest ? inputValue($timeBounds.latest) : undefined}
					required
				/>
			</label>
			<div class="flex items-center justify-between gap-2">
				<button
					type="button"
					class="h-7 cursor-pointer rounded-md px-2.5 hover:bg-foreground/10"
					onclick={() => {
						open = false;
						jumpToNow();
					}}
				>
					Now
				</button>
				<button
					type="submit"
					class="h-7 cursor-pointer rounded-md bg-foreground px-3 font-medium text-background hover:bg-foreground/85"
				>
					Go
				</button>
			</div>
			<div class="text-[11px] text-foreground/55">
				Local time: {timeZone} (UTC{formatUTCOffset($now)})
			</div>
		</form>
	</Popover.Content>
</Popover.Root>

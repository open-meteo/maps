import { SvelteDate } from 'svelte/reactivity';

/**
 * Finds the closest timestep that is less than or equal to the given date
 * @param date - The target date to find a timestep for
 * @param timeSteps - Array of available timesteps (sorted chronologically)
 * @returns The closest timestep or undefined if none found
 */
export const findTimeStep = (
	date: Date | SvelteDate,
	timeSteps: Date[] | SvelteDate[] | undefined
): Date | SvelteDate | undefined => {
	if (!timeSteps || timeSteps.length === 0) {
		return undefined;
	}

	const targetTime = date.getTime();
	return timeSteps.reduce((closest, current) => {
		const closestDelta = Math.abs(closest.getTime() - targetTime);
		const currentDelta = Math.abs(current.getTime() - targetTime);
		return currentDelta < closestDelta ? current : closest;
	});
};

/**
 * The same local time of day `months` months before `date`, on the last day
 * of the month when the day does not exist there (31 March, 1 month: 28 or
 * 29 February rather than the early March that Date.setMonth would give).
 */
export const monthsBefore = (date: Date, months: number): Date => {
	const result = new Date(date);
	result.setDate(1);
	result.setMonth(result.getMonth() - months);
	const daysInMonth = new Date(result.getFullYear(), result.getMonth() + 1, 0).getDate();
	result.setDate(Math.min(date.getDate(), daysInMonth));
	return result;
};

/** A local calendar day of the timeline with the ticks drawn in it. */
export interface TimelineDay {
	/** Local midnight the day starts at. */
	start: SvelteDate;
	ticks: SvelteDate[];
}

/**
 * The local days the time steps fall on, each with a tick every `stepMs`.
 *
 * Ticks lie on the grid of the data, not on the local clock: in a time zone
 * half an hour off UTC the hourly steps of a model fall on the half hours, and
 * ticks on the full hours would never meet a step. A day runs from one local
 * midnight to the next, so it holds an hour less or more when the clocks
 * change, instead of doubling or dropping a tick.
 */
export const timelineDays = (timeSteps: Date[] | undefined, stepMs: number): TimelineDay[] => {
	if (!timeSteps?.length) return [];
	const anchor = timeSteps[0].getTime();
	const days: TimelineDay[] = [];
	for (const timeStep of timeSteps) {
		const start = new SvelteDate(timeStep);
		start.setHours(0, 0, 0, 0);
		if (days.some((day) => day.start.getTime() === start.getTime())) continue;

		const end = new Date(start);
		end.setDate(end.getDate() + 1);
		// First instant of the day that is a whole number of steps from the data
		const offset = (((anchor - start.getTime()) % stepMs) + stepMs) % stepMs;
		const ticks: SvelteDate[] = [];
		for (let time = start.getTime() + offset; time < end.getTime(); time += stepMs) {
			ticks.push(new SvelteDate(time));
		}
		days.push({ start, ticks });
	}
	return days;
};

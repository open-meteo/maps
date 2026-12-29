import { setMode, userPrefersMode } from 'mode-watcher';

/** The themes a visitor can pick, in the order a shortcut walks through them. */
export const THEMES = ['light', 'system', 'dark'] as const;
export type Theme = (typeof THEMES)[number];

/** The picked theme; 'system' follows the device. Reactive in components. */
export const themePreference = (): Theme =>
	THEMES.includes(userPrefersMode.current as Theme) ? (userPrefersMode.current as Theme) : 'system';

/**
 * Pick a theme. The basemap is not reloaded from here: the page reloads its
 * style whenever the resolved mode drifts from the one applied, so picking
 * 'system' on a dark device while already dark reloads nothing.
 */
export const setTheme = (theme: Theme): void => setMode(theme);

/** The next theme of the cycle, returned for a message about it. */
export const cycleTheme = (): Theme => {
	const next = THEMES[(THEMES.indexOf(themePreference()) + 1) % THEMES.length];
	setTheme(next);
	return next;
};

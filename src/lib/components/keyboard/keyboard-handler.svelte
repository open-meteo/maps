<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { get } from 'svelte/store';

	import { toast } from 'svelte-sonner';

	import { browser } from '$app/env';

	import { toggleCompare } from '#lib/stores/compare.js';
	import { animationToggle, timeSelectorActions } from '#lib/stores/keyboard.js';
	import { popup, popupMode } from '#lib/stores/map.js';
	import {
		desktop,
		helpOpen,
		preferences,
		sheet,
		timeSelectorCollapsed
	} from '#lib/stores/preferences.js';
	import {
		domain,
		domainSelectionOpen,
		pressureLevelsSelectionOpen,
		variableSelectionExtended,
		variableSelectionOpen
	} from '#lib/stores/variables.js';

	import { setGlobe, setHillshade } from '#lib/map-controls.js';
	import { refreshPopup, switchPopupMode } from '#lib/popup.js';
	import { cycleTheme } from '#lib/theme.js';

	// How long the variable panel takes to slide in (selection-panel.svelte).
	// What opens from it is placed by where its button is at that moment.
	const PANEL_SLIDE_MS = 300;

	/** Run `action` on the variable panel, sliding it in first where it is closed. */
	const onPanel = (action: () => void) => {
		if (get(variableSelectionExtended)) {
			action();
			return;
		}
		variableSelectionExtended.set(true);
		setTimeout(action, PANEL_SLIDE_MS);
	};

	const keyDownEvent = (event: KeyboardEvent) => {
		// Ignore shortcuts when focus is inside an editable element, except for Escape
		const target = event.target as HTMLElement;
		const isEditable =
			target instanceof HTMLInputElement ||
			target instanceof HTMLTextAreaElement ||
			target instanceof HTMLSelectElement ||
			target.isContentEditable;
		if (isEditable && event.key !== 'Escape') return;
		// With ctrl, alt or the command key a letter belongs to the browser
		// (print, find, copy); only the arrow keys take ctrl here
		if ((event.ctrlKey || event.metaKey || event.altKey) && event.key.length === 1) return;

		// Help Dialog and Popup actions
		if (event.key === 'h') {
			helpOpen.set(!get(helpOpen));
			return;
		}

		if (event.key === 'p') {
			switchPopupMode();
			const mode = get(popupMode);
			toast.info(
				'Popup mode: ' + (mode ? (mode === 'follow' ? 'Follows mouse' : 'Draggable') : 'Off')
			);
			return;
		}

		if (event.key === 'g') {
			// Like its settings switch, the highlight is only toggled while there
			// is a popup to outline the cell of
			if (!get(popupMode)) {
				toast.info('Grid cell highlight needs the popup (p)');
				return;
			}
			preferences.update((prefs) => ({ ...prefs, popupGridCell: !prefs.popupGridCell }));
			toast.info('Grid cell highlight: ' + (get(preferences).popupGridCell ? 'On' : 'Off'));
			refreshPopup();
			return;
		}

		// What the settings pane has a switch for, and the buttons on the map
		if (event.key === 's') {
			sheet.set(!get(sheet));
			return;
		}
		if (event.key === 't') {
			toast.info('Theme: ' + cycleTheme());
			return;
		}
		if (event.key === 'o') {
			const on = !get(preferences).globe;
			setGlobe(on);
			toast.info('Globe: ' + (on ? 'On' : 'Off'));
			return;
		}
		if (event.key === 'r') {
			const on = !get(preferences).hillshade;
			setHillshade(on);
			toast.info('Hillshade: ' + (on ? 'On' : 'Off'));
			return;
		}
		if (event.key === 'x') {
			toggleCompare(get(domain));
			return;
		}
		if (event.key === 'f') {
			// Only a narrow screen folds its time selector
			if (!desktop.current) timeSelectorCollapsed.update((collapsed) => !collapsed);
			return;
		}
		if (event.key === ' ') {
			// On a button, a switch or a link the space bar presses that
			if (target.closest('button, a, [role="button"], [role="switch"], [role="option"]')) return;
			// Not a page scroll
			event.preventDefault();
			get(animationToggle)?.();
			return;
		}

		if (event.key === 'Escape') {
			popupMode.set(null);
			const p = get(popup);
			if (p) p.remove();
			popup.set(undefined);
			toast.dismiss();
			// The panel's search field takes Escape first and stops it there, so a
			// query is cleared before a second press collapses the panel
			variableSelectionExtended.set(false);
			return;
		}

		// Variable Selection Navigation
		const selectionOverlayOpen =
			get(variableSelectionOpen) || get(domainSelectionOpen) || get(pressureLevelsSelectionOpen);

		// Unlike its neighbours below, `v` opens the panel, so it cannot require
		// the panel to be open already
		if (event.key === 'v' && !selectionOverlayOpen && !event.ctrlKey) {
			event.preventDefault();
			variableSelectionExtended.set(true);
			// The panel stays rendered while collapsed (it slides off-screen), so
			// the field is there to focus; preventScroll keeps that offset from
			// dragging the viewport along
			const searchInput = document.querySelector('[data-panel-search]') as HTMLElement | null;
			searchInput?.focus({ preventScroll: true });
			return;
		}

		// The other keys of the panel bring it in first where it is closed
		if (!selectionOverlayOpen && !event.ctrlKey) {
			if (event.key === 'a') {
				// Routed through the panel's button rather than the dialog's open
				// flag: the flag alone opens a dialog whose picks go nowhere, since
				// the panel owns the add-to-chart handler
				event.preventDefault();
				onPanel(() => {
					const addButton = document.querySelector('[data-add-variable]') as HTMLElement | null;
					addButton?.click();
				});
				return;
			}
			if (event.key === 'd') {
				onPanel(() => domainSelectionOpen.set(true));
				return;
			}
			if (event.key === 'l') {
				// Only when a level selector is rendered, else the open flag
				// would stay stuck and block the other shortcuts. The panel is
				// rendered while it is closed too, so this can tell beforehand.
				if (document.querySelector('[data-level-select]')) {
					onPanel(() => pressureLevelsSelectionOpen.set(true));
				}
				return;
			}
		}

		// Time Selector Navigation
		const canNavigateTime = !(get(domainSelectionOpen) || get(variableSelectionOpen));
		if (canNavigateTime) {
			const isTimeAction = [
				'ArrowLeft',
				'ArrowRight',
				'ArrowDown',
				'ArrowUp',
				'c',
				'm',
				'n'
			].includes(event.key);
			if (!isTimeAction) return;

			const { timeNavigationDisabled } = get(timeSelectorActions);

			if (timeNavigationDisabled && event.key !== 'm') return;

			const actions = get(timeSelectorActions);
			if (event.key === 'ArrowLeft')
				(event.ctrlKey ? actions.previousModel : actions.previousHour)?.();
			else if (event.key === 'ArrowRight')
				(event.ctrlKey ? actions.nextModel : actions.nextHour)?.();
			else if (event.key === 'ArrowDown') actions.previousDay?.();
			else if (event.key === 'ArrowUp') actions.nextDay?.();
			else if (event.key === 'c') actions.jumpToCurrentTime?.();
			else if (event.key === 'm') actions.toggleModelRunLock?.();
			else if (event.key === 'n') actions.setLatestModelRun?.();
		}
	};

	onMount(() => {
		if (browser) window.addEventListener('keydown', keyDownEvent);
	});

	onDestroy(() => {
		if (browser) window.removeEventListener('keydown', keyDownEvent);
	});
</script>

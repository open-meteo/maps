// Raises the map attribution above the time selector when the two would
// overlap at the bottom of the screen. On wide screens where there is enough
// room next to the time selector, the attribution stays in the corner.
import { browser } from '$app/env';

const RAISED_CLASS = 'attrib-raised';
// Breathing room between the attribution and the time selector's shadow.
const OVERLAP_MARGIN = 12;

// Width of the attribution with its text showing. It folds to a button that a
// click opens again, and where it sits must not depend on that: it would jump
// between the corner and the raised position with every click. So the open
// width counts while it is folded too.
let openWidth = 0;

let resizeObserver: ResizeObserver | undefined;
let listenerController: AbortController | undefined;

const updateOverlap = () => {
	if (!browser) {
		return;
	}
	const attribution = document.querySelector('.maplibregl-ctrl-bottom-right');
	const timeSelector = document.querySelector('.time-selector-container');
	if (!attribution || !timeSelector) return;

	const attributionRect = attribution.getBoundingClientRect();
	const selectorRect = timeSelector.getBoundingClientRect();
	const control = attribution.querySelector('.maplibregl-ctrl-attrib');
	const folded =
		!!control?.classList.contains('maplibregl-compact') &&
		!control.classList.contains('maplibregl-compact-show');
	if (!folded) openWidth = attributionRect.width;
	// Compare horizontal extents only: raising the attribution changes its
	// vertical position, so a vertical check would toggle itself back off.
	const overlaps =
		attributionRect.right - Math.max(openWidth, attributionRect.width) <
			selectorRect.right + OVERLAP_MARGIN &&
		attributionRect.right > selectorRect.left - OVERLAP_MARGIN;
	document.body.classList.toggle(RAISED_CLASS, overlaps);
};

export const watchAttributionOverlap = () => {
	if (!browser) {
		return;
	}
	const attribution = document.querySelector('.maplibregl-ctrl-bottom-right');
	const timeSelector = document.querySelector('.time-selector-container');
	if (!attribution || !timeSelector) return;

	// Reacts to attribution text changes (style/source updates) and to the time
	// selector growing once metadata loads or the 75vw cap kicks in.
	resizeObserver = new ResizeObserver(updateOverlap);
	resizeObserver.observe(attribution);
	resizeObserver.observe(timeSelector);

	// Both elements can keep their size while the gap between them changes.
	listenerController = new AbortController();
	window.addEventListener('resize', updateOverlap, { signal: listenerController.signal });

	updateOverlap();
};

export const unwatchAttributionOverlap = () => {
	if (!browser) {
		return;
	}
	resizeObserver?.disconnect();
	resizeObserver = undefined;
	listenerController?.abort();
	listenerController = undefined;
	openWidth = 0;
	document.body.classList.remove(RAISED_CLASS);
};

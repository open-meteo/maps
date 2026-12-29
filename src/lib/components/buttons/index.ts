import { get } from 'svelte/store';

import { clippingPanelOpen } from '#lib/stores/clipping.js';
import { compareDomain, toggleCompare } from '#lib/stores/compare.js';
import {
	formatCoordinates,
	locating,
	locationSearchOpen,
	selectedLocation
} from '#lib/stores/location.js';
import { omProtocolSettings } from '#lib/stores/om-protocol-settings.js';
import { sheet } from '#lib/stores/preferences.js';
import { domain } from '#lib/stores/variables.js';

export class SettingsButton {
	onAdd() {
		const div = document.createElement('div');
		div.title = 'Settings (S)';
		div.className = 'maplibregl-ctrl maplibregl-ctrl-group';
		div.innerHTML = `<button style="display:flex;justify-content:center;align-items:center;">
				<svg xmlns="http://www.w3.org/2000/svg" opacity="0.75" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-settings-icon lucide-settings"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/></svg>
       </button>`;
		div.addEventListener('contextmenu', (e) => e.preventDefault());
		div.addEventListener('click', () => {
			sheet.set(!get(sheet));
		});

		return div;
	}
	onRemove() {}
}

export class LocationSearchButton {
	private selectedLocationSubscription: () => void = () => {};

	onAdd() {
		const div = document.createElement('div');
		div.className = 'maplibregl-ctrl maplibregl-ctrl-group';

		const searchSVG = `<button style="display:flex;justify-content:center;align-items:center;">
			<svg xmlns="http://www.w3.org/2000/svg" opacity="0.75" stroke-width="1.2" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-search-icon lucide-search"><path d="m21 21-4.34-4.34"/><circle cx="11" cy="11" r="8"/></svg>
			</button>`;
		const searchActiveSVG = `<button style="display:flex;justify-content:center;align-items:center;color:rgb(51,181,229);">
			<svg xmlns="http://www.w3.org/2000/svg" opacity="1" stroke-width="1.2" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-search-icon lucide-search"><path d="m21 21-4.34-4.34"/><circle cx="11" cy="11" r="8"/></svg>
			</button>`;

		// Lit like the other buttons with something set, a place or the visitor's
		// own position; the title names it
		const refresh = () => {
			const location = get(selectedLocation);
			div.title = location
				? `Location: ${location.name ?? formatCoordinates(location)}`
				: get(locating)
					? 'Location: my position'
					: 'Search location or show my position';
			div.innerHTML = location || get(locating) ? searchActiveSVG : searchSVG;
		};
		const unsubscribeLocation = selectedLocation.subscribe(refresh);
		const unsubscribeLocating = locating.subscribe(refresh);
		this.selectedLocationSubscription = () => {
			unsubscribeLocation();
			unsubscribeLocating();
		};

		div.addEventListener('contextmenu', (e) => e.preventDefault());
		div.addEventListener('click', () => {
			locationSearchOpen.set(!get(locationSearchOpen));
		});
		return div;
	}
	onRemove() {
		this.selectedLocationSubscription();
	}
}

export class CompareButton {
	private compareDomainSubscription: () => void = () => {};

	onAdd() {
		const div = document.createElement('div');
		div.className = 'maplibregl-ctrl maplibregl-ctrl-group';

		const compareSVG = `<button style="display:flex;justify-content:center;align-items:center;">
			<svg xmlns="http://www.w3.org/2000/svg" opacity="0.75" stroke-width="1.2" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-columns-2-icon lucide-columns-2"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M12 3v18"/></svg>
			</button>`;
		const compareActiveSVG = `<button style="display:flex;justify-content:center;align-items:center;color:rgb(51,181,229);">
			<svg xmlns="http://www.w3.org/2000/svg" opacity="1" stroke-width="1.2" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-columns-2-icon lucide-columns-2"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M12 3v18"/></svg>
			</button>`;

		this.compareDomainSubscription = compareDomain.subscribe((compared) => {
			div.title = compared ? 'Stop comparing (X)' : 'Compare domains (X)';
			div.innerHTML = compared ? compareActiveSVG : compareSVG;
		});

		div.addEventListener('contextmenu', (e) => e.preventDefault());
		div.addEventListener('click', () => toggleCompare(get(domain)));
		return div;
	}
	onRemove() {
		this.compareDomainSubscription();
	}
}

export class ClippingButton {
	private clippingPanelOpenSubscription: () => void;
	private omProtocolSettingsSubscription: () => void;

	constructor() {
		this.clippingPanelOpenSubscription = () => {};
		this.omProtocolSettingsSubscription = () => {};
	}

	onAdd() {
		const div = document.createElement('div');
		div.className = 'maplibregl-ctrl maplibregl-ctrl-group';
		div.title = 'Clipping';

		const clippingSVG = `<button style="display:flex;justify-content:center;align-items:center;">
			<svg xmlns="http://www.w3.org/2000/svg" opacity="0.75" stroke-width="1.2" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-scissors-icon lucide-scissors"><circle cx="6" cy="6" r="3"/><path d="M8.12 8.12 12 12"/><path d="M20 4 8.12 15.88"/><circle cx="6" cy="18" r="3"/><path d="M14.8 14.8 20 20"/></svg>
			</button>`;
		const clippingActiveSVG = `<button style="display:flex;justify-content:center;align-items:center;color:rgb(51,181,229);">
			<svg xmlns="http://www.w3.org/2000/svg" opacity="1" stroke-width="1.2" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-scissors-icon lucide-scissors"><circle cx="6" cy="6" r="3"/><path d="M8.12 8.12 12 12"/><path d="M20 4 8.12 15.88"/><circle cx="6" cy="18" r="3"/><path d="M14.8 14.8 20 20"/></svg>
			</button>`;
		const clippingWarningClosedSVG = `<button style="display:flex;justify-content:center;align-items:center;color:rgb(239,68,68);">
			<svg xmlns="http://www.w3.org/2000/svg" opacity="1" stroke-width="1.5" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-scissors-icon lucide-scissors"><circle cx="6" cy="6" r="3"/><path d="M8.12 8.12 12 12"/><path d="M20 4 8.12 15.88"/><circle cx="6" cy="18" r="3"/><path d="M14.8 14.8 20 20"/></svg>
			</button>`;

		div.innerHTML = clippingSVG;

		const updateIcon = () => {
			const open = get(clippingPanelOpen);
			const hasClipping = get(omProtocolSettings).clippingOptions !== undefined;
			if (open) {
				div.innerHTML = clippingActiveSVG;
			} else if (hasClipping) {
				div.innerHTML = clippingWarningClosedSVG;
			} else {
				div.innerHTML = clippingSVG;
			}
		};

		this.clippingPanelOpenSubscription = clippingPanelOpen.subscribe(updateIcon);
		this.omProtocolSettingsSubscription = omProtocolSettings.subscribe(updateIcon);

		div.addEventListener('contextmenu', (e) => e.preventDefault());
		div.addEventListener('click', () => {
			const open = get(clippingPanelOpen);
			clippingPanelOpen.set(!open);
		});
		updateIcon();
		return div;
	}
	onRemove() {
		this.clippingPanelOpenSubscription?.();
		this.omProtocolSettingsSubscription?.();
	}
}

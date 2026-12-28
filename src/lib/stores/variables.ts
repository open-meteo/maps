import { type Writable, derived, get, writable } from 'svelte/store';

import {
	type DomainMetaDataJson,
	LEVEL_PREFIX,
	LEVEL_REGEX,
	LEVEL_UNIT_REGEX,
	domainOptions,
	isSeamlessDomain,
	variableAvailable,
	variableOptions
} from '@openmeteo/weather-map-layer';
import { type Persisted, persisted } from 'svelte-persisted-store';

import { browser } from '$app/env';

import { DEFAULT_DOMAIN, DEFAULT_VARIABLE } from '#lib/constants.js';
import { RAIN_SNOW, RAIN_SNOW_LABEL, hasPhaseInputs } from '#lib/precipitation-phase/model.js';

import { metaJson } from './time';

export const isKnownDomain = (value: string) =>
	domainOptions.some((domainOption) => domainOption.value === value);

// Values of older links and stored state whose model goes by another value:
// the ICON models are only served on their native grids. Their composite has
// no native counterpart and opens the global model.
const RENAMED_DOMAINS: Record<string, string> = {
	dwd_icon: 'dwd_icon_global_native',
	dwd_icon_eu: 'dwd_icon_eu_native',
	dwd_icon_d2: 'dwd_icon_d2_native',
	dwd_icon_eps: 'dwd_icon_global_eps_native',
	dwd_icon_eu_eps: 'dwd_icon_eu_eps_native',
	dwd_icon_d2_eps: 'dwd_icon_d2_eps_native',
	dwd_icon_seamless: 'dwd_icon_global_native'
};

/** The value a domain goes by: its own while it exists, else the one it was renamed to. */
export const currentDomainValue = (value: string) =>
	isKnownDomain(value) ? value : (RENAMED_DOMAINS[value] ?? value);

export const defaultDomain = DEFAULT_DOMAIN;
// A stored domain can outlive its definition (a removed model, a preview build
// with other domains). Nearly every element reads the domain, so an unknown
// one is replaced on read instead of breaking them all.
export const domain = persisted('domain', defaultDomain, {
	beforeRead: (stored) => {
		const value = currentDomainValue(stored);
		return isKnownDomain(value) ? value : defaultDomain;
	}
});

export const defaultVariable = DEFAULT_VARIABLE;
export const variable = persisted('variable', defaultVariable);

/**
 * Variables a domain can show, in the shape of `metaJson.variables`: the
 * ones its files store, plus the ones the layer's derivation rules read from
 * those (snowfall from its water equivalent, the humidity-derived fields,
 * precipitation rates), which the metadata never lists. The label dictionary
 * is the candidate list, since the rules match by pattern.
 */
export const availableVariablesFor = (meta: DomainMetaDataJson, domainValue: string): string[] => {
	const stored = new Set(meta.variables);
	const concrete = domainOptions.find(({ value }) => value === domainValue);
	const phase =
		concrete && !isSeamlessDomain(concrete) && hasPhaseInputs(stored) ? [RAIN_SNOW] : [];
	const derivable = variableOptions
		.map(({ value }) => value)
		.filter((value) => !stored.has(value) && variableAvailable(value, stored));
	return [...meta.variables, ...derivable, ...phase];
};

/** The active domain's `availableVariablesFor`; undefined until the metadata has loaded. */
export const availableVariables = derived([metaJson, domain], ([$metaJson, $domain]) =>
	$metaJson ? availableVariablesFor($metaJson, $domain) : undefined
);

export const selectedDomain = derived(domain, ($domain) => {
	const object = domainOptions.find(({ value }) => value === $domain);
	if (object) {
		return object;
	} else {
		throw new Error('Domain not found');
	}
});

export const selectedVariable = derived(variable, ($variable) => {
	if ($variable === RAIN_SNOW) return { value: $variable, label: RAIN_SNOW_LABEL };
	const object = variableOptions.find(({ value }) => value === $variable);
	if (object) {
		return object;
	} else {
		return {
			value: $variable,
			label: $variable
		};
	}
});

export const levelGroupSelected: Writable<{ value: string; label: string } | undefined> = writable(
	get(selectedVariable).value.match(LEVEL_REGEX)
		? (variableOptions.find(
				({ value }) => value === get(selectedVariable).value.match(LEVEL_PREFIX)?.groups?.prefix
			) ?? undefined)
		: undefined
);

selectedVariable.subscribe((newVariable) => {
	levelGroupSelected.set(
		newVariable.value.match(LEVEL_REGEX)
			? (variableOptions.find(
					({ value }) => value === newVariable.value.match(LEVEL_PREFIX)?.groups?.prefix
				) ?? undefined)
			: undefined
	);
});

export const level = derived(selectedVariable, (sV) => {
	const match = sV.value.match(LEVEL_UNIT_REGEX);
	if (match && match.groups) {
		return match.groups.level;
	} else {
		return undefined;
	}
});

export const unit = derived(selectedVariable, (sV) => {
	const match = sV.value.match(LEVEL_UNIT_REGEX);
	if (match && match.groups) {
		return match.groups.unit;
	} else {
		return undefined;
	}
});

export const domainSelectionOpen = writable(false);
export const variableSelectionOpen = writable(false);
export const pressureLevelsSelectionOpen = writable(false);
// Storing undefined corrupts the entry (localStorage coerces it to the string
// "undefined", which is not valid JSON) — remove entries written by older versions.
if (browser && localStorage.getItem('variables_open') === 'undefined') {
	localStorage.removeItem('variables_open');
}

export const variableSelectionExtended: Persisted<boolean | null> = persisted(
	'variables_open',
	null
); // null (never persist undefined) so it can be set to true on desktop on first load

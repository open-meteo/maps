/**
 * Which wind carries a field through the blend between two time steps
 * (WeatherGpuLayer.setAdvection): rain and cloud drift with the flow at the
 * height they are at, not with the wind at the ground, which is slower and
 * turned by friction.
 *
 * - Rain and snow fall from clouds that move with the flow of the layer they
 *   fill. 700 hPa is the usual single level to stand for it, a rule of thumb
 *   rather than a law: fronts and rain forced by mountains do not move with
 *   any one wind.
 * - The cloud layers are those the models report: low up to about 800 hPa,
 *   mid up to about 400 hPa, high above. Total cloud cover has no height of
 *   its own and takes the middle one.
 *
 * Models store few of the same levels, hence the alternatives: the first one
 * a domain has is used. One without winds on pressure levels (ECMWF IFS HRES,
 * GFS 0.13°) gets none, and its blend stays in place.
 */
const LEVELS: [variables: RegExp, hPa: number[]][] = [
	[/^cloud_cover_low$/, [850, 900, 925, 800]],
	[/^cloud_cover_mid$/, [600, 700, 500]],
	[/^cloud_cover_high$/, [300, 250, 400]],
	[
		/^(cloud_cover|precipitation|rain|showers|snowfall|snowfall_water_equivalent|convective_precipitation)$/,
		[700, 600, 850]
	]
];

/**
 * The share of the wind's way a field is carried through a blend. Cloud and
 * rain belong to a weather system, which moves slower than the air blowing
 * through it. Blends of two time steps compared with the real field between
 * them (Arpege World and ECMWF IFS 0.25°, the cloud layers and rain, steps of
 * two to six hours) come closest at 0.5 to 0.7 of the wind. Carried the whole
 * way, high cloud under a jet runs twice as far as it really does and the
 * blend is no closer than one in place.
 */
export const ADVECTION_SHARE = 0.6;

/**
 * The wind variables to carry `variable` along, best first, among those the
 * domain stores; undefined for a field that does not drift with the wind or
 * a domain without a wind at its height. Winds are stored as components or as
 * speed and direction: either name loads both parts.
 */
export const advectionWinds = (
	variable: string,
	stored: readonly string[] | undefined
): string[] | undefined => {
	const levels = LEVELS.find(([variables]) => variables.test(variable))?.[1];
	if (!levels || !stored) return undefined;
	const winds = levels.flatMap((level) =>
		[`wind_u_component_${level}hPa`, `wind_speed_${level}hPa`].filter((wind) =>
			stored.includes(wind)
		)
	);
	return winds.length > 0 ? winds : undefined;
};

/**
 * The variables one time step of a chart reads on its own domain, `primary`
 * first: every source's own and, with `drift`, the wind that carries it. A
 * prefetch has to warm all of them: the layer loads a wind beside its field
 * and never waits for it, so one that is not cached yet arrives after its
 * step and leaves that blend in place. A source of another domain (an
 * ensemble sibling) lives in other files and is left out.
 */
export const stepVariables = (
	primary: string,
	sources: readonly { variable: string; domain?: string; raster?: boolean; contours?: boolean }[],
	stored: readonly string[] | undefined,
	drift: boolean
): string[] => {
	const variables = [primary];
	for (const source of sources) {
		if (source.domain) continue;
		variables.push(source.variable);
		// The colours and the contour lines of a field drift, its arrows do not
		const wind =
			drift && (source.raster || source.contours)
				? advectionWinds(source.variable, stored)?.[0]
				: undefined;
		if (wind) variables.push(wind);
	}
	return [...new Set(variables)];
};

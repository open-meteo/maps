import { persisted } from 'svelte-persisted-store';

export const defaultGpuRenderOptions = {
	/**
	 * Morph timestep changes as an in-shader value blend. Off = every commit
	 * snaps directly once all layers of the batch are loaded.
	 */
	temporalBlend: true,
	/**
	 * Carry rain and cloud along the wind at their height through that blend,
	 * instead of fading them in place (see advection.ts). Off unless asked
	 * for: every time step then also loads a wind, which is several times the
	 * data of the field it carries.
	 */
	advectedBlend: false
};

/** GPU rendering options from the settings pane. */
export const gpuRenderOptions = persisted<
	typeof defaultGpuRenderOptions,
	Partial<typeof defaultGpuRenderOptions>
>(
	'gpu-render-options',
	defaultGpuRenderOptions,
	// Fill in keys a stored object predates, like the vector-options store.
	{ beforeRead: (stored) => ({ ...defaultGpuRenderOptions, ...stored }) }
);

import { persisted } from 'svelte-persisted-store';

/** A phone or tablet, as far as the browser tells: the weaker GPUs. */
const touchDevice = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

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
	advectedBlend: false,
	/**
	 * Most frames per second of that blend, 0 for every frame of the display.
	 * Each of them redraws the whole map, basemap included, which is most of
	 * what an animation costs a weak GPU: a phone starts at a rate it can hold
	 * evenly, and the blend looks the same there.
	 */
	maxBlendFps: touchDevice ? 30 : 0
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

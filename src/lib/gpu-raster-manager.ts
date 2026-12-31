/**
 * GpuRasterManager: the GPU replacement for the FrameManager's raster
 * channels. Each chart source gets one persistent `WeatherGpuLayer` (a
 * tile-free MapLibre custom layer rendering the field per pixel in a
 * shader); showing a new render state diffs against the existing slots:
 *
 * - URL change (timestep scrub): `prepareUrl` — the layer keeps showing the
 *   old data until the new timestep is loaded; all changed slots then commit
 *   together (through the render state's CommitBarrier, which also covers the
 *   CPU vector frame), blending the *data values* in-shader.
 * - Opacity / anchor / arrow-config changes: uniform updates, no reload.
 * - Time-slider drag: `hold` keeps the layers between two timesteps, blended
 *   at a factor that follows the pointer, until `release`.
 * - Sources appearing/disappearing: layers are added/removed.
 *
 * Seamless composite domains render natively (multi-layer composite in the
 * shader). Plain wind arrows, the animated flow and contour lines draw as
 * overlay passes of the same GPU layers; contour labels, grid points and wind
 * barbs stay on the CPU tile pipeline via the FrameManager.
 */
import { updateCurrentBounds } from '@openmeteo/weather-map-layer';
import { WeatherGpuLayer, getStateValues } from '@openmeteo/weather-map-layer/gpu';

import { ADVECTION_SHARE } from '#lib/advection.js';
import { CROSS_FADE_MS } from '#lib/constants.js';
import { fmtSelectedTime } from '#lib/helpers.js';

import type { CommitBarrier } from '#lib/commit-barrier.js';
import type { ExternalRasterTransition } from '#lib/frame-manager.js';
import type { ClippingOptions, OmProtocolSettings } from '@openmeteo/weather-map-layer';
import type {
	GpuArrowConfig,
	GpuContourStyle,
	GpuParticleConfig
} from '@openmeteo/weather-map-layer/gpu';
import type * as maplibregl from 'maplibre-gl';

export interface GpuRasterSlotSpec {
	/** Stable slot key: the chart source key, or `<sourceKey>:<overlay>`. */
	key: string;
	/** om:// URL of the data (identity of what is shown). */
	url: string;
	/** Layer opacity 0..1. */
	opacity: number;
	/** Layer id in the basemap style to insert before. */
	beforeLayer: string;
	/** Draw the colour-mapped raster field. */
	raster: boolean;
	/** Instanced wind-arrow overlay configuration. */
	arrows?: GpuArrowConfig;
	/** Animated wind-particle overlay configuration. */
	particles?: GpuParticleConfig;
	/** In-shader contour isoline styling. */
	contours?: GpuContourStyle;
	/** Wind variables that carry the field through the temporal blend, best first. */
	advectWinds?: string[];
}

export interface GpuRasterManagerOptions {
	settings: OmProtocolSettings;
	/** VRAM budget (MB) for the shared value-texture cache of the GPU layers. */
	textureCacheMb?: number;
	onLoadingChange?: (loading: boolean) => void;
	/** Fired when a slot batch committed its loaded URLs (like a frame commit). */
	onShown?: () => void;
	onError?: (error: unknown) => void;
	/** A GPU layer cannot draw on this device (see WeatherGpuLayerOptions.onFatalError). */
	onFatalError?: (error: Error) => void;
	/**
	 * The map whose `moveend` marks a settled view, when it is not this one:
	 * the compare map follows the main map by jumps, each of which ends at once.
	 */
	settlesWith?: maplibregl.Map;
}

interface Slot {
	/** Spec key the slot is registered under. */
	key: string;
	layer: WeatherGpuLayer;
	/** URL the layer shows: set by the commit, so it never runs ahead of the screen. */
	url: string;
	/** URL last asked for; differs from `url` only while a load is in flight. */
	requestedUrl: string;
	/**
	 * URL loaded ahead of being shown (an animation's next step), '' without
	 * one. Kept apart from `requestedUrl`, which stays what the app shows now:
	 * a re-render or a moved map in the meantime is about that one.
	 */
	aheadUrl: string;
	/**
	 * Counts the loads started on the layer. A load replaces the one before
	 * it there, whose commit then does nothing: it must not record its URL as
	 * shown either.
	 */
	loads: number;
	opacity: number;
	/** The layer fills the map with its raster; without, it only draws lines or particles over it. */
	raster: boolean;
	beforeLayer: string;
	arrowsKey: string;
	particlesKey: string;
	contoursKey: string;
	advectKey: string;
	/** Pair the layer was last told to hold, until a plain commit replaces it. */
	held?: HeldPair;
	/** Pair asked for while `held` was still loading; loads once that one shows. */
	wanted?: HeldPair;
}

interface HeldPair {
	fromUrl: string;
	toUrl: string;
	/** Latest factor asked for; the layer follows once the pair is shown. */
	factor: number;
	/** Where the pair lies in time: orders it against the pair wanted after it. */
	position: number;
	state: 'loading' | 'shown' | 'failed';
}

/** A slot replacement in flight: new layers dissolve in over retiring ones. */
interface Transition {
	entering: Slot[];
	retiring: Slot[];
	/** Driven by the tile frame's dissolve (renderer switch), not by startDissolve. */
	external?: boolean;
}

export class GpuRasterManager {
	private map: maplibregl.Map;
	private opts: GpuRasterManagerOptions;
	private slots = new Map<string, Slot>();
	private pendingLoads = 0;
	private fadeMs: number | undefined;
	private maxBlendFps: number | undefined;
	private dissolve: { raf: number; transition: Transition } | undefined;
	private pendingTransition: Transition | undefined;
	/** Between hold() and release(): held slots keep their pair across show(). */
	private holding = false;
	private onMoveEnd: () => void;

	constructor(map: maplibregl.Map, opts: GpuRasterManagerOptions) {
		this.map = map;
		this.opts = opts;
		// Data is viewport-cropped (currentBounds): after the map settles on a new
		// view, re-resolve every slot so panning/zooming beyond the loaded crop
		// fetches the missing region — the same effect new tile requests have on
		// the CPU path. No-op when the loaded crop still covers the view.
		this.onMoveEnd = () => this.refresh();
		(opts.settlesWith ?? map).on('moveend', this.onMoveEnd);
	}

	/**
	 * URLs currently shown, per chart source key (for the popup). A source
	 * drawn only as overlays (`<sourceKey>:<overlay>`, e.g. arrows-only wind)
	 * reports through them; its raster slot takes precedence when it has one.
	 */
	getActiveUrls(): Map<string, string> {
		const urls = new Map<string, string>();
		for (const [key, slot] of this.slots) {
			if (!slot.url) continue;
			const colon = key.indexOf(':');
			const sourceKey = colon === -1 ? key : key.slice(0, colon);
			if (colon === -1 || !urls.has(sourceKey)) urls.set(sourceKey, slot.url);
		}
		return urls;
	}

	/**
	 * Reconcile the on-map layers with the requested render state. Changed URLs
	 * load in the background; their visual swaps run together when the last one
	 * (and, through `barrier`, the accompanying vector frame) is ready.
	 */
	show(
		specs: GpuRasterSlotSpec[],
		barrier?: CommitBarrier,
		options?: {
			/**
			 * The counterpart of this batch lives in the other render path (a
			 * GPU/CPU renderer switch): slots leaving without a replacement
			 * retire and slots entering without a predecessor start invisible;
			 * the returned handles let the tile frame's commit dissolve them
			 * together with its own fills, on one compensation curve.
			 */
			crossfade?: boolean;
			/**
			 * The specs are loaded ahead of being shown: the barrier holds their
			 * commit until the caller's own arrival, and what the app shows until
			 * then stays the request (see `Slot.aheadUrl`).
			 */
			ahead?: boolean;
		}
	): ExternalRasterTransition | undefined {
		const crossfade = options?.crossfade ?? false;
		const ahead = options?.ahead ?? false;
		this.syncBounds();
		this.finalizeTransition();
		const seen = new Set<string>();
		const prepares: Promise<(() => void) | null>[] = [];
		const entering: Slot[] = [];
		let heldMoved = false;

		for (const spec of specs) {
			seen.add(spec.key);
			let slot = this.slots.get(spec.key);
			if (!slot) {
				const layerId = `gpuRaster_${spec.key.replace(/:/g, '_')}`;
				const layer = new WeatherGpuLayer({
					id: layerId,
					opacity: spec.opacity,
					settings: this.opts.settings,
					drawRaster: spec.raster,
					textureCacheMb: this.opts.textureCacheMb,
					fadeMs: this.fadeMs,
					maxBlendFps: this.maxBlendFps,
					onFatalError: (error) => this.opts.onFatalError?.(error)
				});
				const before = this.map.getLayer(spec.beforeLayer) ? spec.beforeLayer : undefined;
				this.map.addLayer(layer, before);
				slot = {
					key: spec.key,
					layer,
					url: '',
					requestedUrl: '',
					aheadUrl: '',
					loads: 0,
					opacity: spec.opacity,
					raster: spec.raster,
					beforeLayer: spec.beforeLayer,
					arrowsKey: '',
					particlesKey: '',
					contoursKey: '',
					advectKey: ''
				};
				this.slots.set(spec.key, slot);
				entering.push(slot);
			}

			if (slot.beforeLayer !== spec.beforeLayer) {
				slot.beforeLayer = spec.beforeLayer;
				if (this.map.getLayer(slot.layer.id) && this.map.getLayer(spec.beforeLayer)) {
					this.map.moveLayer(slot.layer.id, spec.beforeLayer);
				}
			}
			if (slot.opacity !== spec.opacity) {
				slot.opacity = spec.opacity;
				slot.layer.setOpacity(spec.opacity);
			}
			const arrowsKey = spec.arrows ? JSON.stringify(spec.arrows) : '';
			if (slot.arrowsKey !== arrowsKey) {
				slot.arrowsKey = arrowsKey;
				slot.layer.setArrows(spec.arrows);
			}
			const particlesKey = spec.particles ? JSON.stringify(spec.particles) : '';
			if (slot.particlesKey !== particlesKey) {
				slot.particlesKey = particlesKey;
				slot.layer.setParticles(spec.particles);
			}
			const contoursKey = spec.contours ? JSON.stringify(spec.contours) : '';
			if (slot.contoursKey !== contoursKey) {
				slot.contoursKey = contoursKey;
				slot.layer.setContours(spec.contours);
			}
			const advectKey = spec.advectWinds?.join() ?? '';
			if (slot.advectKey !== advectKey) {
				slot.advectKey = advectKey;
				// Read with the next URL the layer loads
				slot.layer.setAdvection(spec.advectWinds, ADVECTION_SHARE);
			}
			if (this.holding && slot.held && slot.held.state !== 'failed') {
				// The pair owns the layer's data: the URL only names which of its
				// two timesteps the rest of the app reads (popup, cache meter)
				slot.requestedUrl = spec.url;
				if (slot.held.state === 'shown' && slot.url !== spec.url) {
					slot.url = spec.url;
					heldMoved = true;
				}
			} else if (ahead && !slot.held) {
				slot.aheadUrl = spec.url;
				if (slot.url !== spec.url) prepares.push(this.prepareSlot(slot, spec.url, true, true));
			} else if (slot.requestedUrl !== spec.url || slot.held) {
				slot.requestedUrl = spec.url;
				// Asking for what is already on screen (a pending load for another
				// URL just got superseded) needs no load; a pair left on the layer
				// is not the URL, even when it is one of the two
				if (slot.url !== spec.url || slot.held) {
					// The load replaces one that runs ahead
					slot.aheadUrl = '';
					prepares.push(this.prepareSlot(slot, spec.url));
				}
			}
		}
		if (heldMoved) this.opts.onShown?.();
		this.restack(specs);

		// A replaced source (e.g. a variable switch swaps the slot key) keeps its
		// old layer on screen while the new one loads, then both dissolve — the
		// same visual as a timestep morph, but as an opacity crossfade. A plain
		// removal (source deleted) disappears immediately, unless the other
		// render path takes over (crossfade).
		const retiring: Slot[] = [];
		for (const [key, slot] of [...this.slots]) {
			if (seen.has(key)) continue;
			this.slots.delete(key);
			if (crossfade || (entering.length > 0 && prepares.length > 0)) {
				retiring.push(slot);
			} else if (this.map.getLayer(slot.layer.id)) {
				this.map.removeLayer(slot.layer.id);
			}
		}
		let transition: Transition | undefined;
		let external: ExternalRasterTransition | undefined;
		if (retiring.length > 0 || (crossfade && entering.length > 0)) {
			// Entering layers show nothing until their commit; start them invisible
			// so the dissolve controls their appearance.
			for (const slot of entering) slot.layer.setOpacity(0);
			transition = { entering, retiring, external: crossfade };
			this.pendingTransition = transition;
			if (crossfade) {
				const handle = (slot: Slot): ExternalRasterTransition['entering'][number] => ({
					peak: slot.opacity,
					set: (opacity) => slot.layer.setOpacity(opacity)
				});
				const done = transition;
				external = {
					entering: entering.map(handle),
					retiring: retiring.map(handle),
					finish: () => {
						if (this.pendingTransition !== done) return;
						this.pendingTransition = undefined;
						this.endTransition(done);
					}
				};
			}
		}

		if (prepares.length === 0) {
			barrier?.arrive();
			return external;
		}

		this.pendingLoads++;
		this.opts.onLoadingChange?.(true);
		void Promise.all(prepares)
			.then((commits) => {
				// Superseded loads resolve null (per-slot URL check + the layer's own
				// load sequence), so stale commits are already no-ops.
				const valid = commits.filter((commit): commit is () => void => commit !== null);
				// A moveend refresh may have committed an entering slot on its own
				// meanwhile, in which case the replacement still went through.
				const settled =
					transition?.entering.some((slot) => slot.url !== '' && slot.url === slot.requestedUrl) ??
					false;
				const commitAll =
					valid.length > 0 || settled
						? (): void => {
								for (const commit of valid) commit();
								// An external transition dissolves at the tile frame's commit
								// (same barrier tick) and finishes from there.
								if (transition && !transition.external && this.pendingTransition === transition) {
									this.pendingTransition = undefined;
									this.startDissolve(transition);
								}
								this.opts.onShown?.();
							}
						: undefined;
				if (!commitAll && transition && this.pendingTransition === transition) {
					// Every new layer failed (a superseding show() has already taken
					// the transition over): keep the old layers on screen, as the
					// tile frame keeps its previous frame, and let the next show()
					// ask for the new ones again.
					this.pendingTransition = undefined;
					this.rollbackTransition(transition);
				}
				if (barrier) {
					barrier.arrive(commitAll);
				} else {
					commitAll?.();
				}
			})
			.finally(() => {
				this.pendingLoads--;
				if (this.pendingLoads === 0) this.opts.onLoadingChange?.(false);
			});
		return external;
	}

	/**
	 * Hold the slots between two timesteps, blending their data values at
	 * `factor` (0 = `from`, 1 = `to`): the raster specs of the same render
	 * state at both times, and `position`, a number that grows with the time
	 * of the pair. Calling it again with the same pair only moves the factor.
	 * Until release(), show() leaves the held layers' data alone.
	 */
	hold(from: GpuRasterSlotSpec[], to: GpuRasterSlotSpec[], factor: number, position: number): void {
		this.holding = true;
		for (const spec of to) {
			const slot = this.slots.get(spec.key);
			const fromUrl = from.find((other) => other.key === spec.key)?.url;
			if (!slot || !fromUrl) continue;
			const held = slot.held;
			if (held?.fromUrl === fromUrl && held.toUrl === spec.url) {
				slot.wanted = undefined;
				held.factor = factor;
				if (held.state === 'shown') slot.layer.setBlendFactor(factor);
				continue;
			}
			const next: HeldPair = { fromUrl, toUrl: spec.url, factor, position, state: 'loading' };
			if (held?.state === 'loading') {
				// A new load cancels the one in flight (the layer shows the latest
				// request only), so a drag passing pairs faster than they load
				// would never show any of them. The loading pair is let through,
				// and the latest one asked for meanwhile follows it.
				slot.wanted = next;
				continue;
			}
			if (held?.state === 'shown') this.restTowards(slot, held, next);
			this.holdSlot(slot, next);
		}
	}

	/** End a hold: the next show() settles every held layer on its URL. */
	release(): void {
		this.holding = false;
		for (const slot of this.slots.values()) slot.wanted = undefined;
	}

	/** Until `next` is loaded, the shown pair rests on its timestep nearest to it. */
	private restTowards(slot: Slot, shown: HeldPair, next: HeldPair): void {
		slot.layer.setBlendFactor(next.position > shown.position ? 1 : 0);
	}

	private holdSlot(slot: Slot, held: HeldPair): void {
		slot.held = held;
		this.syncBounds();
		// The pair asked for while this one loaded, if any, comes next
		const takeWanted = (): HeldPair | undefined => {
			const wanted = slot.wanted;
			slot.wanted = undefined;
			return wanted;
		};
		slot.layer
			.setUrlPair(held.fromUrl, held.toUrl, held.factor)
			.then(() => {
				if (slot.held !== held) return;
				held.state = 'shown';
				if (slot.url !== slot.requestedUrl) {
					slot.url = slot.requestedUrl;
					this.opts.onShown?.();
				}
				const wanted = takeWanted();
				if (wanted) {
					this.restTowards(slot, held, wanted);
					this.holdSlot(slot, wanted);
				} else {
					// The factor moved on while the pair loaded
					slot.layer.setBlendFactor(held.factor);
				}
			})
			.catch(() => {
				if (slot.held !== held) return;
				// The slot falls back to plain timesteps; the same pair is not
				// asked for again on every pointer move
				held.state = 'failed';
				const wanted = takeWanted();
				if (wanted) this.holdSlot(slot, wanted);
			});
	}

	/**
	 * Stack the layers of each anchor in the order of `specs`, the first one
	 * lowest. A slot lives for as long as its source stays in the chart and a
	 * new layer goes in right under its anchor, so left alone the stacking
	 * would follow the order the sources were first shown in, not the chart's.
	 */
	private restack(specs: GpuRasterSlotSpec[]): void {
		const wanted = new Map<string, string[]>();
		for (const spec of specs) {
			const id = this.slots.get(spec.key)?.layer.id;
			if (!id || !this.map.getLayer(id) || !this.map.getLayer(spec.beforeLayer)) continue;
			const ids = wanted.get(spec.beforeLayer);
			if (ids) ids.push(id);
			else wanted.set(spec.beforeLayer, [id]);
		}
		const stacked = this.map.getLayersOrder();
		for (const [anchor, ids] of wanted) {
			const current = stacked.filter((id) => ids.includes(id));
			if (current.every((id, i) => id === ids[i])) continue;
			for (const id of ids) this.map.moveLayer(id, anchor);
		}
	}

	/** Cross-dissolve entering layers over retiring ones, then drop the old. */
	private startDissolve(transition: Transition): void {
		const duration = CROSS_FADE_MS;
		const start = performance.now();
		const step = (now: number): void => {
			const t = Math.min(1, (now - start) / duration);
			const e = t * t * (3 - 2 * t);
			for (const slot of transition.entering) slot.layer.setOpacity(slot.opacity * e);
			for (const slot of transition.retiring) {
				const p = slot.opacity;
				// A raster is covered by the one fading in over it, so it holds
				// its ground until then: together the two stay as opaque as one.
				// Lines and particles are covered by nothing; held like that, the
				// old ones would stand beside the new ones to the last frame and
				// then vanish, so they fade as the new ones come.
				const held = (p * (1 - e)) / Math.max(0.001, 1 - p * e);
				slot.layer.setOpacity(t >= 1 ? 0 : slot.raster ? held : p * (1 - e));
			}
			if (t < 1) {
				this.dissolve = { raf: requestAnimationFrame(step), transition };
			} else {
				this.dissolve = undefined;
				this.endTransition(transition);
			}
		};
		this.dissolve = { raf: requestAnimationFrame(step), transition };
	}

	/** Remove the retiring layers and settle the entering ones on their target. */
	private endTransition(transition: Transition): void {
		for (const slot of transition.retiring) {
			if (this.map.getLayer(slot.layer.id)) this.map.removeLayer(slot.layer.id);
		}
		for (const slot of transition.entering) slot.layer.setOpacity(slot.opacity);
	}

	/**
	 * Undo a replacement whose new layers never loaded: drop them (and their
	 * slots, so a later show() creates and loads them afresh) and put the
	 * retiring ones back under their keys at full opacity, where the next
	 * show() retires or removes them again.
	 */
	private rollbackTransition(transition: Transition): void {
		for (const slot of transition.entering) {
			if (this.map.getLayer(slot.layer.id)) this.map.removeLayer(slot.layer.id);
			if (this.slots.get(slot.key) === slot) this.slots.delete(slot.key);
		}
		for (const slot of transition.retiring) {
			slot.layer.setOpacity(slot.opacity);
			if (!this.slots.has(slot.key)) this.slots.set(slot.key, slot);
		}
	}

	/** Snap any in-flight replacement to its end state (a newer show supersedes it). */
	private finalizeTransition(): void {
		if (this.dissolve) {
			cancelAnimationFrame(this.dissolve.raf);
			this.endTransition(this.dissolve.transition);
			this.dissolve = undefined;
		}
		if (this.pendingTransition) {
			this.endTransition(this.pendingTransition);
			this.pendingTransition = undefined;
		}
	}

	/**
	 * The protocol crops data to `currentBounds`, which the tile pipeline keeps
	 * in sync through its tile requests. Nothing updates it on the tile-free
	 * GPU path, so sync it from the map whenever URLs are about to be built.
	 */
	private syncBounds(): void {
		const bounds = this.map.getBounds();
		updateCurrentBounds([bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth()]);
	}

	/**
	 * Re-resolve every slot's URL against the current viewport crop. Commits
	 * on its own, outside any barrier: a load still pending for a batch then
	 * shows a beat before its vector frame, and the batch's held commit finds
	 * itself superseded by the layer's load sequence. A failure keeps the
	 * previous crop; the visible error path is the batch load.
	 *
	 * A URL loaded ahead is dropped: it was cropped to the view before the
	 * move, and loading it again here would show it at once, before its time.
	 * Whoever loaded it ahead finds it gone (`shows`) and asks for it when it
	 * is due.
	 */
	private refresh(): void {
		this.syncBounds();
		for (const slot of this.slots.values()) {
			const url = slot.requestedUrl;
			if (!url) continue;
			if (this.holding && slot.held && slot.held.state !== 'failed') {
				this.holdSlot(slot, { ...slot.held, state: 'loading' });
				continue;
			}
			slot.aheadUrl = '';
			void this.prepareSlot(slot, url, false).then((commit) => commit?.());
		}
	}

	/**
	 * Bring the rasters of `specs` onto the GPU without showing them, where
	 * the texture budget has room (WeatherGpuLayer.warmUrl): a time step a
	 * prefetch has cached then shows without an upload. Only for the layers on
	 * the map, whose texture cache it fills. False once a raster did not fit,
	 * or has no texture of its own to keep: nothing after it will either.
	 */
	async warm(specs: GpuRasterSlotSpec[], signal?: AbortSignal): Promise<boolean> {
		this.syncBounds();
		let room = true;
		for (const spec of specs) {
			const slot = this.slots.get(spec.key);
			if (!slot || !spec.raster) continue;
			const warmed = await slot.layer.warmUrl(spec.url, signal).catch(() => false);
			if (!warmed) room = false;
		}
		return room;
	}

	/** True when every one of `specs` is what its layer shows. */
	shows(specs: GpuRasterSlotSpec[]): boolean {
		return specs.every((spec) => this.slots.get(spec.key)?.url === spec.url);
	}

	/** Move slots anchored at `from` to `to` (hillshade toggle re-anchor). */
	reanchor(from: string, to: string): void {
		for (const slot of this.slots.values()) {
			if (slot.beforeLayer !== from) continue;
			slot.beforeLayer = to;
			if (this.map.getLayer(slot.layer.id) && this.map.getLayer(to)) {
				this.map.moveLayer(slot.layer.id, to);
			}
		}
	}

	/**
	 * VRAM usage of the GPU layers. All layers share one renderer per GL
	 * context, so any slot reports the global figure.
	 */
	getMemoryUsage(): { bytes: number; budgetBytes: number; textures: number } {
		const first = this.slots.values().next().value;
		return first?.layer.getMemoryUsage() ?? { bytes: 0, budgetBytes: 0, textures: 0 };
	}

	/**
	 * Replace the protocol settings on every layer (current and future). The
	 * settings store swaps its object on changes (clipping, colour scales); the
	 * CPU protocol reads it live per request, and the GPU layers must follow
	 * the same object or they keep parsing against a stale snapshot.
	 */
	updateSettings(settings: OmProtocolSettings): void {
		if (settings === this.opts.settings) return;
		this.opts.settings = settings;
		for (const slot of this.slots.values()) slot.layer.setSettings(settings);
	}

	/**
	 * Restyle the clipping of every layer's on-screen frame without reloading
	 * any data — the live path while a clip polygon is drawn or dragged. The
	 * finishing edit still goes through the settings store + show() so the
	 * data crop follows.
	 */
	setClipping(options: ClippingOptions, maskMaxPx?: number): void {
		for (const slot of this.slots.values()) slot.layer.setClipping(options, maskMaxPx);
	}

	/**
	 * Set the temporal blend duration on every layer (current and future). The
	 * animation loop matches it to its frame interval, so consecutive timesteps
	 * morph back to back into one continuous animation.
	 */
	setFadeMs(fadeMs: number): void {
		this.fadeMs = fadeMs;
		for (const slot of this.slots.values()) slot.layer.setFadeMs(fadeMs);
	}

	/** Limit the frame rate of that blend on every layer (current and future); 0 lifts the limit. */
	setMaxBlendFps(fps: number): void {
		this.maxBlendFps = fps;
		for (const slot of this.slots.values()) slot.layer.setMaxBlendFps(fps);
	}

	/**
	 * Cache residency of the primary raster source at other timesteps: whether
	 * the timestep's data is decoded in RAM, and additionally uploaded to VRAM.
	 * Derived by substituting the valid-time file segment of the active URL.
	 * A seamless composite keeps its data per sub-domain, never under its own
	 * URL: `filesOf` names the files a timestep reads, which all have to be
	 * there.
	 */
	getTimestepResidency(
		times: Date[],
		filesOf?: (url: string, time: Date) => string[]
	): ('none' | 'ram' | 'vram')[] {
		const slot = [...this.slots.entries()].find(([key, s]) => !key.includes(':') && s.url)?.[1];
		if (!slot) return times.map(() => 'none');
		// An archive's URL names a GRIB index, not a valid-time file: it cannot
		// be re-pointed at another step, and unchanged it would report every
		// step as resident.
		const validTimeFile = /\d{4}-\d{2}-\d{2}T\d{4}\.om/;
		if (!validTimeFile.test(slot.url)) return times.map(() => 'none');
		return times.map((time) => {
			const url = slot.url.replace(validTimeFile, `${fmtSelectedTime(time)}.om`);
			const files = filesOf?.(url, time) ?? [url];
			// Texture labels outlive the small decoded-RAM state cache, so VRAM
			// residency is checked first and independently.
			const inVram = files.map((file) => slot.layer.hasTextureForUrl(file));
			if (files.length === 0) return 'none';
			if (inVram.every(Boolean)) return 'vram';
			return files.every((file, i) => inVram[i] || getStateValues(file)) ? 'ram' : 'none';
		});
	}

	destroy(): void {
		this.finalizeTransition();
		(this.opts.settlesWith ?? this.map).off('moveend', this.onMoveEnd);
		for (const slot of this.slots.values()) {
			if (this.map.getLayer(slot.layer.id)) this.map.removeLayer(slot.layer.id);
		}
		this.slots.clear();
	}

	/**
	 * Load `url` into the slot. Resolves to the commit that swaps it in and
	 * records it as shown, or null when superseded or failed. A failure drops
	 * the request back to what is on screen, so the next show() asks for the
	 * URL again instead of seeing it as already requested. `ahead` loads the
	 * URL ahead of being shown (see `Slot.aheadUrl`).
	 */
	private prepareSlot(
		slot: Slot,
		url: string,
		report = true,
		ahead = false
	): Promise<(() => void) | null> {
		const held = slot.held;
		const load = ++slot.loads;
		const wanted = (): boolean => (ahead ? slot.aheadUrl : slot.requestedUrl) === url;
		return slot.layer
			.prepareUrl(url)
			.then((commit) => {
				if (!wanted() || !commit) return null;
				return (): void => {
					// A pair held since this load started has superseded it, and so
					// has any load started after it
					if (slot.held !== held || slot.loads !== load) return;
					commit();
					slot.url = url;
					// The one loaded ahead is what the app shows from here on
					slot.requestedUrl = url;
					slot.aheadUrl = '';
					slot.held = undefined;
				};
			})
			.catch((error) => {
				if (!wanted()) return null;
				if (ahead) slot.aheadUrl = '';
				else slot.requestedUrl = slot.url;
				if (report) this.opts.onError?.(error);
				return null;
			});
	}
}

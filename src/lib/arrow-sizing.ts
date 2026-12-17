/**
 * Size and spacing of the GPU arrows, as the settings pane sets them: both are
 * a whole number of cells across a tile.
 */
import {
	ARROW_LATTICE,
	type ArrowStyle,
	BARB_LATTICE,
	TILE_PX
} from '@openmeteo/weather-map-layer';

/**
 * The base counts are the tile geometry's own, so an arrow at scale 1 is drawn
 * exactly as large as the same shape in a tile at an integer zoom. (Between
 * zoom levels the tile is scaled up to 1.41x, and only the geometry follows.)
 */
const baseLattice = (style: ArrowStyle): number =>
	style === 'barb' ? BARB_LATTICE : ARROW_LATTICE;

const clampLattice = (count: number): number => Math.min(120, Math.max(4, Math.round(count)));

/** Cells across a tile at the visitor's size setting: bigger icon, fewer. */
const windIconLattice = (style: ArrowStyle, scale: number): number =>
	clampLattice(baseLattice(style) / scale);

/** Icon box for `style`, exactly one cell of that lattice. */
export const windIconSizePx = (style: ArrowStyle, scale: number): number =>
	TILE_PX / windIconLattice(style, scale);

/**
 * Points across a tile: the icon lattice, tightened by the packing setting.
 * Below 1 the boxes overlap, which they can afford, since neither shape
 * reaches its corners.
 */
const windPointLattice = (style: ArrowStyle, scale: number, packing: number): number =>
	clampLattice(windIconLattice(style, scale) / packing);

/** Pixels between two icons, i.e. one cell of the point lattice. */
export const windIconSpacing = (style: ArrowStyle, scale: number, packing: number): number =>
	TILE_PX / windPointLattice(style, scale, packing);
/** Bounds for the size and packing settings. */
export const ICON_SCALE_RANGE = { min: 0.6, max: 1.8, step: 0.05 };
export const ICON_PACKING_RANGE = { min: 0.6, max: 2, step: 0.05 };

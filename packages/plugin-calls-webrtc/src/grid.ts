/*
 * How the grid chooses rows and columns: pure geometry, tested cleanly without a browser.
 */

const ASPECT = 16 / 9;

export type Grid = { columns: number; rows: number; tileWidth: number; tileHeight: number };

export function bestGrid(width: number, height: number, count: number, gap = 8): Grid {
	if (count <= 0 || width <= 0 || height <= 0) return { columns: 1, rows: 1, tileWidth: 0, tileHeight: 0 };
	let best: Grid = { columns: 1, rows: count, tileWidth: 0, tileHeight: 0 };
	const limit = Math.min(count, 4);
	for (let columns = 1; columns <= limit; columns++) {
		const rows = Math.ceil(count / columns);
		const slotWidth = (width - gap * (columns - 1)) / columns;
		const slotHeight = (height - gap * (rows - 1)) / rows;
		if (slotWidth <= 0 || slotHeight <= 0) continue;
		const tileWidth = Math.floor(Math.min(slotWidth, slotHeight * ASPECT));
		const tileHeight = Math.floor(tileWidth / ASPECT);
		if (tileWidth > best.tileWidth) best = { columns, rows, tileWidth, tileHeight };
	}
	return best;
}

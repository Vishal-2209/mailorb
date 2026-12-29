export function CellMerge({ size = 21, className = "" }: { size?: number; className?: string }) {
	return (
		<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" height={size} width={size} className={className} fill="currentColor">
			<path d="M5 10H3V4h8v2H5zm14 8h-6v2h8v-6h-2zM5 18v-4H3v6h8v-2zM21 4h-8v2h6v4h2zM8 13v2l3-3l-3-3v2H3v2zm8-2V9l-3 3l3 3v-2h5v-2z" />
		</svg>
	);
}

export function FolderMove({ size = 21, className = "" }: { size?: number; className?: string }) {
	return (
		<svg viewBox="0 0 24 24" height={size} width={size} className={className} fill="currentColor">
			<path
				fill="currentColor"
				d="M4 20q-.825 0-1.412-.587T2 18V6q0-.825.588-1.412T4 4h5.175q.4 0 .763.15t.637.425L12 6h8q.825 0 1.413.588T22 8v10q0 .825-.587 1.413T20 20zm0-2h16V8h-8.825l-2-2H4zm0 0V6zm8.2-4l-.925.925q-.275.275-.275.7t.275.7t.7.275t.7-.275L15.3 13.7q.3-.3.3-.7t-.3-.7l-2.625-2.625q-.275-.275-.7-.275t-.7.275t-.275.7t.275.7L12.2 12H9q-.425 0-.712.288T8 13t.288.713T9 14z"
			/>
		</svg>
	);
}

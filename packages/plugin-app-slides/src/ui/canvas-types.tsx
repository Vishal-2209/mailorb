"use client";

import { cn } from "@mailorb/plugin-sdk/ui";

export type SlideLayout = "title" | "bullets" | "split" | "quote" | "blank";
export type SlideTheme = "blue" | "emerald" | "violet" | "amber" | "slate" | "dark";
export type SlideTransition = "none" | "fade" | "slide" | "zoom";
export type ShapeKind = "rect" | "rounded" | "circle" | "triangle" | "arrow" | "star" | "line";

export type SlideElement = {
	id: string;
	type: "text" | "shape" | "image" | "table";
	shapeKind?: ShapeKind;
	x: number;
	y: number;
	w: number;
	h: number;
	rotation?: number;
	opacity?: number;
	locked?: boolean;
	text?: string;
	src?: string;
	bg?: string;
	color?: string;
	borderColor?: string;
	borderWidth?: number;
	fontFamily?: "sans" | "serif" | "mono";
	fontSize?: number;
	bold?: boolean;
	italic?: boolean;
	underline?: boolean;
	strikethrough?: boolean;
	align?: "left" | "center" | "right";
	valign?: "top" | "middle" | "bottom";
	radius?: number;
	tableData?: string[][];
};

export type SlideItem = {
	id: string;
	layout: SlideLayout;
	title: string;
	subtitle?: string;
	body: string;
	rightBody?: string;
	notes?: string;
	background?: string;
	transition?: SlideTransition;
	elements?: SlideElement[];
};

export const THEMES: Record<SlideTheme, { name: string; bg: string; fg: string; muted: string; accent: string; surface: string }> = {
	blue: { name: "Simple Light Blue", bg: "#FFFFFF", fg: "#202124", muted: "#5F6368", accent: "#1A73E8", surface: "#F1F3F4" },
	amber: { name: "Warm Amber", bg: "#FFFDF7", fg: "#202124", muted: "#5F6368", accent: "#F4B400", surface: "#FEF7E0" },
	emerald: { name: "Swiss Emerald", bg: "#FFFFFF", fg: "#111827", muted: "#4B5563", accent: "#0F9D58", surface: "#ECFDF5" },
	violet: { name: "Modern Violet", bg: "#FFFFFF", fg: "#1F1B2E", muted: "#5B5470", accent: "#7C3AED", surface: "#F5F3FF" },
	slate: { name: "Editorial Slate", bg: "#F8FAFC", fg: "#0F172A", muted: "#475569", accent: "#334155", surface: "#E2E8F0" },
	dark: { name: "Simple Dark", bg: "#202124", fg: "#F8FAFC", muted: "#BDC1C6", accent: "#8AB4F8", surface: "#303134" },
};

export const SWATCHES = ["#FFFFFF", "#F8F9FA", "#FEF7E0", "#E8F0FE", "#E6F4EA", "#F3E8FD", "#FCE8E6", "#202124", "#1A73E8", "#0F9D58", "#F4B400", "#D93025", "#7C3AED"];

export function fontStack(family?: "sans" | "serif" | "mono"): string {
	if (family === "serif") return "Georgia, 'Times New Roman', serif";
	if (family === "mono") return "'Courier New', monospace";
	return "Inter, Arial, sans-serif";
}

export function ShapeGraphic({ el }: { el: SlideElement }) {
	const kind = el.shapeKind ?? "rect";
	const fill = el.bg && el.bg !== "transparent" ? el.bg : "#E8F0FE";
	const stroke = el.borderColor || "#1A73E8";
	const strokeW = el.borderWidth ?? 2;

	if (kind === "line") {
		return (
			<svg viewBox="0 0 100 20" preserveAspectRatio="none" className="h-full w-full">
				<line x1="2" y1="10" x2="98" y2="10" stroke={stroke} strokeWidth={Math.max(2, strokeW * 1.5)} strokeLinecap="round" />
			</svg>
		);
	}
	if (kind === "triangle") {
		return (
			<svg viewBox="0 0 100 100" preserveAspectRatio="none" className="h-full w-full">
				<polygon points="50,4 96,95 4,95" fill={fill} stroke={stroke} strokeWidth={strokeW} strokeLinejoin="round" />
			</svg>
		);
	}
	if (kind === "arrow") {
		return (
			<svg viewBox="0 0 100 100" preserveAspectRatio="none" className="h-full w-full">
				<polygon points="4,30 62,30 62,10 96,50 62,90 62,70 4,70" fill={fill} stroke={stroke} strokeWidth={strokeW} strokeLinejoin="round" />
			</svg>
		);
	}
	if (kind === "star") {
		return (
			<svg viewBox="0 0 100 100" preserveAspectRatio="none" className="h-full w-full">
				<polygon
					points="50,4 63,36 97,38 70,60 79,94 50,75 21,94 30,60 3,38 37,36"
					fill={fill}
					stroke={stroke}
					strokeWidth={strokeW}
					strokeLinejoin="round"
				/>
			</svg>
		);
	}
	if (kind === "circle") {
		return (
			<div
				className="h-full w-full rounded-full"
				style={{
					backgroundColor: fill,
					border: strokeW > 0 ? `${strokeW}px solid ${stroke}` : undefined,
				}}
			/>
		);
	}
	return (
		<div
			className="h-full w-full"
			style={{
				backgroundColor: fill,
				border: strokeW > 0 ? `${strokeW}px solid ${stroke}` : undefined,
				borderRadius: kind === "rounded" ? `${el.radius ?? 14}px` : `${el.radius ?? 4}px`,
			}}
		/>
	);
}

export function SlideContentView({
	slide,
	theme,
	readOnly = true,
	className,
}: {
	slide: SlideItem;
	theme: SlideTheme;
	readOnly?: boolean;
	className?: string;
}) {
	const pal = THEMES[theme] ?? THEMES.blue;
	const bg = slide.background || pal.bg;
	const isDarkBg = bg.toLowerCase() === "#202124";
	const fg = isDarkBg ? "#F8FAFC" : pal.fg;
	const muted = isDarkBg ? "#BDC1C6" : pal.muted;
	const bulletLines = (slide.body ?? "")
		.split("\n")
		.map((l) => l.trim())
		.filter(Boolean);
	const rightLines = (slide.rightBody ?? "")
		.split("\n")
		.map((l) => l.trim())
		.filter(Boolean);

	return (
		<div className={cn("relative h-full w-full overflow-hidden select-none", className)} style={{ backgroundColor: bg, color: fg }}>
			<div className="h-[5px] w-full shrink-0" style={{ backgroundColor: pal.accent }} />
			<div className="flex h-[calc(100%-5px)] flex-col p-[6%]">
				{slide.layout === "title" ? (
					<div className="flex flex-1 flex-col items-center justify-center text-center px-[6%]">
						<h2 className="font-semibold tracking-tight leading-[1.15]" style={{ fontSize: "clamp(14px, 4.4cqw, 44px)" }}>
							{slide.title}
						</h2>
						{slide.subtitle ? (
							<p className="mt-3" style={{ color: muted, fontSize: "clamp(10px, 2cqw, 20px)" }}>
								{slide.subtitle}
							</p>
						) : null}
					</div>
				) : slide.layout === "quote" ? (
					<div className="flex flex-1 flex-col justify-center px-[8%]">
						<div className="border-l-4 pl-6" style={{ borderColor: pal.accent }}>
							<p className="font-medium italic leading-snug" style={{ fontSize: "clamp(12px, 3.2cqw, 30px)" }}>
								“{slide.body || slide.title}”
							</p>
							{slide.subtitle ? (
								<p className="mt-3" style={{ color: muted, fontSize: "clamp(9px, 1.8cqw, 16px)" }}>
									— {slide.subtitle}
								</p>
							) : null}
						</div>
					</div>
				) : slide.layout === "split" ? (
					<div className="flex flex-1 flex-col">
						<h3 className="mb-4 font-semibold tracking-tight" style={{ fontSize: "clamp(12px, 3cqw, 28px)" }}>
							{slide.title}
						</h3>
						<div className="grid flex-1 grid-cols-2 gap-6">
							<div className="rounded-lg p-4" style={{ backgroundColor: pal.surface }}>
								<ul className="space-y-2 list-disc pl-5" style={{ fontSize: "clamp(9px, 1.7cqw, 16px)" }}>
									{bulletLines.map((line, i) => (
										<li key={i}>{line}</li>
									))}
								</ul>
							</div>
							<div className="rounded-lg p-4" style={{ backgroundColor: pal.surface }}>
								<ul className="space-y-2 list-disc pl-5" style={{ fontSize: "clamp(9px, 1.7cqw, 16px)" }}>
									{rightLines.map((line, i) => (
										<li key={i}>{line}</li>
									))}
								</ul>
							</div>
						</div>
					</div>
				) : slide.layout === "bullets" ? (
					<div className="flex flex-1 flex-col">
						<h3 className="mb-4 font-semibold tracking-tight" style={{ fontSize: "clamp(12px, 3.2cqw, 30px)" }}>
							{slide.title}
						</h3>
						<ul className="flex-1 space-y-2.5 list-disc pl-6" style={{ fontSize: "clamp(10px, 1.8cqw, 18px)" }}>
							{bulletLines.map((line, i) => (
								<li key={i}>{line}</li>
							))}
						</ul>
					</div>
				) : null}
			</div>

			{readOnly
				? (slide.elements ?? []).map((el) => (
						<div
							key={el.id}
							style={{
								position: "absolute",
								left: `${el.x}%`,
								top: `${el.y}%`,
								width: `${el.w}%`,
								height: `${el.h}%`,
								transform: el.rotation ? `rotate(${el.rotation}deg)` : undefined,
								opacity: el.opacity ?? 1,
							}}
						>
							{el.type === "image" && el.src ? (
								<img src={el.src} alt={el.text ?? "Slide visual"} className="h-full w-full rounded object-contain" />
							) : el.type === "shape" ? (
								<div className="relative h-full w-full">
									<ShapeGraphic el={el} />
									{el.text ? (
										<div
											className="absolute inset-0 flex items-center justify-center p-2"
											style={{
												color: el.color || fg,
												fontFamily: fontStack(el.fontFamily),
												fontSize: el.fontSize ?? 16,
												fontWeight: el.bold ? 700 : 400,
												fontStyle: el.italic ? "italic" : "normal",
												textDecoration: el.underline ? "underline" : "none",
												textAlign: el.align ?? "center",
											}}
										>
											{el.text}
										</div>
									) : null}
								</div>
							) : el.type === "table" && el.tableData ? (
								<table className="h-full w-full border-collapse text-xs" style={{ fontFamily: fontStack(el.fontFamily), color: el.color || fg }}>
									<tbody>
										{el.tableData.map((row, ri) => (
											<tr key={ri}>
												{row.map((cell, ci) => (
													<td
														key={ci}
														className="border p-1.5 align-top"
														style={{
															borderColor: el.borderColor || "#CBD5E1",
															backgroundColor: ri === 0 ? pal.surface : el.bg && el.bg !== "transparent" ? el.bg : "#FFFFFF",
															fontWeight: ri === 0 ? 600 : 400,
														}}
													>
														{cell}
													</td>
												))}
											</tr>
										))}
									</tbody>
								</table>
							) : (
								<div
									className="h-full w-full whitespace-pre-wrap p-2"
									style={{
										backgroundColor: el.bg && el.bg !== "transparent" ? el.bg : "transparent",
										color: el.color || fg,
										fontFamily: fontStack(el.fontFamily),
										fontSize: el.fontSize ?? 18,
										fontWeight: el.bold ? 700 : 400,
										fontStyle: el.italic ? "italic" : "normal",
										textDecoration: el.underline ? "underline" : el.strikethrough ? "line-through" : "none",
										textAlign: el.align ?? "left",
										borderRadius: el.radius ?? 4,
									}}
								>
									{el.text}
								</div>
							)}
						</div>
					))
				: null}
		</div>
	);
}

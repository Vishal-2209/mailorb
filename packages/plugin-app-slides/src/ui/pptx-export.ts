"use client";

import { THEMES, type SlideItem, type SlideTheme } from "./canvas-types";

function hexNoHash(color: string | undefined, fallback: string): string {
	const clean = (color || fallback).replace("#", "").trim();
	return /^[0-9a-fA-F]{6}$/.test(clean) ? clean.toUpperCase() : fallback.replace("#", "").toUpperCase();
}

export async function exportDeckToPptx(title: string, theme: SlideTheme, slides: SlideItem[]) {
	const PptxGenJS = (await import("pptxgenjs")).default;
	const pptx = new PptxGenJS();
	pptx.layout = "LAYOUT_16x9"; // 10 x 5.625 inches
	pptx.title = title || "Presentation";
	pptx.author = "Mailorb Slideorb";

	const pal = THEMES[theme] ?? THEMES.blue;
	const SLIDE_W = 10;
	const SLIDE_H = 5.625;

	for (const s of slides) {
		const slide = pptx.addSlide();
		const bgHex = hexNoHash(s.background, pal.bg);
		const isDark = bgHex === "202124";
		const fgHex = isDark ? "F8FAFC" : hexNoHash(pal.fg, "202124");
		const mutedHex = isDark ? "BDC1C6" : hexNoHash(pal.muted, "5F6368");
		const accentHex = hexNoHash(pal.accent, "1A73E8");

		slide.background = { color: bgHex };
		slide.addShape("rect", {
			x: 0,
			y: 0,
			w: SLIDE_W,
			h: 0.06,
			fill: { color: accentHex },
			line: { color: accentHex, width: 0 },
		});

		if (s.layout === "title") {
			slide.addText(s.title || "", {
				x: 0.8,
				y: 1.7,
				w: 8.4,
				h: 1.3,
				fontSize: 36,
				bold: true,
				color: fgHex,
				align: "center",
				valign: "middle",
			});
			if (s.subtitle) {
				slide.addText(s.subtitle, {
					x: 1.2,
					y: 3.1,
					w: 7.6,
					h: 0.9,
					fontSize: 18,
					color: mutedHex,
					align: "center",
					valign: "top",
				});
			}
		} else if (s.layout === "quote") {
			slide.addShape("rect", { x: 0.9, y: 1.5, w: 0.08, h: 2.3, fill: { color: accentHex }, line: { color: accentHex, width: 0 } });
			slide.addText(`“${s.body || s.title || ""}”`, {
				x: 1.2,
				y: 1.5,
				w: 7.8,
				h: 1.8,
				fontSize: 26,
				italic: true,
				color: fgHex,
			});
			if (s.subtitle) {
				slide.addText(`— ${s.subtitle}`, { x: 1.2, y: 3.4, w: 7.8, h: 0.5, fontSize: 15, color: mutedHex });
			}
		} else if (s.layout === "split") {
			slide.addText(s.title || "", { x: 0.6, y: 0.35, w: 8.8, h: 0.7, fontSize: 26, bold: true, color: fgHex });
			const left = (s.body || "").split("\n").filter(Boolean);
			const right = (s.rightBody || "").split("\n").filter(Boolean);
			slide.addText(left.map((t) => ({ text: t, options: { bullet: true } })), {
				x: 0.6,
				y: 1.25,
				w: 4.2,
				h: 3.8,
				fontSize: 15,
				color: fgHex,
				fill: { color: hexNoHash(pal.surface, "F1F3F4") },
				margin: 12,
				valign: "top",
			});
			slide.addText(right.map((t) => ({ text: t, options: { bullet: true } })), {
				x: 5.2,
				y: 1.25,
				w: 4.2,
				h: 3.8,
				fontSize: 15,
				color: fgHex,
				fill: { color: hexNoHash(pal.surface, "F1F3F4") },
				margin: 12,
				valign: "top",
			});
		} else if (s.layout === "bullets") {
			slide.addText(s.title || "", { x: 0.6, y: 0.35, w: 8.8, h: 0.75, fontSize: 28, bold: true, color: fgHex });
			const lines = (s.body || "").split("\n").filter(Boolean);
			slide.addText(lines.map((t) => ({ text: t, options: { bullet: true } })), {
				x: 0.7,
				y: 1.3,
				w: 8.6,
				h: 3.8,
				fontSize: 17,
				color: fgHex,
				valign: "top",
			});
		}

		for (const el of s.elements ?? []) {
			const ex = (el.x / 100) * SLIDE_W;
			const ey = (el.y / 100) * SLIDE_H;
			const ew = Math.max(0.2, (el.w / 100) * SLIDE_W);
			const eh = Math.max(0.2, (el.h / 100) * SLIDE_H);
			if (el.type === "image" && el.src) {
				try {
					slide.addImage({
						...(el.src.startsWith("data:") ? { data: el.src } : { path: el.src }),
						x: ex,
						y: ey,
						w: ew,
						h: eh,
						rotate: el.rotation ?? 0,
					});
				} catch {
					/* skip unloadable external image URLs */
				}
			} else if (el.type === "table" && el.tableData?.length) {
				slide.addTable(
					el.tableData.map((r, ri) =>
						r.map((c) => ({
							text: c,
							options: {
								bold: ri === 0,
								fill: { color: ri === 0 ? hexNoHash(pal.surface, "F1F3F4") : "FFFFFF" },
								color: hexNoHash(el.color, fgHex),
								fontSize: 12,
							},
						})),
					),
					{ x: ex, y: ey, w: ew, border: { type: "solid", color: hexNoHash(el.borderColor, "CBD5E1"), pt: 1 } },
				);
			} else if (el.type === "shape") {
				const shapeMap = {
					rect: "rect",
					rounded: "roundRect",
					circle: "ellipse",
					triangle: "triangle",
					arrow: "rightArrow",
					star: "star5",
					line: "line",
				} as const;
				const shapeType = shapeMap[el.shapeKind ?? "rect"];
				const shapeColor = el.bg && el.bg !== "transparent" ? hexNoHash(el.bg, "E8F0FE") : "E8F0FE";
				const borderHex = hexNoHash(el.borderColor, accentHex);
				slide.addShape(shapeType, {
					x: ex,
					y: ey,
					w: ew,
					h: eh,
					rotate: el.rotation ?? 0,
					fill: el.shapeKind === "line" ? undefined : { color: shapeColor },
					line: { color: borderHex, width: el.borderWidth ?? 2 },
				});
				if (el.text) {
					slide.addText(el.text, {
						x: ex,
						y: ey,
						w: ew,
						h: eh,
						rotate: el.rotation ?? 0,
						fontSize: Math.max(10, Math.round((el.fontSize ?? 16) * 0.75)),
						bold: Boolean(el.bold),
						italic: Boolean(el.italic),
						underline: el.underline ? { style: "sng" } : undefined,
						color: hexNoHash(el.color, fgHex),
						align: el.align ?? "center",
						valign: "middle",
					});
				}
			} else if (el.type === "text") {
				slide.addText(el.text || "", {
					x: ex,
					y: ey,
					w: ew,
					h: eh,
					rotate: el.rotation ?? 0,
					fontSize: Math.max(10, Math.round((el.fontSize ?? 18) * 0.75)),
					bold: Boolean(el.bold),
					italic: Boolean(el.italic),
					underline: el.underline ? { style: "sng" } : undefined,
					color: hexNoHash(el.color, fgHex),
					fill: el.bg && el.bg !== "transparent" ? { color: hexNoHash(el.bg, bgHex) } : undefined,
					align: el.align ?? "left",
					valign: "top",
				});
			}
		}

		if (s.notes) slide.addNotes(s.notes);
	}

	await pptx.writeFile({ fileName: `${title.trim() || "presentation"}.pptx` });
}

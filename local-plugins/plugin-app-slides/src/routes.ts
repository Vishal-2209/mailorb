import { z } from "zod";
import { appGate } from "@mailorb/plugin-sdk/host/lib/apps/gate";
import { getCurrentUser } from "@mailorb/plugin-sdk/host/lib/auth/cookies";
import { hasValidSessionMutationOrigin } from "@mailorb/plugin-sdk/host/lib/auth/origin";
import { getEnv } from "@mailorb/plugin-sdk/host/lib/cloudflare";

export type SlideLayout = "title" | "bullets" | "split" | "quote" | "blank";
export type SlideTheme = "blue" | "emerald" | "violet" | "amber" | "slate" | "dark";
export type SlideTransition = "none" | "fade" | "slide" | "zoom";

export type SlideElement = {
	id: string;
	type: "text" | "shape" | "image" | "table";
	shapeKind?: "rect" | "rounded" | "circle" | "triangle" | "arrow" | "star" | "line";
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

type DeckRow = {
	id: string;
	owner_id: string;
	title: string;
	theme: string;
	slides: string;
	slide_count?: number;
	settings?: string;
	share_token?: string | null;
	starred: number;
	trashed: number;
	created_at: number;
	updated_at: number;
};

type DeckSummaryRow = Omit<DeckRow, "slides">;

type VersionRow = {
	id: string;
	deck_id: string;
	label: string;
	theme: string;
	slides: string;
	created_by: string;
	created_at: number;
};

type CommentRow = {
	id: string;
	deck_id: string;
	slide_id: string;
	author_id: string;
	author_name: string;
	body: string;
	resolved: number;
	created_at: number;
};

const slideElementSchema = z.object({
	id: z.string().trim().min(1).max(64),
	type: z.enum(["text", "shape", "image", "table"]),
	shapeKind: z.enum(["rect", "rounded", "circle", "triangle", "arrow", "star", "line"]).optional(),
	x: z.number(),
	y: z.number(),
	w: z.number(),
	h: z.number(),
	rotation: z.number().optional(),
	opacity: z.number().optional(),
	locked: z.boolean().optional(),
	text: z.string().max(10_000).optional(),
	src: z.string().max(250_000).optional(),
	bg: z.string().max(64).optional(),
	color: z.string().max(64).optional(),
	borderColor: z.string().max(64).optional(),
	borderWidth: z.number().optional(),
	fontFamily: z.enum(["sans", "serif", "mono"]).optional(),
	fontSize: z.number().optional(),
	bold: z.boolean().optional(),
	italic: z.boolean().optional(),
	underline: z.boolean().optional(),
	strikethrough: z.boolean().optional(),
	align: z.enum(["left", "center", "right"]).optional(),
	valign: z.enum(["top", "middle", "bottom"]).optional(),
	radius: z.number().optional(),
	tableData: z.array(z.array(z.string().max(500)).max(12)).max(12).optional(),
});

const slideSchema = z.object({
	id: z.string().trim().min(1).max(64),
	layout: z.enum(["title", "bullets", "split", "quote", "blank"]),
	title: z.string().max(300),
	subtitle: z.string().max(400).optional(),
	body: z.string().max(10_000),
	rightBody: z.string().max(10_000).optional(),
	notes: z.string().max(5_000).optional(),
	background: z.string().max(64).optional(),
	transition: z.enum(["none", "fade", "slide", "zoom"]).optional(),
	elements: z.array(slideElementSchema).max(80).optional(),
});

const createSchema = z.object({
	title: z.string().trim().min(1).max(200).default("Untitled presentation"),
	theme: z.enum(["blue", "emerald", "violet", "amber", "slate", "dark"]).default("blue"),
	slides: z.array(slideSchema).min(1).max(120).optional(),
});

const patchSchema = z.object({
	title: z.string().trim().min(1).max(200).optional(),
	theme: z.enum(["blue", "emerald", "violet", "amber", "slate", "dark"]).optional(),
	slides: z.array(slideSchema).min(1).max(120).optional(),
	settings: z.record(z.string(), z.unknown()).optional(),
	starred: z.boolean().optional(),
	trashed: z.boolean().optional(),
});

const versionSchema = z.object({
	label: z.string().trim().min(1).max(160).default("Named version"),
});

const commentSchema = z.object({
	slideId: z.string().max(64).default(""),
	body: z.string().trim().min(1).max(2000),
});

function json(data: unknown, status = 200) {
	return Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
}

function parseSlides(raw: string): SlideItem[] {
	try {
		const parsed = JSON.parse(raw);
		return Array.isArray(parsed) ? parsed : [];
	} catch {
		return [];
	}
}

function toSummary(row: DeckSummaryRow) {
	return {
		id: row.id,
		title: row.title,
		theme: (row.theme || "blue") as SlideTheme,
		slideCount: Number(row.slide_count ?? 1),
		starred: Boolean(Number(row.starred)),
		trashed: Boolean(Number(row.trashed)),
		shareToken: row.share_token ?? null,
		createdAt: Number(row.created_at),
		updatedAt: Number(row.updated_at),
	};
}

function toDeck(row: DeckRow) {
	const slides = parseSlides(row.slides);
	return {
		id: row.id,
		title: row.title,
		theme: (row.theme || "blue") as SlideTheme,
		slides,
		slideCount: slides.length,
		starred: Boolean(Number(row.starred)),
		trashed: Boolean(Number(row.trashed)),
		shareToken: row.share_token ?? null,
		createdAt: Number(row.created_at),
		updatedAt: Number(row.updated_at),
	};
}

function boundedInt(raw: string | null, fallback: number, min: number, max: number): number {
	const parsed = Number(raw);
	return Number.isFinite(parsed) ? Math.max(min, Math.min(max, Math.floor(parsed))) : fallback;
}

function normalizeParams(raw: Record<string, string | string[]>): Record<string, string> {
	return Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, Array.isArray(v) ? (v[0] ?? "") : v]));
}

function guarded(run: (request: Request, params: Record<string, string>, ctx: { db: D1Database; userId: string; userName: string }) => Promise<Response>) {
	return appGate("app-slides", async (request: Request, context: { params: Promise<Record<string, string | string[]>> }) => {
		try {
			const env = getEnv();
			const user = await getCurrentUser(env, request);
			if (!user) return json({ error: "Sign in to use Slides." }, 401);
			if (request.method !== "GET" && !hasValidSessionMutationOrigin(request)) return json({ error: "Invalid request origin." }, 403);
			const display = (user as { name?: string; email?: string }).name || (user as { email?: string }).email || "Owner";
			return await run(request, normalizeParams(await context.params), { db: env.DB, userId: user.id, userName: display });
		} catch (error) {
			console.error("Slides request failed", error);
			return json({ error: error instanceof Error ? error.message : "Slides request failed." }, 500);
		}
	});
}

function publicRoute(run: (request: Request, params: Record<string, string>, db: D1Database) => Promise<Response>) {
	return appGate("app-slides", async (request: Request, context: { params: Promise<Record<string, string | string[]>> }) => {
		try {
			const env = getEnv();
			return await run(request, normalizeParams(await context.params), env.DB);
		} catch (error) {
			console.error("Public slides request failed", error);
			return json({ error: error instanceof Error ? error.message : "Slides request failed." }, 500);
		}
	});
}

const DEFAULT_SLIDES: SlideItem[] = [
	{
		id: "s1",
		layout: "title",
		title: "Untitled Presentation",
		subtitle: "Prepared in Slideorb",
		body: "",
		notes: "Welcome everyone and introduce the goal of this deck.",
	},
];

export default {
	slides: {
		GET: guarded(async (request, _params, { db, userId }) => {
			const url = new URL(request.url);
			const limit = boundedInt(url.searchParams.get("limit"), 40, 1, 100);
			const offset = boundedInt(url.searchParams.get("offset"), 0, 0, 10_000);
			const { results } = await db
				.prepare(
					"SELECT id, owner_id, title, theme, slide_count, share_token, starred, trashed, created_at, updated_at FROM slides_decks WHERE owner_id = ? ORDER BY updated_at DESC LIMIT ? OFFSET ?",
				)
				.bind(userId, limit + 1, offset)
				.all<DeckSummaryRow>();
			const hasMore = results.length > limit;
			const slice = hasMore ? results.slice(0, limit) : results;
			return json({ decks: slice.map(toSummary), hasMore });
		}),
		POST: guarded(async (request, _params, { db, userId }) => {
			const parsed = createSchema.safeParse(await request.json().catch(() => ({})));
			if (!parsed.success) return json({ error: "Invalid presentation payload." }, 400);
			const id = crypto.randomUUID();
			const now = Date.now();
			const slides = parsed.data.slides ?? DEFAULT_SLIDES;
			await db
				.prepare(
					"INSERT INTO slides_decks (id, owner_id, title, theme, slides, slide_count, settings, share_token, starred, trashed, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, '{}', NULL, 0, 0, ?, ?)",
				)
				.bind(id, userId, parsed.data.title, parsed.data.theme, JSON.stringify(slides), slides.length, now, now)
				.run();
			return json(
				{
					deck: {
						id,
						title: parsed.data.title,
						theme: parsed.data.theme,
						slides,
						slideCount: slides.length,
						starred: false,
						trashed: false,
						shareToken: null,
						createdAt: now,
						updatedAt: now,
					},
				},
				201,
			);
		}),
	},
	"slides/[id]": {
		GET: guarded(async (_req, { id }, { db, userId }) => {
			const row = await db.prepare("SELECT * FROM slides_decks WHERE id = ? AND owner_id = ?").bind(id, userId).first<DeckRow>();
			if (!row) return json({ error: "Presentation not found." }, 404);
			return json({ deck: toDeck(row) });
		}),
		PATCH: guarded(async (request, { id }, { db, userId }) => {
			const parsed = patchSchema.safeParse(await request.json().catch(() => ({})));
			if (!parsed.success) return json({ error: "Invalid update payload." }, 400);
			const now = Date.now();
			const sets: string[] = [];
			const binds: unknown[] = [];

			if (parsed.data.title !== undefined) {
				sets.push("title = ?");
				binds.push(parsed.data.title);
			}
			if (parsed.data.theme !== undefined) {
				sets.push("theme = ?");
				binds.push(parsed.data.theme);
			}
			if (parsed.data.slides !== undefined) {
				sets.push("slides = ?", "slide_count = ?");
				binds.push(JSON.stringify(parsed.data.slides), parsed.data.slides.length);
			}
			if (parsed.data.settings !== undefined) {
				sets.push("settings = ?");
				binds.push(JSON.stringify(parsed.data.settings));
			}
			if (parsed.data.starred !== undefined) {
				sets.push("starred = ?");
				binds.push(parsed.data.starred ? 1 : 0);
			}
			if (parsed.data.trashed !== undefined) {
				sets.push("trashed = ?");
				binds.push(parsed.data.trashed ? 1 : 0);
			}
			if (sets.length === 0) return json({ error: "No fields provided to update." }, 400);
			sets.push("updated_at = ?");
			binds.push(now, id, userId);

			const result = await db
				.prepare(`UPDATE slides_decks SET ${sets.join(", ")} WHERE id = ? AND owner_id = ?`)
				.bind(...binds)
				.run();
			if ((result.meta as { changes?: number } | undefined)?.changes === 0) {
				return json({ error: "Presentation not found." }, 404);
			}
			return json({ ok: true, deck: { id, updatedAt: now } });
		}),
		DELETE: guarded(async (_req, { id }, { db, userId }) => {
			const owned = await db.prepare("SELECT id FROM slides_decks WHERE id = ? AND owner_id = ?").bind(id, userId).first<{ id: string }>();
			if (!owned) return json({ error: "Presentation not found." }, 404);
			await db.prepare("DELETE FROM slides_versions WHERE deck_id = ?").bind(id).run();
			await db.prepare("DELETE FROM slides_comments WHERE deck_id = ?").bind(id).run();
			await db.prepare("DELETE FROM slides_decks WHERE id = ? AND owner_id = ?").bind(id, userId).run();
			return json({ ok: true });
		}),
	},
	"slides/[id]/versions": {
		GET: guarded(async (_req, { id }, { db, userId }) => {
			const owned = await db.prepare("SELECT id FROM slides_decks WHERE id = ? AND owner_id = ?").bind(id, userId).first<{ id: string }>();
			if (!owned) return json({ error: "Presentation not found." }, 404);
			const { results } = await db
				.prepare("SELECT id, deck_id, label, theme, created_by, created_at FROM slides_versions WHERE deck_id = ? ORDER BY created_at DESC LIMIT 50")
				.bind(id)
				.all<Omit<VersionRow, "slides">>();
			return json({
				versions: results.map((v) => ({
					id: v.id,
					label: v.label,
					theme: v.theme,
					createdBy: v.created_by,
					createdAt: Number(v.created_at),
				})),
			});
		}),
		POST: guarded(async (request, { id }, { db, userId, userName }) => {
			const deck = await db.prepare("SELECT id, theme, slides FROM slides_decks WHERE id = ? AND owner_id = ?").bind(id, userId).first<{ id: string; theme: string; slides: string }>();
			if (!deck) return json({ error: "Presentation not found." }, 404);
			const parsed = versionSchema.safeParse(await request.json().catch(() => ({})));
			if (!parsed.success) return json({ error: "Invalid label." }, 400);
			const vid = crypto.randomUUID();
			const now = Date.now();
			await db
				.prepare("INSERT INTO slides_versions (id, deck_id, label, theme, slides, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
				.bind(vid, id, parsed.data.label, deck.theme, deck.slides, userName, now)
				.run();
			return json({ version: { id: vid, label: parsed.data.label, theme: deck.theme, createdBy: userName, createdAt: now } }, 201);
		}),
	},
	"slides/[id]/versions/[vid]/restore": {
		POST: guarded(async (_req, { id, vid }, { db, userId, userName }) => {
			const deck = await db.prepare("SELECT id, theme, slides FROM slides_decks WHERE id = ? AND owner_id = ?").bind(id, userId).first<{ id: string; theme: string; slides: string }>();
			if (!deck) return json({ error: "Presentation not found." }, 404);
			const snap = await db.prepare("SELECT * FROM slides_versions WHERE id = ? AND deck_id = ?").bind(vid, id).first<VersionRow>();
			if (!snap) return json({ error: "Version not found." }, 404);
			const now = Date.now();
			await db
				.prepare("INSERT INTO slides_versions (id, deck_id, label, theme, slides, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
				.bind(crypto.randomUUID(), id, "Before restore", deck.theme, deck.slides, userName, now)
				.run();
			const parsedSlides = parseSlides(snap.slides);
			await db
				.prepare("UPDATE slides_decks SET theme = ?, slides = ?, slide_count = ?, updated_at = ? WHERE id = ? AND owner_id = ?")
				.bind(snap.theme, snap.slides, parsedSlides.length, now, id, userId)
				.run();
			return json({ ok: true, theme: snap.theme, slides: parsedSlides, updatedAt: now });
		}),
	},
	"slides/[id]/comments": {
		GET: guarded(async (_req, { id }, { db, userId }) => {
			const owned = await db.prepare("SELECT id FROM slides_decks WHERE id = ? AND owner_id = ?").bind(id, userId).first<{ id: string }>();
			if (!owned) return json({ error: "Presentation not found." }, 404);
			const { results } = await db
				.prepare("SELECT * FROM slides_comments WHERE deck_id = ? ORDER BY created_at DESC LIMIT 200")
				.bind(id)
				.all<CommentRow>();
			return json({
				comments: results.map((c) => ({
					id: c.id,
					slideId: c.slide_id,
					authorId: c.author_id,
					authorName: c.author_name,
					body: c.body,
					resolved: Boolean(Number(c.resolved)),
					createdAt: Number(c.created_at),
				})),
			});
		}),
		POST: guarded(async (request, { id }, { db, userId, userName }) => {
			const owned = await db.prepare("SELECT id FROM slides_decks WHERE id = ? AND owner_id = ?").bind(id, userId).first<{ id: string }>();
			if (!owned) return json({ error: "Presentation not found." }, 404);
			const parsed = commentSchema.safeParse(await request.json().catch(() => null));
			if (!parsed.success) return json({ error: "Comment body is required." }, 400);
			const cid = crypto.randomUUID();
			const now = Date.now();
			await db
				.prepare("INSERT INTO slides_comments (id, deck_id, slide_id, author_id, author_name, body, resolved, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)")
				.bind(cid, id, parsed.data.slideId, userId, userName, parsed.data.body, now)
				.run();
			return json({
				comment: { id: cid, slideId: parsed.data.slideId, authorId: userId, authorName: userName, body: parsed.data.body, resolved: false, createdAt: now },
			}, 201);
		}),
	},
	"slides/[id]/comments/[cid]": {
		PATCH: guarded(async (request, { id, cid }, { db, userId }) => {
			const owned = await db.prepare("SELECT id FROM slides_decks WHERE id = ? AND owner_id = ?").bind(id, userId).first<{ id: string }>();
			if (!owned) return json({ error: "Presentation not found." }, 404);
			const body = (await request.json().catch(() => ({}))) as { resolved?: boolean };
			await db.prepare("UPDATE slides_comments SET resolved = ? WHERE id = ? AND deck_id = ?").bind(body.resolved ? 1 : 0, cid, id).run();
			return json({ ok: true });
		}),
		DELETE: guarded(async (_req, { id, cid }, { db, userId }) => {
			const owned = await db.prepare("SELECT id FROM slides_decks WHERE id = ? AND owner_id = ?").bind(id, userId).first<{ id: string }>();
			if (!owned) return json({ error: "Presentation not found." }, 404);
			await db.prepare("DELETE FROM slides_comments WHERE id = ? AND deck_id = ?").bind(cid, id).run();
			return json({ ok: true });
		}),
	},
	"slides/[id]/share": {
		POST: guarded(async (request, { id }, { db, userId }) => {
			const existing = await db.prepare("SELECT share_token FROM slides_decks WHERE id = ? AND owner_id = ?").bind(id, userId).first<{ share_token: string | null }>();
			if (!existing) return json({ error: "Presentation not found." }, 404);
			const body = (await request.json().catch(() => ({}))) as { enabled?: boolean; regenerate?: boolean };
			let token: string | null = existing.share_token;
			if (body.enabled === false) token = null;
			else if (!token || body.regenerate) token = crypto.randomUUID().replace(/-/g, "").slice(0, 16);
			await db.prepare("UPDATE slides_decks SET share_token = ? WHERE id = ? AND owner_id = ?").bind(token, id, userId).run();
			return json({ shareToken: token });
		}),
	},
	"slides/public/[token]": {
		GET: publicRoute(async (_req, { token }, db) => {
			const row = await db
				.prepare("SELECT title, theme, slides, trashed, updated_at FROM slides_decks WHERE share_token = ?")
				.bind(token)
				.first<Pick<DeckRow, "title" | "theme" | "slides" | "trashed" | "updated_at">>();
			if (!row || Number(row.trashed)) return json({ error: "Shared presentation not found." }, 404);
			return json({
				deck: {
					title: row.title,
					theme: (row.theme || "blue") as SlideTheme,
					slides: parseSlides(row.slides),
					updatedAt: Number(row.updated_at),
				},
			});
		}),
	},
};

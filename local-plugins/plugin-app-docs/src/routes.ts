import { z } from "zod";
import { appGate } from "@mailorb/plugin-sdk/host/lib/apps/gate";
import { getCurrentUser } from "@mailorb/plugin-sdk/host/lib/auth/cookies";
import { hasValidSessionMutationOrigin } from "@mailorb/plugin-sdk/host/lib/auth/origin";
import { getEnv } from "@mailorb/plugin-sdk/host/lib/cloudflare";

type DocRow = {
	id: string;
	owner_id: string;
	title: string;
	folder: string;
	content: string;
	excerpt?: string;
	word_count?: number;
	settings?: string;
	share_token?: string | null;
	starred: number;
	trashed: number;
	created_at: number;
	updated_at: number;
};

type DocSummaryRow = Omit<DocRow, "content">;

type VersionRow = {
	id: string;
	doc_id: string;
	label: string;
	content: string;
	created_by: string;
	created_at: number;
};

type CommentRow = {
	id: string;
	doc_id: string;
	author_id: string;
	author_name: string;
	quote: string;
	body: string;
	resolved: number;
	created_at: number;
};

export type DocSettings = {
	pageSize?: "letter" | "a4" | "pageless";
	orientation?: "portrait" | "landscape";
	margins?: "normal" | "narrow" | "wide";
	pageColor?: string;
};

export type DocSummary = {
	id: string;
	title: string;
	folder: string;
	excerpt: string;
	wordCount: number;
	starred: boolean;
	trashed: boolean;
	shareToken: string | null;
	createdAt: number;
	updatedAt: number;
};

export type DocRecord = DocSummary & {
	content: string;
	settings: DocSettings;
};

const createSchema = z.object({
	title: z.string().trim().min(1).max(200).default("Untitled document"),
	folder: z.string().trim().min(1).max(80).default("General"),
	content: z.string().max(1_500_000).default(""),
	settings: z.record(z.string(), z.unknown()).optional(),
});

const patchSchema = z.object({
	title: z.string().trim().min(1).max(200).optional(),
	folder: z.string().trim().min(1).max(80).optional(),
	content: z.string().max(1_500_000).optional(),
	settings: z.record(z.string(), z.unknown()).optional(),
	starred: z.boolean().optional(),
	trashed: z.boolean().optional(),
});

const versionSchema = z.object({
	label: z.string().trim().min(1).max(160).default("Named checkpoint"),
});

const commentSchema = z.object({
	quote: z.string().max(300).default(""),
	body: z.string().trim().min(1).max(2000),
});

function json(data: unknown, status = 200) {
	return Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
}

function parseJsonObj<T extends object>(raw: string | undefined, fallback: T): T {
	if (!raw) return fallback;
	try {
		const parsed = JSON.parse(raw);
		return parsed && typeof parsed === "object" ? (parsed as T) : fallback;
	} catch {
		return fallback;
	}
}

function summarizeText(raw: string): { excerpt: string; wordCount: number } {
	const plain = raw
		.replace(/<!--[\s\S]*?-->/g, " ")
		.replace(/<style[\s\S]*?<\/style>/gi, " ")
		.replace(/<[^>]+>/g, " ")
		.replace(/&nbsp;/gi, " ")
		.replace(/&amp;/gi, "&")
		.replace(/&lt;/gi, "<")
		.replace(/&gt;/gi, ">")
		.replace(/&quot;/gi, '"')
		.replace(/&#39;/gi, "'")
		.replace(/^#{1,6}\s+/gm, "")
		.replace(/[`*_~>\-\[\]()]/g, " ")
		.replace(/\s+/g, " ")
		.trim();
	const words = plain ? plain.split(" ").filter(Boolean).length : 0;
	return { excerpt: plain.slice(0, 240), wordCount: words };
}

function toSummary(row: DocSummaryRow): DocSummary {
	return {
		id: row.id,
		title: row.title,
		folder: row.folder,
		excerpt: row.excerpt ?? "",
		wordCount: Number(row.word_count ?? 0),
		starred: Boolean(Number(row.starred)),
		trashed: Boolean(Number(row.trashed)),
		shareToken: row.share_token ?? null,
		createdAt: Number(row.created_at),
		updatedAt: Number(row.updated_at),
	};
}

function toRecord(row: DocRow): DocRecord {
	const summary =
		row.excerpt !== undefined && row.word_count !== undefined && (row.excerpt !== "" || Number(row.word_count) > 0 || !row.content)
			? { excerpt: row.excerpt, wordCount: Number(row.word_count) }
			: summarizeText(row.content);
	return {
		id: row.id,
		title: row.title,
		folder: row.folder,
		excerpt: summary.excerpt,
		wordCount: summary.wordCount,
		content: row.content,
		settings: parseJsonObj<DocSettings>(row.settings, {}),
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

function guarded(
	run: (request: Request, params: Record<string, string>, ctx: { db: D1Database; userId: string; userName: string }) => Promise<Response>,
) {
	return appGate("app-docs", async (request: Request, context: { params: Promise<Record<string, string | string[]>> }) => {
		try {
			const env = getEnv();
			const user = await getCurrentUser(env, request);
			if (!user) return json({ error: "Sign in to use Docs." }, 401);
			if (request.method !== "GET" && !hasValidSessionMutationOrigin(request)) {
				return json({ error: "Invalid request origin." }, 403);
			}
			const display = (user as { name?: string; email?: string }).name || (user as { email?: string }).email || "Owner";
			return await run(request, normalizeParams(await context.params), { db: env.DB, userId: user.id, userName: display });
		} catch (error) {
			console.error("Docs request failed", error);
			return json({ error: error instanceof Error ? error.message : "Docs request failed." }, 500);
		}
	});
}

function publicRoute(run: (request: Request, params: Record<string, string>, db: D1Database) => Promise<Response>) {
	return appGate("app-docs", async (request: Request, context: { params: Promise<Record<string, string | string[]>> }) => {
		try {
			const env = getEnv();
			return await run(request, normalizeParams(await context.params), env.DB);
		} catch (error) {
			console.error("Public docs request failed", error);
			return json({ error: error instanceof Error ? error.message : "Docs request failed." }, 500);
		}
	});
}

export default {
	docs: {
		GET: guarded(async (request, _params, { db, userId }) => {
			const url = new URL(request.url);
			const limit = boundedInt(url.searchParams.get("limit"), 40, 1, 100);
			const offset = boundedInt(url.searchParams.get("offset"), 0, 0, 10_000);
			const { results } = await db
				.prepare(
					"SELECT id, owner_id, title, folder, excerpt, word_count, share_token, starred, trashed, created_at, updated_at FROM docs_documents WHERE owner_id = ? ORDER BY updated_at DESC LIMIT ? OFFSET ?",
				)
				.bind(userId, limit + 1, offset)
				.all<DocSummaryRow>();
			const hasMore = results.length > limit;
			const slice = hasMore ? results.slice(0, limit) : results;
			return json({ documents: slice.map(toSummary), hasMore });
		}),
		POST: guarded(async (request, _params, { db, userId }) => {
			const parsed = createSchema.safeParse(await request.json().catch(() => ({})));
			if (!parsed.success) return json({ error: "Invalid document payload." }, 400);
			const id = crypto.randomUUID();
			const now = Date.now();
			const { title, folder, content } = parsed.data;
			const settingsJson = JSON.stringify(parsed.data.settings ?? {});
			const { excerpt, wordCount } = summarizeText(content);
			await db
				.prepare(
					"INSERT INTO docs_documents (id, owner_id, title, folder, content, excerpt, word_count, settings, share_token, starred, trashed, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, 0, ?, ?)",
				)
				.bind(id, userId, title, folder, content, excerpt, wordCount, settingsJson, now, now)
				.run();
			return json(
				{
					document: {
						id,
						title,
						folder,
						content,
						excerpt,
						wordCount,
						settings: parsed.data.settings ?? {},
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
	"docs/[id]": {
		GET: guarded(async (_req, { id }, { db, userId }) => {
			const row = await db
				.prepare("SELECT * FROM docs_documents WHERE id = ? AND owner_id = ?")
				.bind(id, userId)
				.first<DocRow>();
			if (!row) return json({ error: "Document not found." }, 404);
			return json({ document: toRecord(row) });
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
			if (parsed.data.folder !== undefined) {
				sets.push("folder = ?");
				binds.push(parsed.data.folder);
			}
			let metaSummary: { excerpt: string; wordCount: number } | null = null;
			if (parsed.data.content !== undefined) {
				metaSummary = summarizeText(parsed.data.content);
				sets.push("content = ?", "excerpt = ?", "word_count = ?");
				binds.push(parsed.data.content, metaSummary.excerpt, metaSummary.wordCount);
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
				.prepare(`UPDATE docs_documents SET ${sets.join(", ")} WHERE id = ? AND owner_id = ?`)
				.bind(...binds)
				.run();
			if ((result.meta as { changes?: number } | undefined)?.changes === 0) {
				return json({ error: "Document not found." }, 404);
			}
			return json({
				ok: true,
				document: {
					id,
					updatedAt: now,
					...(metaSummary ? { excerpt: metaSummary.excerpt, wordCount: metaSummary.wordCount } : {}),
				},
			});
		}),
		DELETE: guarded(async (_req, { id }, { db, userId }) => {
			const owned = await db.prepare("SELECT id FROM docs_documents WHERE id = ? AND owner_id = ?").bind(id, userId).first<{ id: string }>();
			if (!owned) return json({ error: "Document not found." }, 404);
			await db.prepare("DELETE FROM docs_versions WHERE doc_id = ?").bind(id).run();
			await db.prepare("DELETE FROM docs_comments WHERE doc_id = ?").bind(id).run();
			await db.prepare("DELETE FROM docs_documents WHERE id = ? AND owner_id = ?").bind(id, userId).run();
			return json({ ok: true });
		}),
	},
	"docs/[id]/versions": {
		GET: guarded(async (_req, { id }, { db, userId }) => {
			const owned = await db.prepare("SELECT id FROM docs_documents WHERE id = ? AND owner_id = ?").bind(id, userId).first<{ id: string }>();
			if (!owned) return json({ error: "Document not found." }, 404);
			const { results } = await db
				.prepare("SELECT id, doc_id, label, created_by, created_at FROM docs_versions WHERE doc_id = ? ORDER BY created_at DESC LIMIT 50")
				.bind(id)
				.all<Omit<VersionRow, "content">>();
			return json({
				versions: results.map((v) => ({
					id: v.id,
					label: v.label,
					createdBy: v.created_by,
					createdAt: Number(v.created_at),
				})),
			});
		}),
		POST: guarded(async (request, { id }, { db, userId, userName }) => {
			const doc = await db.prepare("SELECT id, content FROM docs_documents WHERE id = ? AND owner_id = ?").bind(id, userId).first<{ id: string; content: string }>();
			if (!doc) return json({ error: "Document not found." }, 404);
			const parsed = versionSchema.safeParse(await request.json().catch(() => ({})));
			if (!parsed.success) return json({ error: "Invalid version label." }, 400);
			const vid = crypto.randomUUID();
			const now = Date.now();
			await db
				.prepare("INSERT INTO docs_versions (id, doc_id, label, content, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)")
				.bind(vid, id, parsed.data.label, doc.content, userName, now)
				.run();
			return json({ version: { id: vid, label: parsed.data.label, createdBy: userName, createdAt: now } }, 201);
		}),
	},
	"docs/[id]/versions/[vid]/restore": {
		POST: guarded(async (_req, { id, vid }, { db, userId, userName }) => {
			const doc = await db.prepare("SELECT id, content FROM docs_documents WHERE id = ? AND owner_id = ?").bind(id, userId).first<{ id: string; content: string }>();
			if (!doc) return json({ error: "Document not found." }, 404);
			const snap = await db.prepare("SELECT * FROM docs_versions WHERE id = ? AND doc_id = ?").bind(vid, id).first<VersionRow>();
			if (!snap) return json({ error: "Version not found." }, 404);
			const now = Date.now();
			// Preserve current state automatically before rolling back
			await db
				.prepare("INSERT INTO docs_versions (id, doc_id, label, content, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)")
				.bind(crypto.randomUUID(), id, "Before restore", doc.content, userName, now)
				.run();
			const { excerpt, wordCount } = summarizeText(snap.content);
			await db
				.prepare("UPDATE docs_documents SET content = ?, excerpt = ?, word_count = ?, updated_at = ? WHERE id = ? AND owner_id = ?")
				.bind(snap.content, excerpt, wordCount, now, id, userId)
				.run();
			return json({ ok: true, content: snap.content, updatedAt: now });
		}),
	},
	"docs/[id]/comments": {
		GET: guarded(async (_req, { id }, { db, userId }) => {
			const owned = await db.prepare("SELECT id FROM docs_documents WHERE id = ? AND owner_id = ?").bind(id, userId).first<{ id: string }>();
			if (!owned) return json({ error: "Document not found." }, 404);
			const { results } = await db
				.prepare("SELECT * FROM docs_comments WHERE doc_id = ? ORDER BY created_at DESC LIMIT 200")
				.bind(id)
				.all<CommentRow>();
			return json({
				comments: results.map((c) => ({
					id: c.id,
					authorId: c.author_id,
					authorName: c.author_name,
					quote: c.quote,
					body: c.body,
					resolved: Boolean(Number(c.resolved)),
					createdAt: Number(c.created_at),
				})),
			});
		}),
		POST: guarded(async (request, { id }, { db, userId, userName }) => {
			const owned = await db.prepare("SELECT id FROM docs_documents WHERE id = ? AND owner_id = ?").bind(id, userId).first<{ id: string }>();
			if (!owned) return json({ error: "Document not found." }, 404);
			const parsed = commentSchema.safeParse(await request.json().catch(() => null));
			if (!parsed.success) return json({ error: "Comment body is required." }, 400);
			const cid = crypto.randomUUID();
			const now = Date.now();
			await db
				.prepare("INSERT INTO docs_comments (id, doc_id, author_id, author_name, quote, body, resolved, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)")
				.bind(cid, id, userId, userName, parsed.data.quote.slice(0, 300), parsed.data.body, now)
				.run();
			return json({
				comment: { id: cid, authorId: userId, authorName: userName, quote: parsed.data.quote, body: parsed.data.body, resolved: false, createdAt: now },
			}, 201);
		}),
	},
	"docs/[id]/comments/[cid]": {
		PATCH: guarded(async (request, { id, cid }, { db, userId }) => {
			const owned = await db.prepare("SELECT id FROM docs_documents WHERE id = ? AND owner_id = ?").bind(id, userId).first<{ id: string }>();
			if (!owned) return json({ error: "Document not found." }, 404);
			const body = (await request.json().catch(() => ({}))) as { resolved?: boolean };
			await db.prepare("UPDATE docs_comments SET resolved = ? WHERE id = ? AND doc_id = ?").bind(body.resolved ? 1 : 0, cid, id).run();
			return json({ ok: true });
		}),
		DELETE: guarded(async (_req, { id, cid }, { db, userId }) => {
			const owned = await db.prepare("SELECT id FROM docs_documents WHERE id = ? AND owner_id = ?").bind(id, userId).first<{ id: string }>();
			if (!owned) return json({ error: "Document not found." }, 404);
			await db.prepare("DELETE FROM docs_comments WHERE id = ? AND doc_id = ?").bind(cid, id).run();
			return json({ ok: true });
		}),
	},
	"docs/[id]/share": {
		POST: guarded(async (request, { id }, { db, userId }) => {
			const existing = await db.prepare("SELECT share_token FROM docs_documents WHERE id = ? AND owner_id = ?").bind(id, userId).first<{ share_token: string | null }>();
			if (!existing) return json({ error: "Document not found." }, 404);
			const body = (await request.json().catch(() => ({}))) as { enabled?: boolean; regenerate?: boolean };
			let token: string | null = existing.share_token;
			if (body.enabled === false) token = null;
			else if (!token || body.regenerate) token = crypto.randomUUID().replace(/-/g, "").slice(0, 16);
			await db.prepare("UPDATE docs_documents SET share_token = ? WHERE id = ? AND owner_id = ?").bind(token, id, userId).run();
			return json({ shareToken: token });
		}),
	},
	"docs/public/[token]": {
		GET: publicRoute(async (_req, { token }, db) => {
			const row = await db
				.prepare("SELECT title, content, settings, trashed, updated_at FROM docs_documents WHERE share_token = ?")
				.bind(token)
				.first<Pick<DocRow, "title" | "content" | "settings" | "trashed" | "updated_at">>();
			if (!row || Number(row.trashed)) return json({ error: "Shared document not found." }, 404);
			return json({
				document: {
					title: row.title,
					content: row.content,
					settings: parseJsonObj<DocSettings>(row.settings, {}),
					updatedAt: Number(row.updated_at),
				},
			});
		}),
	},
};

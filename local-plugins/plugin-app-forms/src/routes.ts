import { z } from "zod";
import { appGate } from "@mailorb/plugin-sdk/host/lib/apps/gate";
import { getCurrentUser } from "@mailorb/plugin-sdk/host/lib/auth/cookies";
import { hasValidSessionMutationOrigin } from "@mailorb/plugin-sdk/host/lib/auth/origin";
import { getEnv } from "@mailorb/plugin-sdk/host/lib/cloudflare";

export type QuestionKind =
	| "short"
	| "long"
	| "choice"
	| "checkbox"
	| "dropdown"
	| "scale"
	| "rating"
	| "grid"
	| "date"
	| "time"
	| "info"
	| "image"
	| "section";

export type FormSettings = {
	themeColor?: string;
	bgColor?: string;
	fontStyle?: "sans" | "serif" | "mono";
	isQuiz?: boolean;
	collectIdentity?: boolean;
	progressBar?: boolean;
	shuffleQuestions?: boolean;
	allowResubmit?: boolean;
	confirmationMessage?: string;
};

export type FormQuestion = {
	id: string;
	kind: QuestionKind;
	label: string;
	description?: string;
	required: boolean;
	options?: string[];
	allowOther?: boolean;
	rows?: string[];
	columns?: string[];
	scaleMin?: number;
	scaleMax?: number;
	minLabel?: string;
	maxLabel?: string;
	imageUrl?: string;
	validation?: "none" | "email" | "url" | "number";
	branching?: Record<string, string>;
	points?: number;
	correctAnswer?: string | string[];
	feedback?: string;
};

type FormRow = {
	id: string;
	owner_id: string;
	share_token: string;
	title: string;
	description: string;
	questions: string;
	settings?: string;
	accepting: number;
	trashed: number;
	created_at: number;
	updated_at: number;
	response_count?: number;
};

type FormSummaryRow = Omit<FormRow, "questions">;

type ResponseRow = {
	id: string;
	form_id: string;
	respondent_name: string | null;
	respondent_email: string | null;
	answers: string;
	score?: number | null;
	max_score?: number | null;
	submitted_at: number;
};

const questionSchema = z.object({
	id: z.string().trim().min(1).max(64),
	kind: z.enum(["short", "long", "choice", "checkbox", "dropdown", "scale", "rating", "grid", "date", "time", "info", "image", "section"]),
	label: z.string().trim().min(1).max(300),
	description: z.string().max(1000).optional(),
	required: z.boolean().default(false),
	options: z.array(z.string().trim().min(1).max(200)).max(50).optional(),
	allowOther: z.boolean().optional(),
	rows: z.array(z.string().trim().min(1).max(200)).max(20).optional(),
	columns: z.array(z.string().trim().min(1).max(200)).max(20).optional(),
	scaleMin: z.number().min(0).max(1).optional(),
	scaleMax: z.number().min(2).max(10).optional(),
	minLabel: z.string().max(80).optional(),
	maxLabel: z.string().max(80).optional(),
	imageUrl: z.string().max(200_000).optional(),
	validation: z.enum(["none", "email", "url", "number"]).optional(),
	branching: z.record(z.string(), z.string()).optional(),
	points: z.number().min(0).max(1000).optional(),
	correctAnswer: z.union([z.string(), z.array(z.string())]).optional(),
	feedback: z.string().max(500).optional(),
});

const settingsSchema = z.object({
	themeColor: z.string().max(32).optional(),
	bgColor: z.string().max(32).optional(),
	fontStyle: z.enum(["sans", "serif", "mono"]).optional(),
	isQuiz: z.boolean().optional(),
	collectIdentity: z.boolean().optional(),
	progressBar: z.boolean().optional(),
	shuffleQuestions: z.boolean().optional(),
	allowResubmit: z.boolean().optional(),
	confirmationMessage: z.string().max(500).optional(),
});

const createSchema = z.object({
	title: z.string().trim().min(1).max(200).default("Untitled form"),
	description: z.string().max(1000).default(""),
	questions: z.array(questionSchema).max(100).optional(),
	settings: settingsSchema.optional(),
});

const patchSchema = z.object({
	title: z.string().trim().min(1).max(200).optional(),
	description: z.string().max(1000).optional(),
	questions: z.array(questionSchema).max(100).optional(),
	settings: settingsSchema.optional(),
	accepting: z.boolean().optional(),
	trashed: z.boolean().optional(),
});

const answerValueSchema = z.union([
	z.string().max(5000),
	z.array(z.string().max(200)).max(50),
	z.number(),
	z.record(z.string(), z.string().max(200)),
]);

const submitSchema = z.object({
	respondentName: z.string().trim().max(120).optional(),
	respondentEmail: z.string().trim().max(254).optional(),
	answers: z.record(z.string(), answerValueSchema),
});

function json(data: unknown, status = 200) {
	return Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
}

function parseQuestions(raw: string): FormQuestion[] {
	try {
		const parsed = JSON.parse(raw);
		return Array.isArray(parsed) ? parsed : [];
	} catch {
		return [];
	}
}

function parseSettings(raw?: string): FormSettings {
	if (!raw) return {};
	try {
		const parsed = JSON.parse(raw);
		return parsed && typeof parsed === "object" ? (parsed as FormSettings) : {};
	} catch {
		return {};
	}
}

function toSummary(row: FormSummaryRow) {
	return {
		id: row.id,
		shareToken: row.share_token,
		title: row.title,
		description: row.description,
		settings: parseSettings(row.settings),
		accepting: Boolean(Number(row.accepting)),
		trashed: Boolean(Number(row.trashed)),
		responseCount: Number(row.response_count ?? 0),
		createdAt: Number(row.created_at),
		updatedAt: Number(row.updated_at),
	};
}

function toForm(row: FormRow) {
	return {
		...toSummary(row),
		questions: parseQuestions(row.questions),
	};
}

function toResponseItem(r: ResponseRow) {
	return {
		id: r.id,
		respondentName: r.respondent_name,
		respondentEmail: r.respondent_email,
		answers: (() => {
			try {
				return JSON.parse(r.answers);
			} catch {
				return {};
			}
		})(),
		score: r.score !== undefined && r.score !== null ? Number(r.score) : null,
		maxScore: r.max_score !== undefined && r.max_score !== null ? Number(r.max_score) : null,
		submittedAt: Number(r.submitted_at),
	};
}

function boundedInt(raw: string | null, fallback: number, min: number, max: number): number {
	const parsed = Number(raw);
	return Number.isFinite(parsed) ? Math.max(min, Math.min(max, Math.floor(parsed))) : fallback;
}

function normalizeParams(raw: Record<string, string | string[]>): Record<string, string> {
	return Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, Array.isArray(v) ? (v[0] ?? "") : v]));
}

function guarded(run: (request: Request, params: Record<string, string>, ctx: { db: D1Database; userId: string }) => Promise<Response>) {
	return appGate("app-forms", async (request: Request, context: { params: Promise<Record<string, string | string[]>> }) => {
		try {
			const env = getEnv();
			const user = await getCurrentUser(env, request);
			if (!user) return json({ error: "Sign in to use Forms." }, 401);
			if (request.method !== "GET" && !hasValidSessionMutationOrigin(request)) return json({ error: "Invalid request origin." }, 403);
			return await run(request, normalizeParams(await context.params), { db: env.DB, userId: user.id });
		} catch (error) {
			console.error("Forms request failed", error);
			return json({ error: error instanceof Error ? error.message : "Forms request failed." }, 500);
		}
	});
}

function publicRoute(run: (request: Request, params: Record<string, string>, db: D1Database) => Promise<Response>) {
	return appGate("app-forms", async (request: Request, context: { params: Promise<Record<string, string | string[]>> }) => {
		try {
			const env = getEnv();
			return await run(request, normalizeParams(await context.params), env.DB);
		} catch (error) {
			console.error("Public forms request failed", error);
			return json({ error: error instanceof Error ? error.message : "Forms request failed." }, 500);
		}
	});
}

const DEFAULT_QUESTIONS: FormQuestion[] = [
	{ id: "q1", kind: "short", label: "Full name", required: true },
	{ id: "q2", kind: "choice", label: "Overall satisfaction", required: true, options: ["Excellent", "Good", "Okay", "Needs work"] },
	{ id: "q3", kind: "long", label: "Additional feedback", required: false },
];

export default {
	forms: {
		GET: guarded(async (request, _params, { db, userId }) => {
			const url = new URL(request.url);
			const limit = boundedInt(url.searchParams.get("limit"), 40, 1, 100);
			const offset = boundedInt(url.searchParams.get("offset"), 0, 0, 10_000);
			const { results } = await db
				.prepare(
					"SELECT id, owner_id, share_token, title, description, settings, accepting, trashed, response_count, created_at, updated_at FROM forms_definitions WHERE owner_id = ? ORDER BY updated_at DESC LIMIT ? OFFSET ?",
				)
				.bind(userId, limit + 1, offset)
				.all<FormSummaryRow>();
			const hasMore = results.length > limit;
			const slice = hasMore ? results.slice(0, limit) : results;
			return json({ forms: slice.map(toSummary), hasMore });
		}),
		POST: guarded(async (request, _params, { db, userId }) => {
			const parsed = createSchema.safeParse(await request.json().catch(() => ({})));
			if (!parsed.success) return json({ error: "Invalid form payload." }, 400);
			const id = crypto.randomUUID();
			const token = crypto.randomUUID().replace(/-/g, "").slice(0, 16);
			const now = Date.now();
			const questions = parsed.data.questions ?? DEFAULT_QUESTIONS;
			const settings = parsed.data.settings ?? {};
			await db
				.prepare(
					"INSERT INTO forms_definitions (id, owner_id, share_token, title, description, questions, settings, accepting, trashed, response_count, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, 0, 0, ?, ?)",
				)
				.bind(id, userId, token, parsed.data.title, parsed.data.description, JSON.stringify(questions), JSON.stringify(settings), now, now)
				.run();
			return json(
				{
					form: {
						id,
						shareToken: token,
						title: parsed.data.title,
						description: parsed.data.description,
						questions,
						settings,
						accepting: true,
						trashed: false,
						responseCount: 0,
						createdAt: now,
						updatedAt: now,
					},
				},
				201,
			);
		}),
	},
	"forms/[id]": {
		GET: guarded(async (request, { id }, { db, userId }) => {
			const row = await db.prepare("SELECT * FROM forms_definitions WHERE id = ? AND owner_id = ?").bind(id, userId).first<FormRow>();
			if (!row) return json({ error: "Form not found." }, 404);
			const url = new URL(request.url);
			if (url.searchParams.get("includeResponses") === "1") {
				const { results: responses } = await db
					.prepare("SELECT * FROM forms_responses WHERE form_id = ? ORDER BY submitted_at DESC LIMIT 500")
					.bind(id)
					.all<ResponseRow>();
				return json({
					form: toForm({ ...row, response_count: Number(row.response_count ?? responses.length) }),
					responses: responses.map(toResponseItem),
				});
			}
			return json({ form: toForm(row) });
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
			if (parsed.data.description !== undefined) {
				sets.push("description = ?");
				binds.push(parsed.data.description);
			}
			if (parsed.data.questions !== undefined) {
				sets.push("questions = ?");
				binds.push(JSON.stringify(parsed.data.questions));
			}
			if (parsed.data.settings !== undefined) {
				sets.push("settings = ?");
				binds.push(JSON.stringify(parsed.data.settings));
			}
			if (parsed.data.accepting !== undefined) {
				sets.push("accepting = ?");
				binds.push(parsed.data.accepting ? 1 : 0);
			}
			if (parsed.data.trashed !== undefined) {
				sets.push("trashed = ?");
				binds.push(parsed.data.trashed ? 1 : 0);
			}
			if (sets.length === 0) return json({ error: "No fields provided to update." }, 400);
			sets.push("updated_at = ?");
			binds.push(now, id, userId);

			const result = await db
				.prepare(`UPDATE forms_definitions SET ${sets.join(", ")} WHERE id = ? AND owner_id = ?`)
				.bind(...binds)
				.run();
			if ((result.meta as { changes?: number } | undefined)?.changes === 0) {
				return json({ error: "Form not found." }, 404);
			}
			return json({ ok: true, form: { id, updatedAt: now } });
		}),
		DELETE: guarded(async (_req, { id }, { db, userId }) => {
			const existing = await db.prepare("SELECT id FROM forms_definitions WHERE id = ? AND owner_id = ?").bind(id, userId).first<{ id: string }>();
			if (!existing) return json({ error: "Form not found." }, 404);
			await db.prepare("DELETE FROM forms_responses WHERE form_id = ?").bind(id).run();
			await db.prepare("DELETE FROM forms_definitions WHERE id = ? AND owner_id = ?").bind(id, userId).run();
			return json({ ok: true });
		}),
	},
	"forms/[id]/responses": {
		GET: guarded(async (request, { id }, { db, userId }) => {
			const ownerRow = await db
				.prepare("SELECT id, response_count FROM forms_definitions WHERE id = ? AND owner_id = ?")
				.bind(id, userId)
				.first<{ id: string; response_count: number }>();
			if (!ownerRow) return json({ error: "Form not found." }, 404);
			const url = new URL(request.url);
			const limit = boundedInt(url.searchParams.get("limit"), 50, 1, 200);
			const offset = boundedInt(url.searchParams.get("offset"), 0, 0, 50_000);
			const { results } = await db
				.prepare("SELECT * FROM forms_responses WHERE form_id = ? ORDER BY submitted_at DESC LIMIT ? OFFSET ?")
				.bind(id, limit + 1, offset)
				.all<ResponseRow>();
			const hasMore = results.length > limit;
			const slice = hasMore ? results.slice(0, limit) : results;
			return json({
				responses: slice.map(toResponseItem),
				hasMore,
				total: Number(ownerRow.response_count ?? slice.length),
			});
		}),
	},
	"forms/[id]/responses/[rid]": {
		DELETE: guarded(async (_req, { id, rid }, { db, userId }) => {
			const owned = await db.prepare("SELECT id FROM forms_definitions WHERE id = ? AND owner_id = ?").bind(id, userId).first<{ id: string }>();
			if (!owned) return json({ error: "Form not found." }, 404);
			const result = await db.prepare("DELETE FROM forms_responses WHERE id = ? AND form_id = ?").bind(rid, id).run();
			if ((result.meta as { changes?: number } | undefined)?.changes !== 0) {
				await db.prepare("UPDATE forms_definitions SET response_count = CASE WHEN response_count > 0 THEN response_count - 1 ELSE 0 END WHERE id = ?").bind(id).run();
			}
			return json({ ok: true });
		}),
	},
	"forms/public/[token]": {
		GET: publicRoute(async (_req, { token }, db) => {
			const row = await db
				.prepare("SELECT id, title, description, questions, settings, accepting, trashed FROM forms_definitions WHERE share_token = ?")
				.bind(token)
				.first<FormRow>();
			if (!row || Number(row.trashed)) return json({ error: "Form not found." }, 404);
			const safeQuestions = parseQuestions(row.questions).map(({ correctAnswer: _ca, feedback: _fb, ...q }) => q);
			return json({
				form: {
					title: row.title,
					description: row.description,
					questions: safeQuestions,
					settings: parseSettings(row.settings),
					accepting: Boolean(Number(row.accepting)),
				},
			});
		}),
		POST: publicRoute(async (request, { token }, db) => {
			const row = await db
				.prepare("SELECT id, questions, settings, accepting, trashed FROM forms_definitions WHERE share_token = ?")
				.bind(token)
				.first<{ id: string; questions: string; settings?: string; accepting: number; trashed: number }>();
			if (!row || Number(row.trashed)) return json({ error: "Form not found." }, 404);
			if (!Number(row.accepting)) return json({ error: "This form is no longer accepting responses." }, 403);
			const parsed = submitSchema.safeParse(await request.json().catch(() => null));
			if (!parsed.success) return json({ error: "Invalid submission." }, 400);

			const questions = parseQuestions(row.questions);
			const settings = parseSettings(row.settings);
			for (const q of questions) {
				if (q.kind === "section" || q.kind === "info" || q.kind === "image") continue;
				const val = parsed.data.answers[q.id];
				const empty =
					val === undefined ||
					(typeof val === "string" && !val.trim()) ||
					(Array.isArray(val) && val.length === 0) ||
					(typeof val === "object" && !Array.isArray(val) && Object.keys(val).length === 0);
				if (q.required && empty) {
					return json({ error: `Please answer required question: ${q.label}` }, 400);
				}
				if (!empty && typeof val === "string" && q.validation && q.validation !== "none") {
					if (q.validation === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val)) {
						return json({ error: `Please enter a valid email for: ${q.label}` }, 400);
					}
					if (q.validation === "url" && !/^https?:\/\/\S+$/i.test(val)) {
						return json({ error: `Please enter a valid URL for: ${q.label}` }, 400);
					}
					if (q.validation === "number" && !Number.isFinite(Number(val))) {
						return json({ error: `Please enter a valid number for: ${q.label}` }, 400);
					}
				}
			}

			let score: number | null = null;
			let maxScore: number | null = null;
			const review: { questionId: string; label: string; correct: boolean; points: number; earned: number; correctAnswer?: string | string[]; feedback?: string }[] = [];

			if (settings.isQuiz) {
				score = 0;
				maxScore = 0;
				for (const q of questions) {
					const pts = q.points ?? 0;
					if (pts <= 0 || q.correctAnswer === undefined) continue;
					maxScore += pts;
					const val = parsed.data.answers[q.id];
					let isRight = false;
					if (Array.isArray(q.correctAnswer)) {
						const expected = [...q.correctAnswer].sort().join("||");
						const actual = Array.isArray(val) ? [...val].sort().join("||") : String(val ?? "");
						isRight = expected === actual;
					} else {
						isRight = String(val ?? "").trim().toLowerCase() === String(q.correctAnswer).trim().toLowerCase();
					}
					const earned = isRight ? pts : 0;
					score += earned;
					review.push({ questionId: q.id, label: q.label, correct: isRight, points: pts, earned, correctAnswer: q.correctAnswer, feedback: q.feedback });
				}
			}

			const id = crypto.randomUUID();
			const now = Date.now();
			await db
				.prepare("INSERT INTO forms_responses (id, form_id, respondent_name, respondent_email, answers, score, max_score, submitted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
				.bind(
					id,
					row.id,
					parsed.data.respondentName || null,
					parsed.data.respondentEmail || null,
					JSON.stringify(parsed.data.answers),
					score,
					maxScore,
					now,
				)
				.run();
			await db.prepare("UPDATE forms_definitions SET response_count = response_count + 1 WHERE id = ?").bind(row.id).run();
			return json({ ok: true, id, ...(settings.isQuiz ? { score, maxScore, review } : {}) }, 201);
		}),
	},
};

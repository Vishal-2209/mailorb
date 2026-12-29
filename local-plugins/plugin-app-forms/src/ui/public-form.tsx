"use client";

import { useMemo, useEffect, useState, type FormEvent } from "react";
import { Alert, Button, Checkbox, Field, Input, Select, Spinner, Textarea, cn } from "@mailorb/plugin-sdk/ui";
import { ArrowLeft, ArrowRight, Check, Star } from "@mailorb/plugin-sdk/host/components/icons";
import { OrbWordmark } from "@mailorb/plugin-sdk/host/components/orb-wordmark";
import { formFontFamily, splitQuestionsIntoPages, type FormQuestion, type FormSettings } from "./form-types";

type PublicForm = {
	title: string;
	description: string;
	questions: FormQuestion[];
	settings?: FormSettings;
	accepting: boolean;
};

type AnswerValue = string | string[] | number | Record<string, string>;

type QuizReviewItem = {
	questionId: string;
	label: string;
	correct: boolean;
	points: number;
	earned: number;
	correctAnswer?: string | string[];
	feedback?: string;
};

export function PublicFormView({ params }: { params: Record<string, string> }) {
	const token = params.token;
	const [form, setForm] = useState<PublicForm | null>(null);
	const [name, setName] = useState("");
	const [email, setEmail] = useState("");
	const [answers, setAnswers] = useState<Record<string, AnswerValue>>({});
	const [otherText, setOtherText] = useState<Record<string, string>>({});
	const [pageStack, setPageStack] = useState<number[]>([0]);
	const [submitted, setSubmitted] = useState<{ score: number | null; maxScore: number | null; review: QuizReviewItem[] } | null>(null);
	const [submitting, setSubmitting] = useState(false);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		let cancelled = false;
		(async () => {
			try {
				const res = await fetch(`/api/forms/public/${encodeURIComponent(token)}`, { cache: "no-store" });
				const body = (await res.json()) as { form?: PublicForm; error?: string };
				if (!res.ok || !body.form) throw new Error(body.error ?? "Form not found");
				if (!cancelled) {
					setForm(body.form);
					document.title = `${body.form.title} · Formorb`;
				}
			} catch (err) {
				if (!cancelled) setError(err instanceof Error ? err.message : "Form not available");
			}
		})();
		return () => {
			cancelled = true;
		};
	}, [token]);

	const pages = useMemo(() => (form ? splitQuestionsIntoPages(form.questions) : []), [form]);
	const currentPageIdx = pageStack[pageStack.length - 1] ?? 0;
	const currentPage = pages[currentPageIdx];
	const isLastPage = currentPageIdx >= pages.length - 1;

	function validatePageQuestions(qs: FormQuestion[]): string | null {
		for (const q of qs) {
			if (q.kind === "info" || q.kind === "image" || q.kind === "section") continue;
			const rawVal = answers[q.id];
			const resolvedVal = rawVal === "__OTHER__" ? otherText[q.id]?.trim() || "" : rawVal;
			const empty =
				resolvedVal === undefined ||
				(typeof resolvedVal === "string" && !resolvedVal.trim()) ||
				(Array.isArray(resolvedVal) && resolvedVal.length === 0) ||
				(typeof resolvedVal === "object" && !Array.isArray(resolvedVal) && Object.keys(resolvedVal).length === 0);
			if (q.required && empty) return `Please complete required question: ${q.label}`;
			if (!empty && typeof resolvedVal === "string" && q.validation && q.validation !== "none") {
				if (q.validation === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(resolvedVal)) return `Please enter a valid email for: ${q.label}`;
				if (q.validation === "url" && !/^https?:\/\/\S+$/i.test(resolvedVal)) return `Please enter a valid URL for: ${q.label}`;
				if (q.validation === "number" && !Number.isFinite(Number(resolvedVal))) return `Please enter a valid number for: ${q.label}`;
			}
		}
		return null;
	}

	function resolveNextPageIndex(): number | "submit" {
		if (!currentPage) return "submit";
		for (const q of currentPage.questions) {
			if ((q.kind === "choice" || q.kind === "dropdown") && q.branching) {
				const chosen = String(answers[q.id] ?? "");
				const target = q.branching[chosen];
				if (target === "submit") return "submit";
				if (target && target.startsWith("section:")) {
					const secId = target.slice("section:".length);
					const found = pages.findIndex((p) => p.sectionId === secId);
					if (found !== -1) return found;
				}
			}
		}
		return isLastPage ? "submit" : currentPageIdx + 1;
	}

	async function submitForm() {
		if (!form) return;
		const normalizedAnswers: Record<string, AnswerValue> = {};
		for (const q of form.questions) {
			const val = answers[q.id];
			if (val === undefined) continue;
			if (val === "__OTHER__") {
				normalizedAnswers[q.id] = `Other: ${otherText[q.id]?.trim() || ""}`;
			} else if (Array.isArray(val)) {
				normalizedAnswers[q.id] = val.map((item) => (item === "__OTHER__" ? `Other: ${otherText[q.id]?.trim() || ""}` : item));
			} else {
				normalizedAnswers[q.id] = val;
			}
		}

		setSubmitting(true);
		setError(null);
		try {
			const res = await fetch(`/api/forms/public/${encodeURIComponent(token)}`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					respondentName: name.trim() || undefined,
					respondentEmail: email.trim() || undefined,
					answers: normalizedAnswers,
				}),
			});
			const body = (await res.json()) as { ok?: boolean; score?: number | null; maxScore?: number | null; review?: QuizReviewItem[]; error?: string };
			if (!res.ok) throw new Error(body.error ?? "Could not submit response");
			setSubmitted({
				score: body.score ?? null,
				maxScore: body.maxScore ?? null,
				review: body.review ?? [],
			});
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not submit response");
		} finally {
			setSubmitting(false);
		}
	}

	function handleNextOrSubmit(event: FormEvent) {
		event.preventDefault();
		if (!form || !currentPage) return;
		const errMsg = validatePageQuestions(currentPage.questions);
		if (errMsg) {
			setError(errMsg);
			return;
		}
		setError(null);
		const nextTarget = resolveNextPageIndex();
		if (nextTarget === "submit") {
			void submitForm();
		} else {
			setPageStack((st) => [...st, nextTarget]);
			window.scrollTo({ top: 0, behavior: "smooth" });
		}
	}

	const settings = form?.settings ?? {};
	const accent = settings.themeColor || "#673AB7";
	const pageBg = settings.bgColor || "#F0EBF8";
	const fontFamily = formFontFamily(settings.fontStyle);

	if (!form && !error) {
		return (
			<div className="flex min-h-dvh items-center justify-center bg-[#F0EBF8] dark:bg-canvas">
				<Spinner size="lg" />
			</div>
		);
	}

	if (!form) {
		return (
			<div className="min-h-dvh bg-[#F0EBF8] px-4 py-12 dark:bg-canvas">
				<div className="mx-auto max-w-[640px]"><Alert tone="danger">{error ?? "Form not found"}</Alert></div>
			</div>
		);
	}

	if (submitted) {
		return (
			<div className="min-h-dvh px-4 py-10 dark:bg-canvas" style={{ backgroundColor: pageBg, fontFamily }}>
				<div className="mx-auto max-w-[640px] space-y-4">
					<div className="space-y-4 rounded-xl border border-line bg-surface p-8 shadow-xs" style={{ borderTopWidth: 10, borderTopColor: accent }}>
						<div className="flex items-center gap-3">
							<span className="inline-flex size-10 items-center justify-center rounded-full bg-success-tint text-success">
								<Check className="size-5" />
							</span>
							<div>
								<h1 className="text-2xl font-normal text-fg">{form.title}</h1>
								{submitted.maxScore ? (
									<p className="text-sm font-semibold" style={{ color: accent }}>
										Score: {submitted.score ?? 0} / {submitted.maxScore} points
									</p>
								) : null}
							</div>
						</div>
						<p className="text-sm text-fg-body">{settings.confirmationMessage || "Your response has been recorded."}</p>
						{settings.allowResubmit !== false ? (
							<button
								type="button"
								onClick={() => {
									setAnswers({});
									setOtherText({});
									setPageStack([0]);
									setSubmitted(null);
								}}
								className="text-sm font-medium underline underline-offset-4"
								style={{ color: accent }}
							>
								Submit another response
							</button>
						) : null}
					</div>

					{submitted.review.length > 0 ? (
						<div className="space-y-3">
							{submitted.review.map((item) => (
								<div
									key={item.questionId}
									className={cn(
										"rounded-xl border bg-surface p-5 shadow-xs",
										item.correct ? "border-success/50" : "border-danger/50",
									)}
								>
									<div className="flex items-center justify-between gap-2">
										<p className="text-sm font-medium text-fg">{item.label}</p>
										<span className={cn("text-xs font-semibold", item.correct ? "text-success" : "text-danger")}>
											{item.earned}/{item.points} pts
										</span>
									</div>
									{!item.correct && item.correctAnswer !== undefined ? (
										<p className="mt-1.5 text-xs text-fg-body">
											Correct answer: <span className="font-medium">{Array.isArray(item.correctAnswer) ? item.correctAnswer.join(", ") : item.correctAnswer}</span>
										</p>
									) : null}
									{item.feedback ? <p className="mt-1 text-xs text-fg-muted">{item.feedback}</p> : null}
								</div>
							))}
						</div>
					) : null}
				</div>
			</div>
		);
	}

	const nextAction = resolveNextPageIndex();

	return (
		<div className="min-h-dvh px-4 py-8 sm:py-10 dark:bg-canvas" style={{ backgroundColor: pageBg, fontFamily }}>
			<form onSubmit={handleNextOrSubmit} className="mx-auto max-w-[640px] space-y-3">
				{/* Form Header Card */}
				<div className="rounded-xl border border-line bg-surface p-6 shadow-xs" style={{ borderTopWidth: 10, borderTopColor: accent }}>
					<h1 className="text-3xl font-normal text-fg">{form.title}</h1>
					{form.description ? <p className="mt-2 whitespace-pre-wrap text-sm text-fg-body">{form.description}</p> : null}
					{settings.isQuiz ? (
						<p className="mt-2 inline-block rounded-full px-2.5 py-0.5 text-[11px] font-medium text-white" style={{ backgroundColor: accent }}>
							Quiz mode enabled
						</p>
					) : null}
					{!form.accepting ? (
						<Alert tone="warning" className="mt-4">
							This form is no longer accepting responses.
						</Alert>
					) : (
						<p className="mt-3 border-t border-line-subtle pt-3 text-xs text-danger">* Indicates required question</p>
					)}
				</div>

				{settings.progressBar && pages.length > 1 ? (
					<div className="rounded-xl border border-line bg-surface px-5 py-3">
						<div className="mb-1.5 flex items-center justify-between text-xs text-fg-muted">
							<span>Page {currentPageIdx + 1} of {pages.length}</span>
							<span>{Math.round(((currentPageIdx + 1) / pages.length) * 100)}%</span>
						</div>
						<div className="h-2 overflow-hidden rounded-full bg-surface-hover">
							<div
								className="h-full rounded-full transition-all"
								style={{ width: `${((currentPageIdx + 1) / pages.length) * 100}%`, backgroundColor: accent }}
							/>
						</div>
					</div>
				) : null}

				{error ? <Alert tone="danger">{error}</Alert> : null}

				{form.accepting && currentPageIdx === 0 && settings.collectIdentity !== false ? (
					<div className="rounded-xl border border-line bg-surface p-5 shadow-xs space-y-3">
						<p className="text-sm font-medium text-fg">Respondent details (optional)</p>
						<div className="grid gap-3 sm:grid-cols-2">
							<Field label="Your name" htmlFor="resp-name">
								<Input id="resp-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" />
							</Field>
							<Field label="Your email" htmlFor="resp-email">
								<Input id="resp-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
							</Field>
						</div>
					</div>
				) : null}

				{form.accepting && currentPage?.title ? (
					<div className="overflow-hidden rounded-xl border border-line bg-surface shadow-xs">
						<div className="px-6 py-2.5 text-sm font-medium text-white" style={{ backgroundColor: accent }}>
							{currentPage.title}
						</div>
						{currentPage.description ? <p className="px-6 py-3 text-sm text-fg-body">{currentPage.description}</p> : null}
					</div>
				) : null}

				{form.accepting &&
					currentPage?.questions.map((q) => {
						if (q.kind === "info") {
							return (
								<div key={q.id} className="rounded-xl border border-line bg-surface p-6 shadow-xs">
									<h2 className="text-lg font-medium text-fg">{q.label}</h2>
									{q.description ? <p className="mt-1.5 whitespace-pre-wrap text-sm text-fg-body">{q.description}</p> : null}
								</div>
							);
						}
						if (q.kind === "image") {
							return (
								<div key={q.id} className="rounded-xl border border-line bg-surface p-6 shadow-xs space-y-3">
									<h2 className="text-base font-medium text-fg">{q.label}</h2>
									{q.imageUrl ? <img src={q.imageUrl} alt={q.label} className="max-h-96 w-full rounded-lg object-contain" /> : null}
									{q.description ? <p className="text-xs text-fg-muted">{q.description}</p> : null}
								</div>
							);
						}

						const val = answers[q.id];
						const scaleMin = q.scaleMin ?? 1;
						const scaleMax = q.scaleMax ?? 5;
						const scaleNums = Array.from({ length: scaleMax - scaleMin + 1 }, (_, i) => scaleMin + i);
						const gridVal = typeof val === "object" && !Array.isArray(val) && val !== null ? val : {};

						return (
							<div key={q.id} className="rounded-xl border border-line bg-surface p-6 shadow-xs space-y-3">
								<div className="flex items-start justify-between gap-2">
									<div>
										<p className="text-base font-normal text-fg">
											{q.label}
											{q.required ? <span className="ml-1 text-danger">*</span> : null}
										</p>
										{q.description ? <p className="mt-1 text-xs text-fg-muted">{q.description}</p> : null}
									</div>
									{settings.isQuiz && q.points ? (
										<span className="shrink-0 text-xs text-fg-muted">{q.points} pts</span>
									) : null}
								</div>

								{q.kind === "short" ? (
									<Input
										required={q.required}
										type={q.validation === "email" ? "email" : q.validation === "url" ? "url" : q.validation === "number" ? "number" : "text"}
										value={typeof val === "string" ? val : ""}
										onChange={(e) => setAnswers((p) => ({ ...p, [q.id]: e.target.value }))}
										placeholder="Your answer"
									/>
								) : q.kind === "long" ? (
									<Textarea
										rows={3}
										required={q.required}
										value={typeof val === "string" ? val : ""}
										onChange={(e) => setAnswers((p) => ({ ...p, [q.id]: e.target.value }))}
										placeholder="Your answer"
									/>
								) : q.kind === "choice" ? (
									<div className="space-y-2.5">
										{(q.options ?? []).map((opt) => (
											<label key={opt} className="flex cursor-pointer items-center gap-3 text-sm text-fg-body">
												<input
													type="radio"
													name={q.id}
													checked={val === opt}
													onChange={() => setAnswers((p) => ({ ...p, [q.id]: opt }))}
													className="size-4"
													style={{ accentColor: accent }}
												/>
												<span>{opt}</span>
											</label>
										))}
										{q.allowOther ? (
											<div className="flex items-center gap-3 text-sm text-fg-body">
												<input
													type="radio"
													name={q.id}
													checked={val === "__OTHER__"}
													onChange={() => setAnswers((p) => ({ ...p, [q.id]: "__OTHER__" }))}
													className="size-4"
													style={{ accentColor: accent }}
												/>
												<span>Other:</span>
												<Input
													value={otherText[q.id] ?? ""}
													onFocus={() => setAnswers((p) => ({ ...p, [q.id]: "__OTHER__" }))}
													onChange={(e) => setOtherText((p) => ({ ...p, [q.id]: e.target.value }))}
													placeholder="Specify…"
													className="h-8 flex-1"
												/>
											</div>
										) : null}
									</div>
								) : q.kind === "checkbox" ? (
									<div className="space-y-2.5">
										{(q.options ?? []).map((opt) => {
											const arr = Array.isArray(val) ? val : [];
											const checked = arr.includes(opt);
											return (
												<label key={opt} className="flex cursor-pointer items-center gap-3 text-sm text-fg-body">
													<Checkbox
														checked={checked}
														onChange={(e) => {
															const next = e.target.checked ? [...arr, opt] : arr.filter((x) => x !== opt);
															setAnswers((p) => ({ ...p, [q.id]: next }));
														}}
													/>
													<span>{opt}</span>
												</label>
											);
										})}
										{q.allowOther ? (
											<div className="flex items-center gap-3 text-sm text-fg-body">
												<Checkbox
													checked={Array.isArray(val) && val.includes("__OTHER__")}
													onChange={(e) => {
														const arr = Array.isArray(val) ? val : [];
														const next = e.target.checked ? [...arr, "__OTHER__"] : arr.filter((x) => x !== "__OTHER__");
														setAnswers((p) => ({ ...p, [q.id]: next }));
													}}
												/>
												<span>Other:</span>
												<Input
													value={otherText[q.id] ?? ""}
													onChange={(e) => setOtherText((p) => ({ ...p, [q.id]: e.target.value }))}
													placeholder="Specify…"
													className="h-8 flex-1"
												/>
											</div>
										) : null}
									</div>
								) : q.kind === "dropdown" ? (
									<Select
										value={typeof val === "string" ? val : ""}
										onChange={(e) => setAnswers((p) => ({ ...p, [q.id]: e.target.value }))}
										required={q.required}
									>
										<option value="">Choose…</option>
										{(q.options ?? []).map((opt) => (
											<option key={opt} value={opt}>{opt}</option>
										))}
									</Select>
								) : q.kind === "scale" ? (
									<div className="pt-2">
										<div className="flex flex-wrap items-center justify-between gap-2">
											{q.minLabel ? <span className="text-xs text-fg-muted">{q.minLabel}</span> : null}
											<div className="flex flex-wrap items-center gap-2">
												{scaleNums.map((n) => (
													<button
														key={n}
														type="button"
														onClick={() => setAnswers((p) => ({ ...p, [q.id]: n }))}
														className={cn(
															"flex size-9 items-center justify-center rounded-full border text-sm font-medium transition-colors",
															Number(val) === n ? "border-transparent text-white" : "border-line bg-surface-subtle text-fg-body hover:bg-surface-hover",
														)}
														style={Number(val) === n ? { backgroundColor: accent } : undefined}
													>
														{n}
													</button>
												))}
											</div>
											{q.maxLabel ? <span className="text-xs text-fg-muted">{q.maxLabel}</span> : null}
										</div>
									</div>
								) : q.kind === "rating" ? (
									<div className="flex items-center gap-2 pt-1">
										{[1, 2, 3, 4, 5].map((n) => (
											<button
												key={n}
												type="button"
												onClick={() => setAnswers((p) => ({ ...p, [q.id]: n }))}
												className="p-1 transition-transform hover:scale-110"
												aria-label={`Rate ${n} stars`}
											>
												<Star className={cn("size-7", Number(val ?? 0) >= n ? "fill-amber-400 text-amber-500" : "text-line")} />
											</button>
										))}
									</div>
								) : q.kind === "grid" ? (
									<div className="overflow-x-auto">
										<table className="w-full text-xs">
											<thead>
												<tr>
													<th className="py-2 text-left" />
													{(q.columns ?? ["Column 1"]).map((col) => (
														<th key={col} className="px-2 py-2 text-center font-medium text-fg-muted">{col}</th>
													))}
												</tr>
											</thead>
											<tbody>
												{(q.rows ?? ["Row 1"]).map((rowLabel) => (
													<tr key={rowLabel} className="border-t border-line-subtle bg-surface-subtle/50">
														<td className="px-2 py-2.5 font-medium text-fg">{rowLabel}</td>
														{(q.columns ?? ["Column 1"]).map((col) => (
															<td key={col} className="px-2 py-2.5 text-center">
																<input
																	type="radio"
																	name={`${q.id}-${rowLabel}`}
																	checked={gridVal[rowLabel] === col}
																	onChange={() => setAnswers((p) => ({ ...p, [q.id]: { ...gridVal, [rowLabel]: col } }))}
																	style={{ accentColor: accent }}
																	className="size-4"
																/>
															</td>
														))}
													</tr>
												))}
											</tbody>
										</table>
									</div>
								) : q.kind === "date" ? (
									<Input
										type="date"
										required={q.required}
										value={typeof val === "string" ? val : ""}
										onChange={(e) => setAnswers((p) => ({ ...p, [q.id]: e.target.value }))}
									/>
								) : q.kind === "time" ? (
									<Input
										type="time"
										required={q.required}
										value={typeof val === "string" ? val : ""}
										onChange={(e) => setAnswers((p) => ({ ...p, [q.id]: e.target.value }))}
									/>
								) : null}
							</div>
						);
					})}

				{form.accepting ? (
					<div className="flex items-center justify-between pt-2">
						<div className="flex items-center gap-2">
							{pageStack.length > 1 ? (
								<Button
									type="button"
									variant="secondary"
									onClick={() => {
										setPageStack((st) => st.slice(0, -1));
										setError(null);
									}}
								>
									<ArrowLeft className="size-3.5" />
									Back
								</Button>
							) : null}
							<Button type="submit" disabled={submitting} style={{ backgroundColor: accent }} className="text-white hover:opacity-90">
								{submitting ? "Submitting…" : nextAction === "submit" ? "Submit" : "Next"}
								{nextAction !== "submit" ? <ArrowRight className="size-3.5" /> : null}
							</Button>
						</div>
						<button
							type="button"
							onClick={() => {
								setAnswers({});
								setOtherText({});
							}}
							className="text-xs font-medium hover:underline"
							style={{ color: accent }}
						>
							Clear form
						</button>
					</div>
				) : null}

				<div className="flex items-center justify-center gap-2 pt-6 text-xs text-fg-muted">
					<OrbWordmark app="formorb" iconOnly className="size-5" />
					<span>Powered by Mailorb Formorb</span>
				</div>
			</form>
		</div>
	);
}

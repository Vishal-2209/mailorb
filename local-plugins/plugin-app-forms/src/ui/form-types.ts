"use client";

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

export type FormPageSection = {
	sectionId: string;
	title: string;
	description?: string;
	questions: FormQuestion[];
};

export const KIND_LABELS: Record<QuestionKind, string> = {
	short: "Short answer",
	long: "Paragraph",
	choice: "Multiple choice",
	checkbox: "Checkboxes",
	dropdown: "Dropdown",
	scale: "Linear scale",
	rating: "Star rating (1–5)",
	grid: "Multiple choice grid",
	date: "Date",
	time: "Time",
	info: "Title and description",
	image: "Image block",
	section: "Section break",
};

export const OPTION_KINDS = new Set<QuestionKind>(["choice", "checkbox", "dropdown"]);

export const THEME_PALETTES = [
	{ name: "Purple", accent: "#673AB7", bg: "#F0EBF8" },
	{ name: "Indigo", accent: "#3F51B5", bg: "#ECEFF1" },
	{ name: "Blue", accent: "#1A73E8", bg: "#E8F0FE" },
	{ name: "Teal", accent: "#009688", bg: "#E0F2F1" },
	{ name: "Green", accent: "#2E7D32", bg: "#E8F5E9" },
	{ name: "Orange", accent: "#EF6C00", bg: "#FFF3E0" },
	{ name: "Red", accent: "#D93025", bg: "#FCE8E6" },
	{ name: "Slate", accent: "#455A64", bg: "#ECEFF1" },
];

export function formFontFamily(style?: "sans" | "serif" | "mono"): string {
	if (style === "serif") return "Georgia, 'Times New Roman', serif";
	if (style === "mono") return "'Courier New', monospace";
	return "Inter, Roboto, Arial, sans-serif";
}

export function splitQuestionsIntoPages(questions: FormQuestion[]): FormPageSection[] {
	const pages: FormPageSection[] = [{ sectionId: "start", title: "", questions: [] }];
	for (const q of questions) {
		if (q.kind === "section") {
			pages.push({
				sectionId: q.id,
				title: q.label,
				description: q.description,
				questions: [],
			});
		} else {
			pages[pages.length - 1].questions.push(q);
		}
	}
	return pages.filter((p, idx) => idx === 0 || p.questions.length > 0 || Boolean(p.title));
}

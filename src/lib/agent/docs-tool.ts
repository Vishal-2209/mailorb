import { z } from "zod";
import bundle from "./docs-bundle.json";
import { DOCS_RESULT_CHARS, docsSections, searchDocsSections } from "./docs-tool-utils";

type DocsPage = { page: string; title: string; content: string };
const pages = bundle.pages as DocsPage[];
const sections = docsSections(pages);

/** Chat only: it helps the person using the app, so the MCP surface does not offer it. */
export function docsTools() {
	return {
		search_docs: {
			description: "Search built-in Mailorb help topics. Call it for questions about features, settings, or setup. Returns the best matching sections, or one whole page when page is set.",
			inputSchema: z.object({
				query: z.string().min(1).max(200).describe("English keywords, whatever language the user writes in, such as \"add passkey\" or \"share inbox\"."),
				page: z.string().max(80).optional().describe("A page name returned by an earlier search, to read that whole page."),
			}),
			execute: async ({ query, page }: { query: string; page?: string }) => {
				const whole = page ? pages.find((item) => item.page === page) : undefined;
				if (whole) return { ...whole, content: whole.content.slice(0, DOCS_RESULT_CHARS), truncated: whole.content.length > DOCS_RESULT_CHARS };
				const found = searchDocsSections(sections, query);
				if (found.length) return { sections: found };
				return { sections: [], pages: pages.map(({ page, title }) => ({ page, title })), note: "Nothing matched. Search with other words or read one of these pages." };
			},
		},
	};
}

import type { ActivityFilter, ActivityPlugin, ActivityType } from "./types";

export const ALWAYS_SHOWN_ACTIONS = ["auth.login", "auth.logout"];

const TYPE_NAME = /^[a-z0-9_-]+(\.[a-z0-9_-]+)+$/;
const EMAIL_APP = "app-email";

export const CORE_ACTIVITY_TYPES: readonly ActivityType[] = [];

const covers = (pattern: string, action: string) => (pattern.endsWith("*") ? action.startsWith(pattern.slice(0, -1)) : pattern === action);

export function typeOfAction(types: readonly ActivityType[], action: string): ActivityType | undefined {
	return types.find((entry) => entry.actions.some((pattern) => covers(pattern, action)));
}

export function resolveActivityTypes(plugins: readonly ActivityPlugin[], emailAppId = EMAIL_APP): ActivityType[] {
	const types: ActivityType[] = [];
	const names = new Set<string>();
	for (const plugin of plugins) {
		for (const entry of plugin.activities ?? []) {
			const { type, label, description } = entry ?? {};
			if (typeof type !== "string" || type.length > 100 || !TYPE_NAME.test(type) || typeof label !== "string" || !label) continue;
			if (names.has(type) || ALWAYS_SHOWN_ACTIONS.includes(type) || typeOfAction(types, type)) continue;
			names.add(type);
			types.push({
				type,
				label,
				description,
				group: plugin.id === emailAppId ? "email" : plugin.name,
				app: plugin.id,
				actions: [type],
			});
		}
	}
	return types;
}

export function activityFilter(types: readonly ActivityType[], on: ReadonlySet<string>): ActivityFilter {
	const filter: ActivityFilter = { actions: [...ALWAYS_SHOWN_ACTIONS], prefixes: [], matched: [] };
	for (const entry of types) {
		if (!on.has(entry.type)) continue;
		for (const action of entry.actions) {
			const match = entry.match?.[action];
			if (action.endsWith("*")) filter.prefixes.push(action.slice(0, -1));
			else if (match) filter.matched.push({ action, match, exclude: entry.exclude ?? [] });
			else filter.actions.push(action);
		}
	}
	return filter;
}

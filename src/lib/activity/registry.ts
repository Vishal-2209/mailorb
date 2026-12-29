import { activePlugins } from "@/lib/apps/registers";
import { resolveAlias } from "@/lib/plugins/alias";
import { buildPlugins } from "@/lib/plugins/host";
import type { PluginDefinition } from "@mailorb/plugin-sdk";
import type { ActivityType } from "./types";
import { resolveActivityTypes } from "./types-utils";

const resolve = (plugins: PluginDefinition[]) =>
	resolveActivityTypes(
		plugins.map((plugin) => ({ id: plugin.id, name: plugin.name, activities: plugin.registers?.activities })),
		resolveAlias("app-email"),
	);

export async function activeActivityTypes(env: CloudflareEnv): Promise<ActivityType[]> {
	return resolve(await activePlugins(env, (plugin) => !!plugin.registers?.activities));
}

export function builtActivityTypes(): ActivityType[] {
	return resolve(buildPlugins().filter((plugin) => !!plugin.registers?.activities));
}

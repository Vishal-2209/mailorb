import { authenticateApiRequest, hasScope } from "@/lib/api/key-auth";
import { getCurrentUser } from "@/lib/auth/cookies";
import { hasValidSessionMutationOrigin } from "@/lib/auth/origin";
import type { SessionUser } from "@/lib/auth/types";

export interface AgentAuthSuccess {
	user: SessionUser;
	scopedMailboxIds: string[] | null;
	isApiKey: boolean;
}

export type AgentAuthResult = AgentAuthSuccess | { error: Response };

export function evaluateAgentAuth(input: {
	cookieUser: SessionUser | null;
	hasValidOrigin: boolean;
	checkOriginOnCookieMutation?: boolean;
	apiAuth: { user: SessionUser; scopes: string[]; mailboxIds: string[] | null } | null;
	mailboxId?: string | null;
}): AgentAuthResult {
	if (input.cookieUser) {
		if (input.checkOriginOnCookieMutation && !input.hasValidOrigin) {
			return { error: Response.json({ error: "Invalid origin" }, { status: 403 }) };
		}
		return { user: input.cookieUser, scopedMailboxIds: null, isApiKey: false };
	}

	const apiAuth = input.apiAuth;
	if (!apiAuth) {
		return { error: Response.json({ error: "Unauthorized" }, { status: 401 }) };
	}
	if (!hasScope(apiAuth.scopes, "jmap") && !hasScope(apiAuth.scopes, "read")) {
		return { error: Response.json({ error: "Forbidden" }, { status: 403 }) };
	}
	if (input.mailboxId && apiAuth.mailboxIds && !apiAuth.mailboxIds.includes(input.mailboxId)) {
		return { error: Response.json({ error: "Mailbox not found" }, { status: 404 }) };
	}
	return { user: apiAuth.user, scopedMailboxIds: apiAuth.mailboxIds, isApiKey: true };
}

/**
 * Authorizes `/api/agent/*` endpoints for both cookie-authenticated web sessions
 * and Bearer device/API keys (`jmap` or `read` scope) used by the mobile client.
 */
export async function authorizeAgentRequest(
	env: CloudflareEnv,
	request: Request,
	protocol: string,
	options?: { checkOriginOnCookieMutation?: boolean; mailboxId?: string | null },
): Promise<AgentAuthResult> {
	const cookieUser = await getCurrentUser(env, request);
	if (cookieUser) {
		return evaluateAgentAuth({
			cookieUser,
			hasValidOrigin: hasValidSessionMutationOrigin(request),
			checkOriginOnCookieMutation: options?.checkOriginOnCookieMutation,
			apiAuth: null,
			mailboxId: options?.mailboxId,
		});
	}
	const apiAuth = await authenticateApiRequest(env, request, protocol);
	return evaluateAgentAuth({
		cookieUser: null,
		hasValidOrigin: true,
		checkOriginOnCookieMutation: options?.checkOriginOnCookieMutation,
		apiAuth,
		mailboxId: options?.mailboxId,
	});
}

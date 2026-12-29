import { getEnv } from "@/lib/cloudflare";
import { authorizeAgentRequest } from "@/lib/agent/request-auth";
import { listAgentConversations } from "@/lib/agent/chat";

export async function GET(request: Request) {
	const env = getEnv();
	const mailboxId = new URL(request.url).searchParams.get("mailboxId");
	const auth = await authorizeAgentRequest(env, request, "agent-conversations", { mailboxId });
	if ("error" in auth) return auth.error;
	if (!mailboxId) return Response.json({ error: "Mailbox required" }, { status: 400 });
	try {
		return Response.json({ conversations: await listAgentConversations({ env, user: auth.user, mailboxId, origin: "chat" }) });
	} catch {
		return Response.json({ error: "Mailbox not found" }, { status: 404 });
	}
}

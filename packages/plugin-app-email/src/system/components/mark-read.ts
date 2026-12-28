"use client";

import { authFetch } from "@mailorb/plugin-sdk/host/lib/auth/client";
import { markMessagesReadInCaches } from "@mailorb/plugin-sdk/host/hooks/utils";
import { dispatchMessagesChanged } from "@mailorb/plugin-sdk/host/lib/messages/change-events";

/** Mark a message read after it is opened, and mirror the change into client caches. */
export async function markMessageRead(messageId: string) {
	try {
		const response = await authFetch(`/api/messages/${messageId}/read`, { method: "POST" });
		if (!response.ok) return;
		markMessagesReadInCaches([messageId], true);
		dispatchMessagesChanged({ kind: "read", messageIds: [messageId], read: true });
	} catch {
		// silently fail
	}
}

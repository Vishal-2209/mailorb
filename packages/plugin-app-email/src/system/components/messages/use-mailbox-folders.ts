"use client";

import { useEffect, useState } from "react";
import { getMailboxFolders } from "@mailorb/plugin-sdk/host/lib/folders/client";
import { getClientSessionToken } from "@mailorb/plugin-sdk/host/lib/auth/client";
import type { CustomFolder } from "../dashboard-nav-types";

export function useMailboxFolders(mailboxId: string | undefined): CustomFolder[] {
	const [fetched, setFetched] = useState<{ mailboxId: string; sessionToken: string | null; folders: CustomFolder[] } | null>(null);

	useEffect(() => {
		if (!mailboxId) return;
		let cancelled = false;
		const load = () => {
			getMailboxFolders<{ folders?: CustomFolder[] }>(mailboxId)
				.then((data) => {
					const folders = data.folders ?? [];
					if (!cancelled) setFetched({ mailboxId, sessionToken: getClientSessionToken(), folders });
				})
				.catch(() => undefined);
		};
		load();
		window.addEventListener("mailstorm:folders-changed", load);
		return () => {
			cancelled = true;
			window.removeEventListener("mailstorm:folders-changed", load);
		};
	}, [mailboxId]);

	if (!mailboxId) return [];
	return fetched?.mailboxId === mailboxId && fetched.sessionToken === getClientSessionToken() ? fetched.folders : [];
}

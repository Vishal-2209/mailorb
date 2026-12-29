"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { AuthGuard } from "@mailorb/plugin-sdk/host/components/auth/auth-guard";

export default function DocsLayout({ children }: { children: ReactNode }) {
	const pathname = usePathname() ?? "";
	if (pathname.startsWith("/doc/")) {
		return <main id="main-content" className="min-h-dvh bg-canvas">{children}</main>;
	}
	return (
		<AuthGuard>
			<main id="main-content" tabIndex={-1} className="h-dvh overflow-y-auto focus:outline-none">
				{children}
			</main>
		</AuthGuard>
	);
}

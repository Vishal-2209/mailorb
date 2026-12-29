import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getEnv } from "@/lib/cloudflare";
import { isMultiTenantEnabled } from "@/lib/tenancy/config";
import { AuthGuard } from "@/components/auth/auth-guard";
import { authPageMetadata } from "../auth-metadata";
import { WorkspaceConnectClient } from "./workspace-connect-client";

export const dynamic = "force-dynamic";

export const generateMetadata = () => authPageMetadata("home.createAccount");

export default async function WorkspacesPage() {
	const env = getEnv();
	if (!isMultiTenantEnabled(env)) {
		redirect("/setup");
	}
	return (
		<AuthGuard mode="public">
			<Suspense fallback={null}>
				<WorkspaceConnectClient />
			</Suspense>
		</AuthGuard>
	);
}

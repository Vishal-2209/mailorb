export const TENANT_COOKIE = "mailorb_workspace";
export const TENANT_HEADER = "x-mailorb-workspace";

export function isMultiTenantEnabled(_env?: unknown): boolean {
	return false;
}

export function getMasterSecret(_env?: unknown): string {
	return "";
}

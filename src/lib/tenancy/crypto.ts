export function tagTenantToken(_kind: string, _tenantId: string, token: string): string {
	return token;
}

export function extractTenantIdFromToken(_token: string | undefined | null): string | null {
	return null;
}

export async function signTenantCookie(tenantId: string, _secret: string): Promise<string> {
	return tenantId;
}

export async function verifyTenantCookie(_value: string | undefined, _secret: string): Promise<string | null> {
	return null;
}

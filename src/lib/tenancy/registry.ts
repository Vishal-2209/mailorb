import type { TenantConfig } from "./types";

export async function getTenantById(_baseEnv: CloudflareEnv, _id: string): Promise<TenantConfig | null> {
	return null;
}

export async function getTenantByDomain(_baseEnv: CloudflareEnv, _domain: string): Promise<TenantConfig | null> {
	return null;
}

export async function listActiveTenants(_baseEnv: CloudflareEnv): Promise<TenantConfig[]> {
	return [];
}

export async function registerTenantPairingCode(_baseEnv: CloudflareEnv, _hash: string, _tenantId: string, _token: string, _expiresAt: number): Promise<void> {}
export async function lookupTenantPairingCode(_baseEnv: CloudflareEnv, _hash: string): Promise<{ tenantId: string; challengeToken: string } | null> {
	return null;
}
export async function deleteTenantPairingCode(_baseEnv: CloudflareEnv, _hash: string): Promise<void> {}

export async function registerTenantPasskeyCredential(_baseEnv: CloudflareEnv, _hash: string, _tenantId: string): Promise<void> {}
export async function unregisterTenantPasskeyCredential(_baseEnv: CloudflareEnv, _hash: string): Promise<void> {}
export async function lookupTenantByPasskeyCredentialHash(_baseEnv: CloudflareEnv, _hash: string): Promise<TenantConfig | null> {
	return null;
}

export async function createControlWebAuthnChallengeRow(
	_baseEnv: CloudflareEnv,
	_row: { ceremonyHash: string; challenge: string; purpose: "login"; bindingHash: string; expiresAtSec: number },
): Promise<void> {}
export async function consumeControlWebAuthnChallengeRow(
	_baseEnv: CloudflareEnv,
	_query: { ceremonyHash: string; purpose: "login"; bindingHashes: string[] },
): Promise<{ challenge: string; bindingIndex: string } | null> {
	return null;
}

export async function syncTenantDomain(_baseEnv: CloudflareEnv, _tenantId: string, _domain: string, _action: "add" | "remove"): Promise<void> {}

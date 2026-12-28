import { NextResponse } from "next/server";
import { getEnv } from "@/lib/cloudflare";
import { redeemDevicePairing } from "@/lib/auth/device-pairing";
import { isForeignBrowserRequest } from "@/lib/auth/origin";
import { RequestBodyTooLargeError } from "@/lib/http/errors";
import { readJsonBody } from "@/lib/http/request";
import { devicePairRedeemSchema } from "@/lib/validators";

function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
	return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });
}

/**
 * Exchange a scanned QR payload or short pairing key for a revocable `jmap`-scoped
 * mobile device key. Works across both single-tenant and multi-tenant hosts.
 */
export async function POST(request: Request) {
	if (isForeignBrowserRequest(request)) return json({ error: "Invalid origin" }, 403);
	const baseEnv = getEnv();
	let body: unknown;
	try {
		body = await readJsonBody(request, 8 * 1024);
	} catch (error) {
		return json({ error: "Invalid pairing request" }, error instanceof RequestBodyTooLargeError ? 413 : 400);
	}
	const parsed = devicePairRedeemSchema.safeParse(body);
	if (!parsed.success) return json({ error: "Invalid pairing request" }, 400);

	const result = await redeemDevicePairing(baseEnv, request, parsed.data.code, parsed.data.deviceName);
	if (!result.ok) return json({ error: result.error }, result.status, result.headers);
	return json(result.data, result.status);
}

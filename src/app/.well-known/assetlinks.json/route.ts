import { NextResponse } from "next/server";
import { getNodeEnv } from "@/lib/runtime";
import { ANDROID_PACKAGE_NAME, getAndroidCertFingerprints } from "@/lib/auth/webauthn/config";

export async function GET() {
	const env = getNodeEnv() ?? ({} as CloudflareEnv);
	const fingerprints = getAndroidCertFingerprints(env);
	const packages = Array.from(new Set([ANDROID_PACKAGE_NAME, "dev.va7.mailstorm"]));
	const payload = packages.map((pkg) => ({
		relation: [
			"delegate_permission/common.handle_all_urls",
			"delegate_permission/common.get_login_creds",
		],
		target: {
			namespace: "android_app",
			package_name: pkg,
			sha256_cert_fingerprints: fingerprints,
		},
	}));
	return NextResponse.json(payload, {
		headers: {
			"Content-Type": "application/json; charset=utf-8",
			"Cache-Control": "public, max-age=3600",
		},
	});
}

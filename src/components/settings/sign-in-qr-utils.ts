/**
 * What the sign-in QR code encodes. The Mailorb mobile app scans it to fill in
 * its sign-in form: `mailorb://signin?server=…&email=…&key=…`.
 */
export function buildSignInQrPayload({ server, email, key }: { server: string; email: string; key: string }): string {
	const params = new URLSearchParams({ server });
	if (email) params.set("email", email);
	params.set("key", key);
	return `mailorb://signin?${params.toString()}`;
}

import { permanentRedirect } from "next/navigation";

export default function PrivacyRedirectPage() {
	permanentRedirect("https://orb.va7.dev/privacy");
}

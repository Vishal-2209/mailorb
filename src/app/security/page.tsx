import { permanentRedirect } from "next/navigation";

export default function SecurityRedirectPage() {
	permanentRedirect("https://orb.va7.dev/security");
}

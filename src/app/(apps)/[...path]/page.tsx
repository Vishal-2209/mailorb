"use client";

import { AppCatchAll } from "@/plugins/app-catch-all";

/**
 * The one page entry every app can use. An address that no file in src/app answers ends here, and the app that
 * claims it (`mailstorm.app` in its package.json) shows its own screen. A new app needs no file in Mailorb.
 */
export default function Page() {
	return <AppCatchAll />;
}

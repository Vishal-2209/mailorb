import type { CalendarServiceV1 } from "@mailorb/plugin-sdk";
import { getService } from "@mailorb/plugin-sdk/host/lib/apps/registers";

/** Calendar's `calendar.v1` service, or null when no Calendar is built, on and usable. Booking skips what needs it on null. */
export function calendarService(env: CloudflareEnv): Promise<CalendarServiceV1 | null> {
	return getService<CalendarServiceV1>(env, "calendar.v1");
}

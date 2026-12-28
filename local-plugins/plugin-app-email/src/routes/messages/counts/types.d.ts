import type { MessageCounts, MessageFolder } from "@mailorb/plugin-sdk/host/hooks/types";
import type { messages } from "@mailorb/plugin-sdk/host/db/schema";

export type MessageCountRow = Pick<
	typeof messages.$inferSelect,
	"mailboxId" | "folderId" | "direction" | "status" | "read" | "starred" | "snoozedUntil"
> & { total?: number; scheduledTotal?: number };

export type FolderAccumulator = MessageCounts["folders"];

export type CountableFolder = MessageFolder | null;

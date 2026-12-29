"use client";

import { definePluginUi } from "@mailorb/plugin-sdk/ui";
import { MailEntry } from "./ui/mail-entry";

export default definePluginUi({ id: "app-sheets", slots: { "message.reader.panel": MailEntry } });

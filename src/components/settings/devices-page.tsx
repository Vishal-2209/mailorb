"use client";

import { useState } from "react";
import { Button } from "@/design-system";
import { Smartphone } from "@/components/icons";
import { useLanguage } from "@/components/language-provider";
import { mobilePrimaryActionAboveNavClass } from "@/components/page-header-utils";
import { DeviceSettings } from "@/components/settings/device-settings";
import { SettingsPage } from "@/components/settings/settings-page";

/** Phones and tablets signed in with the Mailstorm app, plus QR/key pairing. */
export function DevicesPage() {
	const { t } = useLanguage();
	const [pairOpen, setPairOpen] = useState(false);
	return (
		<SettingsPage
			bare
			crumbs={[{ label: t("settings.nav.credentials") }, { label: t("settings.nav.devices") }]}
			actions={(
				<Button type="button" className={mobilePrimaryActionAboveNavClass} onClick={() => setPairOpen(true)}>
					<Smartphone className="h-4 w-4" />
					{t("devices.linkPhone")}
				</Button>
			)}
		>
			<p className="text-sm text-fg-muted">{t("settingsPage.security.devicesDescription")} {t("settingsPage.security.devicesDescriptionInfo")}</p>
			<DeviceSettings pairOpen={pairOpen} onPairOpenChange={setPairOpen} />
		</SettingsPage>
	);
}

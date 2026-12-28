"use client";

import { useEffect, useState } from "react";
import { Plus, X } from "@/components/icons";
import { useLanguage } from "@/components/language-provider";
import { Button, IconButton, Select, confirmDestructive } from "@/design-system";
import type { ResendAccountSummary } from "@/lib/domains/setup-snapshot-types";
import { postJson, requestJson } from "./api";
import CredentialRow from "./CredentialRow";
import { useSetupSnapshot } from "./setup-snapshot-context";
import { rememberResendKey } from "./setup-seed-utils";
import { StatusRow } from "./status-row";

type Props = {
	domainId?: string;
	configured: boolean | null;
	/** Called after the key was saved/switched (true) or removed (false). */
	onChanged: (configured: boolean) => void;
	onError: (message: string) => void;
	/** Called once the row knows where the key comes from. */
	onLoaded?: () => void;
};

type KeyStatusResponse = {
	configured: boolean;
	source: "environment" | "settings" | null;
	selectedAccountId?: string | null;
	accounts?: ResendAccountSummary[];
};

/** Per-domain Resend API key selector: lets each domain bind to its own Resend account without disturbing others. */
export default function ResendKeyRow({ domainId, configured, onChanged, onError, onLoaded }: Props) {
	const { t } = useLanguage();
	const [apiKey, setApiKey] = useState("");
	const [adding, setAdding] = useState(false);
	const [busy, setBusy] = useState(false);
	const saved = useSetupSnapshot();
	const [fromEnvironment, setFromEnvironment] = useState(saved?.resendKey.source === "environment");
	const [accounts, setAccounts] = useState<ResendAccountSummary[]>(saved?.resendKey.accounts ?? []);
	const [selectedAccountId, setSelectedAccountId] = useState<string>(saved?.resendKey.selectedAccountId ?? "");
	const editing = !!apiKey.trim();
	const query = domainId ? `?domainId=${encodeURIComponent(domainId)}` : "";

	useEffect(() => {
		if (saved && configured !== null) rememberResendKey(saved, configured);
	}, [saved, configured]);

	useEffect(() => {
		let active = true;
		requestJson<KeyStatusResponse>(`/api/admin/resend-key${query}`, "GET")
			.then((data) => {
				if (!active) return;
				setFromEnvironment(data.source === "environment");
				setAccounts(data.accounts ?? []);
				setSelectedAccountId(data.selectedAccountId ?? "");
				if (saved) {
					rememberResendKey(saved, data.configured, {
						source: data.source,
						selectedAccountId: data.selectedAccountId ?? null,
						accounts: data.accounts ?? [],
					});
				}
			})
			// Only the primary administrator can read the key list.
			.catch(() => undefined)
			.finally(() => { if (active) onLoaded?.(); });
		return () => { active = false; };
	}, [configured, query, saved, onLoaded]);

	async function run(action: () => Promise<void>) {
		setBusy(true);
		onError("");
		try { await action(); } catch (error) { onError(error instanceof Error ? error.message : t("domains.requestFailed")); } finally { setBusy(false); }
	}

	function syncResponse(data: KeyStatusResponse) {
		setFromEnvironment(data.source === "environment");
		setAccounts(data.accounts ?? []);
		setSelectedAccountId(data.selectedAccountId ?? "");
		if (saved) {
			rememberResendKey(saved, data.configured, {
				source: data.source,
				selectedAccountId: data.selectedAccountId ?? null,
				accounts: data.accounts ?? [],
			});
		}
		onChanged(data.configured);
	}

	const saveNewKey = () => run(async () => {
		const data = await postJson<KeyStatusResponse>(`/api/admin/resend-key${query}`, "PUT", { apiKey });
		setApiKey("");
		setAdding(false);
		syncResponse(data);
	});

	const selectAccount = (accountId: string) => run(async () => {
		if (!accountId || accountId === selectedAccountId) return;
		const data = await postJson<KeyStatusResponse>(`/api/admin/resend-key${query}`, "PUT", { accountId });
		syncResponse(data);
	});

	const removeSelected = () => run(async () => {
		if (!await confirmDestructive(t("resend.removeConfirm"))) return;
		const suffix = selectedAccountId
			? `${query ? `${query}&` : "?"}accountId=${encodeURIComponent(selectedAccountId)}`
			: query;
		const data = await postJson<KeyStatusResponse>(`/api/admin/resend-key${suffix}`, "DELETE", {});
		syncResponse(data);
	});

	const showSelector = accounts.length > 0 && !adding;
	const selectedAccount = accounts.find((account) => account.id === selectedAccountId) ?? accounts[0];
	const canRemoveSelected = !!selectedAccount && selectedAccount.source !== "environment";

	return (
		<>
			{!fromEnvironment && configured !== null && <li className="list-none px-1 text-xs text-warning">{t("domains.preferEnv", { names: "RESEND_API_KEY" })}</li>}
			{showSelector ? (
				<StatusRow
					ok={!!configured}
					title={t("resend.key")}
					hint="RESEND_API_KEY"
					action={(
						<>
							<IconButton
								aria-label="Add Resend API key"
								title="Add new Resend API key"
								disabled={busy}
								onClick={() => { setApiKey(""); setAdding(true); }}
							>
								<Plus className="h-4 w-4" />
							</IconButton>
							{canRemoveSelected && (
								<Button size="sm" variant="outline" disabled={busy} onClick={() => void removeSelected()}>
									{t("resend.remove")}
								</Button>
							)}
						</>
					)}
				>
					<Select
						aria-label={t("resend.key")}
						value={selectedAccount?.id ?? ""}
						disabled={busy}
						onChange={(event) => void selectAccount(event.target.value)}
					>
						{accounts.map((account) => (
							<option key={account.id} value={account.id}>
								{account.label.includes(account.keyHint) ? account.label : `${account.label} (${account.keyHint})`}
							</option>
						))}
					</Select>
				</StatusRow>
			) : (
				<CredentialRow
					ok={!!configured && !editing}
					label={t("resend.key")}
					envName="RESEND_API_KEY"
					value={apiKey}
					savedText={configured && !adding ? "••••••••" : ""}
					placeholder="re_..."
					secret
					fromEnvironment={fromEnvironment && !adding}
					editing={editing}
					busy={busy}
					onChange={setApiKey}
					onSave={() => void saveNewKey()}
					extra={adding && accounts.length > 0 ? (
						<IconButton aria-label={t("common.cancel")} title={t("common.cancel")} disabled={busy} onClick={() => { setApiKey(""); setAdding(false); }}>
							<X className="h-4 w-4" />
						</IconButton>
					) : configured && !fromEnvironment ? (
						<Button size="sm" variant="outline" disabled={busy} onClick={() => void removeSelected()}>{t("resend.remove")}</Button>
					) : undefined}
				/>
			)}
			{configured === false && <li className="list-none px-1 text-xs text-fg-muted">{t("resend.keyInstructions")}</li>}
		</>
	);
}

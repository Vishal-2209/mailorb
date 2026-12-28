import { awsQuery } from "@mailorb/plugin-sdk/aws";
import { xmlTag } from "@mailorb/plugin-sdk/aws";
import type { AwsConfig } from "@mailorb/plugin-sdk/aws";

/** Proves the credentials are real and says whose they are. */
export async function getCallerIdentity(config: AwsConfig): Promise<{ accountId: string; arn: string }> {
	const xml = await awsQuery(config, "sts", "2011-06-15", "GetCallerIdentity");
	return { accountId: xmlTag(xml, "Account") ?? "", arn: xmlTag(xml, "Arn") ?? "" };
}

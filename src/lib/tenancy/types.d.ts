export type TenantS3StorageConfig = {
	provider: "s3" | "backblaze" | "r2-s3";
	bucket: string;
	endpoint: string;
	region: string;
	keyId: string;
	applicationKey: string;
};

export type TenantBlobStorageConfig = {
	provider: "vercel-blob";
	token: string;
};

export type TenantLocalStorageConfig = {
	provider: "local-files";
	directory: string;
};

export type TenantSupabaseStorageConfig = {
	provider: "supabase-storage";
	supabaseUrl: string;
	serviceRoleKey: string;
	bucket: string;
};

export type TenantStorageConfig =
	| TenantS3StorageConfig
	| TenantBlobStorageConfig
	| TenantLocalStorageConfig
	| TenantSupabaseStorageConfig;

export type TenantStatus = "active" | "suspended";

export interface TenantConfig {
	id: string;
	slug: string;
	name: string;
	databaseUrl: string;
	databaseDriver?: string;
	databaseAuthToken?: string;
	storage: TenantStorageConfig;
	status: TenantStatus;
	createdAt: number;
	updatedAt: number;
}

export interface TenantSummary {
	id: string;
	slug: string;
	name: string;
	storageProvider: TenantStorageConfig["provider"];
	bucket: string | null;
	domains: string[];
	status: TenantStatus;
	createdAt: number;
}

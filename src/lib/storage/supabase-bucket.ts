type PutValue = ArrayBuffer | ArrayBufferView | string | ReadableStream | Blob | null;
type HttpMetadata = { contentType?: string; contentDisposition?: string; cacheControl?: string };
type PutOptions = { httpMetadata?: HttpMetadata | Headers; customMetadata?: Record<string, string> };
type Range = { offset?: number; length?: number; suffix?: number };

export type SupabaseStorageConfig = {
	supabaseUrl: string;
	serviceRoleKey: string;
	bucket: string;
};

async function toBytes(value: PutValue): Promise<Uint8Array> {
	if (value === null) return new Uint8Array(0);
	if (typeof value === "string") return new TextEncoder().encode(value);
	if (value instanceof ArrayBuffer) return new Uint8Array(value);
	if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
	return new Uint8Array(await (value instanceof Blob ? value.arrayBuffer() : new Response(value).arrayBuffer()));
}

function contentTypeOf(options?: PutOptions): string {
	const meta = options?.httpMetadata;
	if (meta instanceof Headers) return meta.get("content-type") ?? "application/octet-stream";
	return meta?.contentType ?? "application/octet-stream";
}

function encodeObjectPath(key: string): string {
	return key
		.split("/")
		.filter((part) => part !== "." && part !== "..")
		.map((part) => encodeURIComponent(part))
		.join("/");
}

export class SupabaseStorageObject {
	readonly size: number;
	readonly etag: string;
	readonly uploaded: Date;
	readonly httpMetadata: HttpMetadata;
	readonly customMetadata: Record<string, string> = {};

	constructor(
		readonly key: string,
		info: { size: number; etag: string; uploaded: Date; contentType?: string },
		private readonly response: Response = new Response(null),
	) {
		this.size = info.size;
		this.etag = info.etag.replace(/"/g, "");
		this.uploaded = info.uploaded;
		this.httpMetadata = { contentType: info.contentType };
	}

	get httpEtag() {
		return `"${this.etag}"`;
	}
	get version() {
		return this.etag;
	}
	get body(): ReadableStream<Uint8Array> {
		return (this.response.body ?? new Blob([]).stream()) as ReadableStream<Uint8Array>;
	}
	get bodyUsed() {
		return this.response.bodyUsed;
	}
	arrayBuffer() {
		return this.response.arrayBuffer();
	}
	text() {
		return this.response.text();
	}
	json<T>() {
		return this.response.json() as Promise<T>;
	}
	blob() {
		return this.response.blob();
	}
	writeHttpMetadata(headers: Headers) {
		if (this.httpMetadata.contentType) headers.set("Content-Type", this.httpMetadata.contentType);
	}
}

/** R2Bucket-compatible wrapper over Supabase Storage REST API using a project's service_role key. */
export class SupabaseStorageBucket {
	private readonly baseUrl: string;
	private readonly encodedBucket: string;
	private bucketChecked = false;
	private bucketCheckPromise: Promise<void> | null = null;

	constructor(private readonly config: SupabaseStorageConfig) {
		this.baseUrl = config.supabaseUrl.trim().replace(/\/+$/, "");
		this.encodedBucket = encodeURIComponent(config.bucket);
	}

	private authHeaders(extra?: Record<string, string>): Record<string, string> {
		return {
			Authorization: `Bearer ${this.config.serviceRoleKey}`,
			apikey: this.config.serviceRoleKey,
			...extra,
		};
	}

	async ensureBucket(): Promise<void> {
		if (this.bucketChecked) return;
		if (this.bucketCheckPromise) return this.bucketCheckPromise;
		this.bucketCheckPromise = (async () => {
			const check = await fetch(`${this.baseUrl}/storage/v1/bucket/${this.encodedBucket}`, {
				headers: this.authHeaders(),
			});
			if (check.ok) {
				this.bucketChecked = true;
				return;
			}
			const create = await fetch(`${this.baseUrl}/storage/v1/bucket`, {
				method: "POST",
				headers: this.authHeaders({ "Content-Type": "application/json" }),
				body: JSON.stringify({ id: this.config.bucket, name: this.config.bucket, public: false }),
			});
			if (!create.ok && create.status !== 409) {
				const detail = await create.text().catch(() => "");
				throw new Error(`Could not create Supabase Storage bucket (${create.status}): ${detail.slice(0, 200)}`);
			}
			this.bucketChecked = true;
		})().finally(() => {
			if (!this.bucketChecked) this.bucketCheckPromise = null;
		});
		return this.bucketCheckPromise;
	}

	async createSignedUploadUrl(key: string): Promise<{ url: string }> {
		await this.ensureBucket();
		const response = await fetch(
			`${this.baseUrl}/storage/v1/object/upload/sign/${this.encodedBucket}/${encodeObjectPath(key)}`,
			{
				method: "POST",
				headers: this.authHeaders({ "Content-Type": "application/json", "x-upsert": "true" }),
				body: JSON.stringify({}),
			},
		);
		if (!response.ok) {
			const detail = await response.text().catch(() => "");
			throw new Error(`Could not sign Supabase Storage upload (${response.status}): ${detail.slice(0, 200)}`);
		}
		const payload = (await response.json()) as { url?: string };
		if (!payload.url) throw new Error("Supabase Storage did not return a signed upload URL.");
		const signedUrl = payload.url.startsWith("http")
			? payload.url
			: `${this.baseUrl}/storage/v1${payload.url.startsWith("/") ? "" : "/"}${payload.url}`;
		return { url: signedUrl };
	}

	async head(key: string): Promise<SupabaseStorageObject | null> {
		const response = await fetch(
			`${this.baseUrl}/storage/v1/object/${this.encodedBucket}/${encodeObjectPath(key)}`,
			{ method: "HEAD", headers: this.authHeaders() },
		);
		if (response.status === 404 || response.status === 400) return null;
		if (!response.ok) throw new Error(`Supabase Storage HEAD failed (${response.status})`);
		const size = Number(response.headers.get("content-length") ?? 0);
		const etag = response.headers.get("etag") ?? key;
		const lastMod = response.headers.get("last-modified");
		return new SupabaseStorageObject(key, {
			size,
			etag,
			uploaded: lastMod ? new Date(lastMod) : new Date(),
			contentType: response.headers.get("content-type") ?? undefined,
		});
	}

	async get(key: string, options?: { range?: Range }): Promise<SupabaseStorageObject | null> {
		const headers: Record<string, string> = {};
		if (options?.range) {
			const { offset, length, suffix } = options.range;
			if (typeof suffix === "number") headers.Range = `bytes=-${suffix}`;
			else if (typeof offset === "number" && typeof length === "number") headers.Range = `bytes=${offset}-${offset + length - 1}`;
			else if (typeof offset === "number") headers.Range = `bytes=${offset}-`;
		}
		const response = await fetch(
			`${this.baseUrl}/storage/v1/object/${this.encodedBucket}/${encodeObjectPath(key)}`,
			{ headers: this.authHeaders(headers) },
		);
		if (response.status === 404 || response.status === 400) return null;
		if (!response.ok) throw new Error(`Supabase Storage GET failed (${response.status})`);
		const size = Number(response.headers.get("content-length") ?? 0);
		const etag = response.headers.get("etag") ?? key;
		const lastMod = response.headers.get("last-modified");
		return new SupabaseStorageObject(
			key,
			{
				size,
				etag,
				uploaded: lastMod ? new Date(lastMod) : new Date(),
				contentType: response.headers.get("content-type") ?? undefined,
			},
			response,
		);
	}

	async put(key: string, value: PutValue, options?: PutOptions): Promise<SupabaseStorageObject> {
		await this.ensureBucket();
		const bytes = await toBytes(value);
		const contentType = contentTypeOf(options);
		const response = await fetch(
			`${this.baseUrl}/storage/v1/object/${this.encodedBucket}/${encodeObjectPath(key)}`,
			{
				method: "POST",
				headers: this.authHeaders({ "Content-Type": contentType, "x-upsert": "true" }),
				body: bytes as BodyInit,
			},
		);
		if (!response.ok) {
			const detail = await response.text().catch(() => "");
			throw new Error(`Supabase Storage PUT failed (${response.status}): ${detail.slice(0, 200)}`);
		}
		return new SupabaseStorageObject(key, {
			size: bytes.byteLength,
			etag: response.headers.get("etag") ?? key,
			uploaded: new Date(),
			contentType,
		});
	}

	async delete(keys: string | string[]): Promise<void> {
		const list = Array.isArray(keys) ? keys : [keys];
		if (list.length === 0) return;
		const response = await fetch(`${this.baseUrl}/storage/v1/object/${this.encodedBucket}`, {
			method: "DELETE",
			headers: this.authHeaders({ "Content-Type": "application/json" }),
			body: JSON.stringify({ prefixes: list }),
		});
		if (!response.ok && response.status !== 404) {
			const detail = await response.text().catch(() => "");
			throw new Error(`Supabase Storage DELETE failed (${response.status}): ${detail.slice(0, 200)}`);
		}
	}

	async list(options: { prefix?: string; cursor?: string; limit?: number } = {}): Promise<{
		objects: { key: string; size: number; uploaded: Date }[];
		truncated: boolean;
		cursor?: string;
	}> {
		const prefix = options.prefix?.replace(/^\/+/, "") ?? "";
		const folderEnd = prefix.lastIndexOf("/");
		const folder = folderEnd >= 0 ? prefix.slice(0, folderEnd) : "";
		const search = folderEnd >= 0 ? prefix.slice(folderEnd + 1) : prefix;
		const limit = Math.min(options.limit ?? 100, 1000);
		const offset = options.cursor ? Number(options.cursor) || 0 : 0;

		const response = await fetch(`${this.baseUrl}/storage/v1/object/list/${this.encodedBucket}`, {
			method: "POST",
			headers: this.authHeaders({ "Content-Type": "application/json" }),
			body: JSON.stringify({ prefix: folder, limit, offset, ...(search ? { search } : {}) }),
		});
		if (response.status === 404) return { objects: [], truncated: false };
		if (!response.ok) throw new Error(`Supabase Storage LIST failed (${response.status})`);
		const entries = (await response.json()) as Array<{
			name?: string;
			id?: string | null;
			updated_at?: string;
			metadata?: { size?: number } | null;
		}>;
		const objects = entries
			.filter((entry) => entry.name && entry.id !== null)
			.map((entry) => ({
				key: folder ? `${folder}/${entry.name}` : entry.name!,
				size: Number(entry.metadata?.size ?? 0),
				uploaded: new Date(entry.updated_at ?? Date.now()),
			}));
		const truncated = entries.length >= limit;
		return { objects, truncated, cursor: truncated ? String(offset + entries.length) : undefined };
	}

	private readonly multipartBuffers = new Map<string, Map<number, Uint8Array>>();

	async createMultipartUpload(key: string, _options?: PutOptions) {
		const uploadId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
		this.multipartBuffers.set(uploadId, new Map());
		return this.resumeMultipartUpload(key, uploadId);
	}

	resumeMultipartUpload(key: string, uploadId: string) {
		const partsMap = this.multipartBuffers.get(uploadId) ?? new Map<number, Uint8Array>();
		this.multipartBuffers.set(uploadId, partsMap);
		return {
			key,
			uploadId,
			uploadPart: async (partNumber: number, value: PutValue) => {
				const bytes = await toBytes(value);
				partsMap.set(partNumber, bytes);
				return { partNumber, etag: String(partNumber) };
			},
			abort: async () => {
				this.multipartBuffers.delete(uploadId);
			},
			complete: async (parts: { partNumber: number; etag: string }[]) => {
				const sorted = [...parts].sort((a, b) => a.partNumber - b.partNumber);
				const chunks = sorted.map((p) => partsMap.get(p.partNumber) ?? new Uint8Array(0));
				const total = chunks.reduce((acc, c) => acc + c.byteLength, 0);
				const merged = new Uint8Array(total);
				let offset = 0;
				for (const chunk of chunks) {
					merged.set(chunk, offset);
					offset += chunk.byteLength;
				}
				this.multipartBuffers.delete(uploadId);
				return this.put(key, merged);
			},
		};
	}
}

export function openSupabaseStorageBucket(config: SupabaseStorageConfig): R2Bucket {
	return new SupabaseStorageBucket(config) as unknown as R2Bucket;
}

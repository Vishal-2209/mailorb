# S3-Compatible Object Storage

Object storage provider for **Mailorb / Orb Suite** supporting AWS S3, Backblaze B2, Cloudflare R2 (S3 API), DigitalOcean Spaces, Wasabi, and MinIO for mail attachments, Driveorb files, avatars, and backups.

## Supported Providers

| Service | `STORAGE_PROVIDER` / `S3_PROVIDER` | Endpoint / Region |
| --- | --- | --- |
| AWS S3 | `aws` (default) | `S3_REGION` |
| Backblaze B2 | `backblaze` | `S3_REGION` / `B2_ENDPOINT` |
| Cloudflare R2 / MinIO / Custom | `custom` | `S3_ENDPOINT` (`auto` region for R2) |
| DigitalOcean Spaces / Wasabi | `digitalocean` / `wasabi` | `S3_REGION` |

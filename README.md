<img src="public/brand/orb-suite-icon-dark.webp" alt="Mailorb" width="84" />

# Mailorb: Orb Suite

**Mailorb** is the open-source, self-hosted alternative to Google Workspace by **VA7** ([orb.va7.dev](https://orb.va7.dev)). Deploy it on Vercel, Cloudflare Workers, or Docker with your own PostgreSQL / Supabase / D1 / MySQL database, object storage, and custom domains.

## Included Orb Suite Apps (10 Apps)

- **Mailorb**: Custom domain email, unlimited aliases, JMAP sync, shared mailboxes, and SPF/DKIM/DMARC verification
- **Docorb**: Rich document editor (Tiptap) with Word `.docx` import, tables, checklists, quote comments, version checkpoints, and public `/doc/` links
- **Sheetorb**: Full spreadsheet engine with 100+ formulas, charts, pivot tables, and `.xlsx`/`.xls`/`.csv`/`.ods` support
- **Slideorb**: 16:9 vector presentation studio with resize/rotation handles, snap guides, shapes, editable tables, Laser Pointer presenter mode, and `.pptx` export
- **Formorb**: 13-type form and quiz builder with conditional section branching, public `/f/` links, summary charts, CSV, and 1-click Sheetorb export
- **Calorb**: Team calendars, `.ics` invites, recurring events, and two-way CalDAV sync
- **Bookorb**: Custom-domain scheduling pages synced live with Calorb availability
- **Driveorb**: Private file storage and 30-day large-attachment links on Supabase Storage, AWS S3, Cloudflare R2, Backblaze B2, or Vercel Blob
- **Contactorb**: Shared address book with Google CSV/vCard import and two-way CardDAV sync
- **Callorb**: Encrypted audio and video meetings powered by WebRTC, Cloudflare Realtime, or Jitsi with browser guest entry

## Stack & Deployment

- **Deployment Targets:** Vercel, Cloudflare Workers, or Docker
- **Databases:** PostgreSQL, Supabase, Neon, Cloudflare D1, MySQL
- **Email Providers:** Cloudflare Email Routing, Resend, Amazon SES, SMTP, IMAP
- **Object Storage:** AWS S3, Cloudflare R2, Backblaze B2, Supabase Storage, Vercel Blob
- **Mobile:** Companion Android client ([mailorb-android](https://github.com/Vishal-2209/mailorb-android))

## Development

```bash
npm ci
npm run dev
```

Run checks locally:

```bash
npm run db:bundle
npm run lint
npx tsc --noEmit
npm run test:ci
npm run build
```

## License

See [LICENSE](LICENSE).

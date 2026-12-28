<img src="public/icon-192.png" alt="Mailorb" width="84" />

# Mailorb — Orb Suite

**Mailorb** is a self-hosted, single-team productivity suite by **VA7** ([orb.va7.dev](https://orb.va7.dev)), built for Cloudflare Workers, Vercel, or Docker with your own database, object storage, and domain.

## Included Orb Suite Apps

- **Mailorb** — Custom domain email, aliases, JMAP sync, and per-address filtering
- **Calorb** — Team calendars, invites, recurring events, and CalDAV sync
- **Contactorb** — Contact management and CardDAV sync
- **Bookorb** — Public booking links and availability scheduling
- **Driveorb** — Workspace file storage and sharing
- **Callorb** — Audio and video calling powered by built-in WebRTC or Cloudflare Realtime

## Stack & Deployment

- **Deployment Targets:** Cloudflare Workers, Vercel, or Docker
- **Databases:** Cloudflare D1, PostgreSQL, Neon, MySQL, LibSQL
- **Email Providers:** Cloudflare Email Routing, Resend, Amazon SES, SMTP, IMAP
- **Mobile:** Companion Android app ([mailorb-android](https://github.com/Vishal-2209/mailorb-android))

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

import Link from "next/link";
import { OrbWordmark } from "@/components/orb-wordmark";

export default function NotFound() {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-canvas px-4 py-16 text-center text-fg">
      <div className="w-full max-w-md rounded-2xl border border-line bg-surface p-8 shadow-sm">
        <div className="mx-auto flex justify-center">
          <OrbWordmark app="mailorb" className="h-8" />
        </div>
        <p className="mt-6 inline-flex rounded-full bg-surface-subtle px-3 py-1 text-xs font-semibold text-accent">
          404: Page not found
        </p>
        <h1 className="mt-4 text-2xl font-semibold tracking-tight text-fg">
          This workspace page could not be found
        </h1>
        <p className="mt-2.5 text-sm leading-relaxed text-fg-muted">
          Check the URL or return to your inbox, docs, sheets, slides, forms, or workspace launcher.
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
          <Link
            href="/"
            className="inline-flex h-9 items-center justify-center rounded-full bg-primary px-5 text-sm font-medium text-on-primary transition hover:opacity-90"
          >
            Back to home
          </Link>
          <Link
            href="/workspaces"
            className="inline-flex h-9 items-center justify-center rounded-full border border-line bg-surface px-5 text-sm font-medium text-fg transition hover:bg-surface-hover"
          >
            Workspaces
          </Link>
        </div>
      </div>
    </div>
  );
}

import Link from "next/link";
import { Glass } from "@/components/ui";

// A page that doesn't exist (a mistyped address or an old link) gets a real page
// with a way back, instead of Next's bare "404".
export default function NotFound() {
  return (
    <main className="rise mx-auto flex min-h-dvh max-w-sm flex-col items-center justify-center gap-6 px-6 text-center">
      <div>
        <div className="text-sm font-semibold text-accent-ink">Elite Elevator Inspections</div>
        <h1 className="title mt-1">Page not found</h1>
      </div>
      <Glass pad className="w-full">
        <p className="text-[15px] text-ink-2">
          This page doesn&apos;t exist, or the link is old. If it came from an email, ask Elite Elevator Inspections for a new link.
        </p>
        <Link href="/" className="mt-5 inline-block font-semibold text-accent-ink underline">
          Go to the app
        </Link>
      </Glass>
    </main>
  );
}

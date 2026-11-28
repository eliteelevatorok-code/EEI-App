"use client";

import { useEffect } from "react";
import { Button, Glass } from "@/components/ui";

// Something broke while showing a page. Say so in plain words, keep the error
// details for the server/browser log, and offer a retry instead of a blank screen.
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error("[page error]", error.digest ?? "", error.message);
  }, [error]);
  return (
    <main className="rise mx-auto flex min-h-dvh max-w-sm flex-col items-center justify-center gap-6 px-6 text-center">
      <div>
        <div className="text-sm font-semibold text-accent-ink">Elite Elevator Inspections</div>
        <h1 className="title mt-1">Something went wrong</h1>
      </div>
      <Glass pad className="w-full">
        <p className="text-[15px] text-ink-2">
          This screen hit a problem. Nothing you typed was sent twice. Try again; if it keeps happening, close the app and open it again.
        </p>
        {error.digest ? <p className="mt-2 text-xs text-ink-3">Reference: {error.digest}</p> : null}
        <Button full className="mt-5" onClick={() => reset()}>
          Try again
        </Button>
      </Glass>
    </main>
  );
}

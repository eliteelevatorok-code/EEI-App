"use client";

// Last resort: the app's outer frame itself failed, so nothing else (styles,
// fonts, sign-in) can be relied on. Plain HTML with a reload button.
export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", background: "#F3F7F4", color: "#111814", margin: 0 }}>
        <main style={{ maxWidth: 360, margin: "0 auto", minHeight: "100dvh", display: "flex", flexDirection: "column", justifyContent: "center", textAlign: "center", padding: 24 }}>
          <div style={{ fontSize: 14, fontWeight: 600 }}>Elite Elevator Inspections</div>
          <h1 style={{ fontSize: 24, margin: "4px 0 16px" }}>The app couldn&apos;t load</h1>
          <p style={{ fontSize: 15 }}>Check your connection and reload. If it keeps happening, tell Robert.</p>
          {error.digest ? <p style={{ fontSize: 12, opacity: 0.7 }}>Reference: {error.digest}</p> : null}
          <button onClick={() => location.reload()} style={{ marginTop: 20, padding: "12px 16px", fontSize: 16, fontWeight: 600, borderRadius: 12, border: 0, background: "#16A34A", color: "#fff" }}>
            Reload
          </button>
        </main>
      </body>
    </html>
  );
}

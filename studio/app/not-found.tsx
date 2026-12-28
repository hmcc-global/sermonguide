import type { Metadata } from "next";

export const metadata: Metadata = { title: "Page not found" };

// Styled inline: a stylesheet imported here would load on every page of the app,
// where it would collide with the site's or the studio's own.
export default function NotFound() {
  return (
    <main
      style={{
        minHeight: "100dvh",
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
        gap: "1.25rem",
        margin: 0,
        padding: "2rem max(1.5rem, 8vw)",
        background: "#0c2966",
        color: "#fff",
        fontFamily: "var(--font-inter), Helvetica, Arial, sans-serif",
        fontSize: "1.0625rem",
        lineHeight: 1.6,
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/hmcc-logo.svg" alt="HMCC" width={110} height={43} />
      <h1
        style={{
          margin: 0,
          fontFamily: "var(--font-bebas), Impact, sans-serif",
          fontWeight: 400,
          fontSize: "clamp(2.75rem, 11vw, 6rem)",
          lineHeight: 0.95,
        }}
      >
        We can&apos;t find that guide
      </h1>
      <p style={{ margin: 0, maxWidth: "34rem" }}>
        The link may be mistyped, or the guide may have been taken down.
      </p>
      <p style={{ margin: 0 }}>
        <a
          href="/"
          style={{
            display: "inline-block",
            padding: "0.75rem 1.25rem",
            background: "#fff",
            color: "#0c2966",
            fontWeight: 600,
            textDecoration: "none",
          }}
        >
          See all sermon guides
        </a>
      </p>
    </main>
  );
}

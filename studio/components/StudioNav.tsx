export type Screen = "create" | "manage";

const SCREENS = [
  { screen: "create", label: "Create" },
  { screen: "manage", label: "Manage" },
] as const;

// Plain links, not next/link: a full page load is what lets the browser warn about unsaved changes.
export function StudioNav({ current, canManage }: { current: Screen; canManage: boolean }) {
  return (
    <nav className="studio-nav" aria-label="Studio">
      <div className="wrap">
        {SCREENS.filter((s) => s.screen !== "manage" || canManage).map((s) => (
          <a key={s.screen} href={`/${s.screen}`} aria-current={s.screen === current ? "page" : undefined}>
            {s.label}
          </a>
        ))}
        <a className="public" href="/" target="_blank" rel="noreferrer">
          Published guides
        </a>
      </div>
    </nav>
  );
}

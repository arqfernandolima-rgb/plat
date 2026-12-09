// The Plat mark: a plat map of three lots in a row, the last one sold (non-photo blue).
// Drawn on a 32 grid; below 24 px the 16 grid version with heavier lines stays crisp.

export function PlatMark({ size = 26, onDark = false, title }: { size?: number; onDark?: boolean; title?: string }) {
  const ink = onDark ? "var(--paper)" : "var(--ink)";
  const a11y = title ? { role: "img", "aria-label": title } : { "aria-hidden": true as const };
  if (size < 24) {
    return (
      <svg width={size} height={size} viewBox="0 0 16 16" {...a11y}>
        <rect x="10.33" y="1" width="4.67" height="14" fill="var(--npblue)" />
        <rect x="1" y="1" width="14" height="14" fill="none" stroke={ink} strokeWidth="2" />
        <path d="M5.67 1V15M10.33 1V15" stroke={ink} strokeWidth="1.5" fill="none" />
      </svg>
    );
  }
  const heavy = size <= 40;
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" {...a11y}>
      <rect x="20.33" y="3" width="8.67" height="26" fill="var(--npblue)" />
      <rect x="3" y="3" width="26" height="26" fill="none" stroke={ink} strokeWidth={heavy ? 2.6 : 2.4} />
      <path d="M11.67 3V29M20.33 3V29" stroke={ink} strokeWidth={heavy ? 2 : 1.8} fill="none" />
    </svg>
  );
}

// Page icons: line icons on a 24 px grid, 1.75 px stroke, square ends, like the drawings.

const PATHS = {
  library: <><path d="M8 3h12v14H8z" /><path d="M4 7v14h12" /></>,
  floorPlan: <><path d="M3 3h18v18H3z" /><path d="M3 12h8M15 12h6M11 3v5M11 12v9" /><path d="M11 8a4 4 0 0 1 4 4" /></>,
  facade: <><path d="M2 21h20" /><path d="M5 21V11l7-6 7 6v10" /><path d="M10 21v-5h4v5" /></>,
  community: <><path d="M3 3h18v18H3z" /><path d="M3 12h18M9 3v9M15 3v9M12 12v9" /></>,
  lotSold: <><path d="M3 3h18v18H3z" /><path d="M7 14l5-5 5 5M8.5 12.5V18h7v-5.5" /></>,
  newVersion: <><path d="M5 3h10l4 4v14H5z" /><path d="M15 3v4h4" /><path d="M12 18v-7M9 14l3-3 3 3" /></>,
  cost: <><path d="M3 3h18v18H3zM3 9h18M9 9v12" /><path d="M17 12.5c-.5-.6-1.3-1-2.1-1-1.2 0-2 .6-2 1.5 0 2 4.1 1 4.1 3 0 .9-.8 1.5-2.1 1.5-.8 0-1.6-.4-2.1-1M15 10.5v1M15 18v1" /></>,
  field: <><path d="M12 3 2 20h20z" /><path d="M12 10v5M12 17.5v.5" /></>,
  rendering: <><path d="M3 5h18v14H3z" /><path d="M3 16l5-5 4 4 3-3 6 6" /><circle cx="16" cy="9" r="1.5" /></>,
  review: <><path d="M5 3h10l4 4v14H5z" /><path d="M15 3v4h4" /><circle cx="11" cy="13" r="3" /><path d="M13.2 15.2 16 18" /></>,
  sync: <><path d="M4 10a8 8 0 0 1 14-4l2 2" /><path d="M20 3v5h-5" /><path d="M20 14a8 8 0 0 1-14 4l-2-2" /><path d="M4 21v-5h5" /></>,
  takeoff: <><path d="M2.5 15.5 15.5 2.5l6 6-13 13z" /><path d="M6 12l2 2M9 9l2 2M12 6l2 2" /></>,
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 24, className }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75}
      strokeLinecap="square" strokeLinejoin="miter" aria-hidden className={className}>
      {PATHS[name]}
    </svg>
  );
}

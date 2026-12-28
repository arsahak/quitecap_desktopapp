const paths = {
  screen: 'M3 4.5h14v9H3zM7 16.5h6M10 13.5v3',
  window: 'M3 4h14v12H3zM3 7.5h14M5.2 5.8h.01M7 5.8h.01',
  area: 'M3 6V3h3M14 3h3v3M17 14v3h-3M6 17H3v-3M9 3h2M9 17h2M3 9v2M17 9v2',
  mic: 'M10 2.8a2.2 2.2 0 0 0-2.2 2.2v5a2.2 2.2 0 0 0 4.4 0V5A2.2 2.2 0 0 0 10 2.8zM5 9.5a5 5 0 0 0 10 0M10 14.5v3',
  speaker: 'M3 7.8v4.4h3L10 16V4L6 7.8zM12.8 7.3a4 4 0 0 1 0 5.4M15 5a7 7 0 0 1 0 10',
  camera: 'M2.5 5.5h10v9h-10zM12.5 9l5-2.7v7.4l-5-2.7z',
  image: 'M3 4h14v12H3zM3 13l4-4 3.5 3.5L13 10l4 4M13 7.2h.01',
  video: 'M3 4h14v12H3zM8.3 7.3v5.4l4.5-2.7z',
  library: 'M3 3.5h6v6H3zM11 3.5h6v6h-6zM3 11.5h6v5H3zM11 11.5h6v5h-6z',
  settings: 'M3 6h8M15 6h2M3 14h2M9 14h8M13 4v4M7 12v4',
  folder: 'M2.5 5h5l1.5 2h8.5v8.5h-15z',
  copy: 'M7 7h9.5v9.5H7zM13 7V3.5H3.5V13H7',
  trash: 'M3.5 5.5h13M8 5.5V3.5h4v2M5 5.5l.8 11h8.4l.8-11M8.5 8.5v5M11.5 8.5v5',
  edit: 'M4 16l.8-3.3L13.5 4l2.5 2.5-8.7 8.7z',
  play: 'M6 4v12l10-6z',
  pause: 'M6 4h2.5v12H6zM11.5 4H14v12h-2.5z',
  back: 'M12 4l-6 6 6 6',
  undo: 'M7 4L3.5 7.5 7 11M3.5 7.5h8a4.5 4.5 0 0 1 0 9H8',
  arrow: 'M4 16L16 4M8.5 4H16v7.5',
  box: 'M4 5h12v10H4z',
  text: 'M4 6V4h12v2M10 4v12M7.5 16h5',
  blur: 'M3 3h4.7v4.7H3zM12.3 3H17v4.7h-4.7zM7.7 7.7h4.6v4.6H7.7zM3 12.3h4.7V17H3zM12.3 12.3H17V17h-4.7z',
}
export function Icon({ name, size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={paths[name]} />
    </svg>
  )
}

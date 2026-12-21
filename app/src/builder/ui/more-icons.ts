// The icons of the blocks in more-blocks.ts: one line each, in a box of 16 by 16.
export const MORE_PATHS: Readonly<Record<string, string>> = {
  lint: 'M2.5 4h7M2.5 7.5h5M2.5 11h3M8 11l2 2 3.5-4.5',
  grid: 'M2.5 2.5h4.5v4.5H2.5zM9 2.5h4.5v4.5H9zM2.5 9h4.5v4.5H2.5zM9 9h4.5v4.5H9z',
  db: 'M3 4.2c0-1 2.2-1.7 5-1.7s5 .7 5 1.7-2.2 1.7-5 1.7-5-.7-5-1.7zM3 4.2v7.6c0 1 2.2 1.7 5 1.7s5-.7 5-1.7V4.2M3 8c0 1 2.2 1.7 5 1.7S13 9 13 8',
  shield: 'M3.5 7.5h9v6h-9zM5.5 7.5V5a2.5 2.5 0 0 1 5 0v2.5M8 9.7v1.6',
  scan: 'M2.5 5.5v-3h3M10.5 2.5h3v3M13.5 10.5v3h-3M5.5 13.5h-3v-3M4.5 8h7',
  save: 'M2.5 2.5h8.5l2.5 2.5v8.5h-11zM5 2.5v3.5h5V2.5M5 13.5v-4h6v4',
  load: 'M2.5 4.5h4l1.5 2h5.5v7h-11zM8 8.2v3.4M6.4 10.2 8 11.8l1.6-1.6',
  cache: 'M8 14.2A6.2 6.2 0 1 0 8 1.8a6.2 6.2 0 0 0 0 12.4zM8.8 4.2 5.8 8.6h4.4l-3 3.4',
  tag: 'M4 14V2.5M4 3h8.5l-2.2 2.9 2.2 2.9H4',
  merge: 'M4.5 5.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM4.5 13.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM11.5 13.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM4.5 5.5v5M11.5 10.5V7a3 3 0 0 0-3-3H8M9.5 2.5 8 4l1.5 1.5',
  seal: 'M8 9.5a3.7 3.7 0 1 0 0-7.4 3.7 3.7 0 0 0 0 7.4zM5.8 8.8 4.8 14 8 12.2l3.2 1.8-1-5.2',
  image: 'M1.8 9.5h12.4l-1.7 4h-9zM3.8 9.5v-3h4v3M8 9.5v-3h4v3M5.9 6.5v-3h4v3',
  globe: 'M14.2 8A6.2 6.2 0 1 1 1.8 8a6.2 6.2 0 0 1 12.4 0zM2 8h12M8 1.8c4 4 4 8.4 0 12.4M8 1.8c-4 4-4 8.4 0 12.4',
  cloud: 'M4.8 12.5a2.8 2.8 0 0 1-.3-5.6 3.7 3.7 0 0 1 7.1-.4 3 3 0 0 1-.2 6z',
  bell: 'M3.5 11.5h9c-1-1-1.2-2-1.2-4a3.3 3.3 0 0 0-6.6 0c0 2-.2 3-1.2 4zM6.8 13.5h2.4M8 4.2V2.5',
  codescan: 'M5 4.5 1.8 8 5 11.5M11 4.5 14.2 8 11 11.5M9.2 3.2 6.8 12.8',
  pen: 'M3 11.2 10.4 3.8l2 2L5 13.2H3zM8.8 5.4l2 2M8.5 13.2h5',
  refresh: 'M13 7a5 5 0 0 0-9-2.2M3.5 2.5v2.8h2.8M3 9a5 5 0 0 0 9 2.2M12.5 13.5v-2.8H9.7',
};
// Blocks that share an icon name but are not the same thing get their own.
const OWN_ICONS: Readonly<Record<string, string>> = { codeScan: 'codescan', signImage: 'pen' };
export function iconOf(type: string, icon: string): string { return Object.hasOwn(OWN_ICONS, type) ? OWN_ICONS[type]! : icon; }

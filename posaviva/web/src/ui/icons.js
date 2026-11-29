// Stroke icons (24x24, currentColor). icon(name) -> SVGElement
const P = {
  person: '<circle cx="12" cy="4.5" r="2.5"/><path d="M12 7v7m0 0-3 7m3-7 3 7M6 10l6-2 6 2"/>',
  people: '<circle cx="8" cy="5" r="2.2"/><circle cx="16.5" cy="6" r="2"/><path d="M8 7.5v6l-2.5 7M8 13.5l2.5 7M4 10l4-1.5 4 1.5M16.5 8.2V14l-2 6.5M16.5 14l2 6.5M13.5 11l3-1.2 3 1.2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>',
  redo: '<path d="m15 14 5-5-5-5"/><path d="M20 9H10a6 6 0 0 0 0 12h3"/>',
  save: '<path d="M5 3h11l3 3v15H5z"/><path d="M8 3v5h7V3M8 21v-7h8v7"/>',
  folder: '<path d="M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  download: '<path d="M12 4v11m0 0-4-4m4 4 4-4M5 20h14"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/>',
  camera: '<path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13.5" r="3.5"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  bulb: '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.5c.8.8 1 1.5 1 2.5h6c0-1 .2-1.7 1-2.5A6 6 0 0 0 12 3z"/>',
  shirt: '<path d="M8 3 3 6l2 5 2-1v11h10V10l2 1 2-5-5-3c0 2-1.5 3-4 3S8 5 8 3z"/>',
  hair: '<path d="M5 15c-1-6 2-11 7-11s8 5 7 11"/><path d="M8 15c0-4 1-6 4-7 3 1 4 3 4 7M5 15c0 3 1 5 2 6M19 15c0 3-1 5-2 6"/>',
  face: '<circle cx="12" cy="12" r="9"/><path d="M8.5 14.5c1 1.4 2.2 2 3.5 2s2.5-.6 3.5-2"/><path d="M9 9.5h.01M15 9.5h.01"/>',
  hand: '<path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V11m0-6.5a1.5 1.5 0 0 1 3 0V11m0-5a1.5 1.5 0 0 1 3 0v6m0-3a1.5 1.5 0 0 1 3 0v5a8 8 0 0 1-8 8h-1a7 7 0 0 1-5.6-2.8L3 15.5a1.5 1.5 0 0 1 2.3-2L8 16"/>',
  pose: '<circle cx="13" cy="4" r="2"/><path d="m4 11 4-3 4 1 3 3 4-1M12 9l-1 6 4 6M11 15l-4 2-2 4"/>',
  cube: '<path d="m12 3 8 4.5v9L12 21l-8-4.5v-9z"/><path d="M12 12v9M12 12l8-4.5M12 12 4 7.5"/>',
  chair: '<path d="M7 3v10h10V3M6 13h12v3H6zM7 16v5M17 16v5"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff: '<path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.2M6.6 6.6C3.8 8.4 2 12 2 12s3.5 7 10 7c1.9 0 3.5-.5 4.9-1.3"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 0 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 0 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 0 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 0 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  grid: '<path d="M3 3h18v18H3zM3 9h18M3 15h18M9 3v18M15 3v18"/>',
  perspective: '<path d="M2 18 12 6l10 12M2 18h20M7 12h10M12 6v12M5 15h14"/>',
  target: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/><path d="M12 1v4M12 19v4M1 12h4M19 12h4"/>',
  aperture: '<circle cx="12" cy="12" r="9"/><path d="m14.3 3.3-3.6 6.2M20.6 9h-7.2M17.7 18.6 14.1 12.4M9.7 20.7l3.6-6.2M3.4 15h7.2M6.3 5.4l3.6 6.2"/>',
  move: '<path d="M12 2v20M2 12h20M12 2l-3 3m3-3 3 3M12 22l-3-3m3 3 3-3M2 12l3-3m-3 3 3 3M22 12l-3-3m3 3-3 3"/>',
  rotate: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  check: '<path d="m5 12 5 5L20 7"/>',
  chevronDown: '<path d="m6 9 6 6 6-6"/>',
  chevronUp: '<path d="m6 15 6-6 6 6"/>',
  chevronLeft: '<path d="m15 6-6 6 6 6"/>',
  chevronRight: '<path d="m9 6 6 6-6 6"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  unlock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.5-2"/>',
  mirror: '<path d="M12 3v18M8 7 3 12l5 5V7zM16 7l5 5-5 5V7z"/>',
  reset: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/>',
  sliders: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>',
  palette: '<path d="M12 3a9 9 0 0 0 0 18c1 0 1.5-.8 1.5-1.5 0-.4-.2-.8-.4-1.1-.3-.3-.4-.7-.4-1.1 0-.8.7-1.5 1.5-1.5H16a5 5 0 0 0 5-5c0-4.4-4-7.8-9-7.8z"/><circle cx="7.5" cy="11.5" r="1"/><circle cx="10.5" cy="7.5" r="1"/><circle cx="15.5" cy="8.5" r="1"/>',
  body: '<circle cx="12" cy="4" r="2.2"/><path d="M8 8h8l-1 6h-6zM9 14l-1 7M15 14l1 7M8 8l-3 6M16 8l3 6"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  more: '<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>',
  share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/>',
  magnet: '<path d="M6 3v8a6 6 0 0 0 12 0V3h-4v8a2 2 0 0 1-4 0V3zM6 7h4M14 7h4"/>',
  zoom: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5M10.5 7.5v6M7.5 10.5h6"/>',
  foot: '<path d="M9 3c1.7 0 2.6 2.4 2.6 6 0 2-.4 3.6-.4 5.3 0 1.9 1.7 2.6 4.4 3.3 2.2.6 3.4 1.6 3.4 2.8 0 .9-.8 1.6-2.2 1.6H8.5C6.4 22 5.6 20.4 5.6 18c0-2.4.8-3.9.8-6.2C6.4 6.4 7 3 9 3z"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/>',
  focusBack: '<path d="M9 14 4 9l5-5"/><path d="M4 9h9a7 7 0 0 1 0 14h-2"/>',
  paw: '<circle cx="6" cy="10" r="1.8"/><circle cx="9.5" cy="5.8" r="1.8"/><circle cx="14.5" cy="5.8" r="1.8"/><circle cx="18" cy="10" r="1.8"/><path d="M12 11.5c-2.6 0-5 3.2-5 5.6 0 1.7 1.3 2.6 2.8 2.6 1 0 1.5-.5 2.2-.5s1.2.5 2.2.5c1.5 0 2.8-.9 2.8-2.6 0-2.4-2.4-5.6-5-5.6z"/>',
  building: '<path d="M4 21V8l6-4v17M10 21V3h8v18M3 21h18M13 7h2M13 11h2M13 15h2M6.5 11h1M6.5 15h1"/>',
  tree: '<path d="M12 3c-3 0-5 2.4-5 5 0 .6.1 1.1.3 1.6C5.9 10.3 5 11.7 5 13.3 5 15.9 7.2 18 10 18h4c2.8 0 5-2.1 5-4.7 0-1.6-.9-3-2.3-3.7.2-.5.3-1 .3-1.6 0-2.6-2-5-5-5z"/><path d="M12 11v10"/>',
  car: '<path d="M5 16h14v-3.5l-1.7-4A2 2 0 0 0 15.5 7h-7a2 2 0 0 0-1.8 1.5L5 12.5z"/><path d="M3.5 12.5h17"/><circle cx="8" cy="16.5" r="1.8"/><circle cx="16" cy="16.5" r="1.8"/>',
  sofa: '<path d="M5 11V8a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v3"/><path d="M3 12a2 2 0 0 1 4 0v2h10v-2a2 2 0 0 1 4 0v5H3zM5 17v2M19 17v2"/>',
  footprint: '<path d="M8 3c2 0 3 2 3 5s-1 5-3 5-3-2-3-5 1-5 3-5zM6 15h4v3a2 2 0 0 1-4 0zM16 7c2 0 3 2 3 5s-1 5-3 5-3-2-3-5 1-5 3-5zM14 19h4"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5h.01"/>',
  ground: '<path d="M3 18h18M6 18l2-3M10 18l2-3M14 18l2-3M18 18l2-3"/><circle cx="12" cy="8" r="3"/>',
  // --- shell / io additions
  filePlus: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M12 12v6M9 15h6"/>',
  file: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/>',
  fileCode: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M10 13l-2 2 2 2M14 13l2 2-2 2"/>',
  upload: '<path d="M12 16V5m0 0-4 4m4-4 4 4M5 20h14"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>',
  female: '<circle cx="12" cy="9" r="5"/><path d="M12 14v7M9 18h6"/>',
  male: '<circle cx="10" cy="14" r="5"/><path d="m14 10 6-6M15 4h5v5"/>',
  sparkle: '<path d="M12 3c.6 4.2 2.8 6.4 7 7-4.2.6-6.4 2.8-7 7-.6-4.2-2.8-6.4-7-7 4.2-.6 6.4-2.8 7-7z"/><path d="M19 15c.3 1.6 1 2.4 2.5 2.6-1.5.3-2.2 1-2.5 2.6-.3-1.6-1-2.3-2.5-2.6 1.5-.2 2.2-1 2.5-2.6z"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.4 2.3c-.6.3-.9.8-.9 1.4V14M12 17.5h.01"/>',
  vibrate: '<rect x="8" y="4" width="8" height="16" rx="2"/><path d="M4 8v8M20 8v8M2 10v4M22 10v4"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.5 3.8 5.5 3.8 9s-1.3 6.5-3.8 9c-2.5-2.5-3.8-5.5-3.8-9S9.5 5.5 12 3z"/>',
  gauge: '<path d="M4 18a8 8 0 1 1 16 0"/><path d="m12 18 4-6"/><path d="M12 6v1.5M6.3 8.3l1 1M17.7 8.3l-1 1"/>',
  bookOpen: '<path d="M3 5c3-1 6-1 9 1 3-2 6-2 9-1v14c-3-1-6-1-9 1-3-2-6-2-9-1z"/><path d="M12 6v14"/>',
  checkCircle: '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
  warning: '<path d="M12 4 2.5 20h19z"/><path d="M12 10v4.5M12 17.5h.01"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  tap: '<path d="M9 11V5.5a1.5 1.5 0 0 1 3 0V11l4.4.9a2 2 0 0 1 1.6 2.2l-.6 4.4A2.5 2.5 0 0 1 14.9 21h-3.4a3 3 0 0 1-2.4-1.2L6 15.5a1.4 1.4 0 0 1 2.1-1.9L9 14.5"/><path d="M5.5 7.5a5 5 0 0 1 9.5-2"/>',
  pinch: '<path d="M8 13V7.5a1.5 1.5 0 0 1 3 0V12M11 12V6.5a1.5 1.5 0 0 1 3 0V12m0-2a1.5 1.5 0 0 1 3 0v4a7 7 0 0 1-7 7h-.5a6 6 0 0 1-4.8-2.4L3.5 16a1.4 1.4 0 0 1 2.2-1.8L8 16"/><path d="M4 4l3 3M4 4v2.5M4 4h2.5M20 4l-3 3M20 4v2.5M20 4h-2.5"/>',
  orbit: '<ellipse cx="12" cy="12" rx="9.5" ry="4.2"/><circle cx="12" cy="12" r="2"/><path d="m17.5 5.5 3 2.3-1.2 3.2"/>',
  library: '<rect x="3" y="3" width="7.5" height="7.5" rx="1.5"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="1.5"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="1.5"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.5"/>',
  heart: '<path d="M12 20s-7-4.4-9-9a4.8 4.8 0 0 1 9-3 4.8 4.8 0 0 1 9 3c-2 4.6-9 9-9 9z"/>',
  arrowLeft: '<path d="M19 12H5m0 0 6-6m-6 6 6 6"/>',
  crop: '<path d="M6 2v14a2 2 0 0 0 2 2h14"/><path d="M2 6h14a2 2 0 0 1 2 2v14"/>',
  transparent: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h6v6H3zM9 3h6v6H9zM15 9h6v6h-6zM9 15h6v6H9z" fill="currentColor" fill-opacity=".35" stroke="none"/>',
  storage: '<ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  userPlus: '<circle cx="10" cy="8" r="4"/><path d="M2.5 21a7.5 7.5 0 0 1 15 0M19 8v6M16 11h6"/>',
  swap: '<path d="M7 4 3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7"/>',
  // projects: a comic book (Progetti), a landscape, the microphone (Comandi vocali), sections
  book: '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z"/><path d="M4 20.5A2.5 2.5 0 0 0 6.5 23H20v-5"/><path d="M9 7.5h7M9 11h5"/>',
  mountain: '<path d="m2.5 20 6.5-11 4 6.5 2.5-3.5 6 8z"/><path d="m7.2 12 1.8 1.2 1.6-1"/><circle cx="17.5" cy="6" r="2"/>',
  // Paesaggi (ready landscapes): a peak, rolling hills, the horizon and the sun (Esterni uses 'tree')
  landscape: '<path d="M2.5 20.5h19"/><path d="M2.5 17c2.4-2.9 5-3.9 7.8-2.4 2.3 1.2 4 1.1 6-.5 1.8-1.4 3.4-1.5 5.2-.2"/><path d="M4.5 14.2 9 7.5l3.4 5"/><circle cx="17" cy="6.5" r="2.2"/>',
  drop: '<path d="M12 3c3.5 4.6 6 8.1 6 11a6 6 0 0 1-12 0c0-2.9 2.5-6.4 6-11z"/><path d="M9.5 15a2.5 2.5 0 0 0 2.5 2.5"/>',
  bed: '<path d="M3 18V6M3 14h18v4M21 14v-2a3 3 0 0 0-3-3h-7v5"/><circle cx="7" cy="11" r="1.8"/>',
  mic: '<rect x="9" y="2.5" width="6" height="11.5" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7"/>',
  section: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M10 10v10"/>',
  arrowUp: '<path d="M12 19V5m0 0-6 6m6-6 6 6"/>',
  arrowDown: '<path d="M12 5v14m0 0-6-6m6 6 6-6"/>',
  // tablets: stylus (S Pen settings), side panel wider / narrower
  pen: '<path d="M15.5 4.5 19.5 8.5 9 19l-5 1 1-5z"/><path d="m13.5 6.5 4 4M5 15l4 4"/>',
  // (the side panel is on the right: widening moves its edge to the left)
  panelWide: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M14 4v16M11.5 12h-5m0 0 2-2m-2 2 2 2"/>',
  panelNarrow: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16M11.5 12h5m0 0-2-2m2 2-2 2"/>',
  // Vista pulita (only the 3D view) and the way back; Centra personaggi (figures in a frame)
  cleanView: '<path d="M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15"/><path d="M8.5 12s1.4-2.6 3.5-2.6 3.5 2.6 3.5 2.6-1.4 2.6-3.5 2.6-3.5-2.6-3.5-2.6z"/>',
  cleanExit: '<path d="M9 4v3.5A1.5 1.5 0 0 1 7.5 9H4M20 9h-3.5A1.5 1.5 0 0 1 15 7.5V4M15 20v-3.5a1.5 1.5 0 0 1 1.5-1.5H20M4 15h3.5A1.5 1.5 0 0 1 9 16.5V20"/>',
  frameAll: '<path d="M3 8V4.5A1.5 1.5 0 0 1 4.5 3H8M16 3h3.5A1.5 1.5 0 0 1 21 4.5V8M21 16v3.5a1.5 1.5 0 0 1-1.5 1.5H16M8 21H4.5A1.5 1.5 0 0 1 3 19.5V16"/><circle cx="9" cy="7.6" r="1.5"/><circle cx="15" cy="7.6" r="1.5"/><path d="M9 9.6v3.8l-1.4 3.6M9 13.4l1.4 3.6M7 11.2l2-.8 2 .8M15 9.6v3.8l-1.4 3.6M15 13.4l1.4 3.6M13 11.2l2-.8 2 .8"/>',
  // Regia (direction between characters): the clapperboard (tool group) and its sections:
  // Dialogo (two speech bubbles), Inquadrature (a two-shot frame), Recitazione (a mask),
  // Posti (marks on a floor plan seen from above)
  clapper: '<path d="M4 10.5h16v8.5a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19z"/><path d="M4 14h16M8.5 10.5l2 3.5M13.5 10.5l2 3.5"/><path d="m3.6 10.3-.7-3a1.2 1.2 0 0 1 .9-1.4l14.3-3.3a1.2 1.2 0 0 1 1.4.9l.7 3z"/><path d="m7.6 5 2.9 3.4M12.6 3.9l2.9 3.4"/>',
  dialogue: '<path d="M5.5 3.5h8a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2H10l-4 3.5v-3.5h-.5a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2z"/><path d="M15.5 8.5h3a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2H18v3l-3.5-3h-3a2 2 0 0 1-2-2V14"/>',
  twoShot: '<path d="M3 8V5.5A1.5 1.5 0 0 1 4.5 4H7M17 4h2.5A1.5 1.5 0 0 1 21 5.5V8M21 16v2.5a1.5 1.5 0 0 1-1.5 1.5H17M7 20H4.5A1.5 1.5 0 0 1 3 18.5V16"/><circle cx="9" cy="10" r="2"/><circle cx="15.5" cy="10.5" r="1.7"/><path d="M5.8 17c.5-2 1.7-3.1 3.2-3.1s2.7 1.1 3.2 3.1M12.9 17c.4-1.7 1.4-2.6 2.6-2.6s2.2.9 2.6 2.6"/>',
  mask: '<path d="M4.5 4.5c5 1.8 10 1.8 15 0v6a7.5 7.5 0 0 1-15 0z"/><path d="M7.8 9.6c.7-.7 1.9-.7 2.6 0M13.6 9.6c.7-.7 1.9-.7 2.6 0M9.3 14c1.6 1.4 3.8 1.4 5.4 0"/>',
  marks: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="m6.5 6.5 3 3m0-3-3 3M14.5 14.5l3 3m0-3-3 3"/><path d="M9.5 15.5c2-.3 3.2-1.5 3.5-3.5s1.5-3.2 3.5-3.5" stroke-dasharray="1.6 2.2"/>',
  // Invia al tablet (a tablet with Wi-Fi waves) and the project package
  tablet: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M11 18h2"/><path d="M9 10.5a4.2 4.2 0 0 1 6 0M10.6 12.6a1.9 1.9 0 0 1 2.8 0"/><circle cx="12" cy="14.6" r=".4"/>',
  package: '<path d="m12 3 8 4.5v9L12 21l-8-4.5v-9z"/><path d="m4 7.5 8 4.5 8-4.5M12 12v9M8 5.3l8 4.5"/>',
};

export function icon(name, size = 22) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('class', 'pv-icon');
  svg.innerHTML = P[name] || P.info;
  return svg;
}

export const ICON_NAMES = Object.keys(P);

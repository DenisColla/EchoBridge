// Regia › Posti — section STUB (Phase B core). The Posti author replaces the placeholder.
//
// CONTRACT — this section owns:
//  - D16 "Segna posti": a top-down blocking map of the set (characters as marks with their
//    facing, furniture / walls as shapes, the camera and its view cone), drag a mark to move a
//    character there (dir.placeAt: ground height, the nearest free spot when taken), turn it,
//    numbered marks for a sequence of positions; works with ONE character (solo: true).
//    Map drawing in the panel (a canvas in the section) and optional marks on the stage
//    (dir.addOverlay while visible).
//  - its scene state: dir.registerState('blocking', {save, load}) -> scene.direction.sections.blocking
//  - its voice commands: dir.registerVoice({id: 'blocking', …}) ("Anna va al segno 2",
//    "metti Marco vicino alla finestra", "segna i posti")
//  - its CSS: direction/blocking.css (prefix .pv-dir-blocking-)
// Shared needs (pair, helpers, undo, menu, voice) belong to direction/index.js + helpers.js.

export function install(app, dir) {
  dir.registerSection({
    id: 'blocking', label: 'Posti', icon: 'marks', order: 50, solo: true, title: 'Segna i posti',
    build(el) {
      // EXTENSION: the top-down map (canvas) + marks list
      el.append(dir.ui.placeholder({
        icon: 'marks', title: 'Posti',
        text: 'La pianta della scena vista dall’alto: segna dove stanno i personaggi e spostali con un dito.',
        items: ['Pianta dall’alto', 'Segni numerati', 'Sposta e ruota sulla pianta'],
      }));
      return {
        // EXTENSION: onShow() / onHide() / onPair(a, b) / refresh()
      };
    },
    // EXTENSION: menu(ch, {x, y, others}) -> tiles of the "Regia" row (none yet)
  });

  // EXTENSION: dir.registerState('blocking', { save, load });
  // EXTENSION: dir.registerVoice({ id: 'blocking', match(text, ctx) { … }, run(m, ctx) { … } });
}

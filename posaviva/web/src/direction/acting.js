// Regia › Recitazione — section STUB (Phase B core). The Recitazione author replaces the placeholder.
//
// CONTRACT — this section owns:
//  - D15 acting beats (moments of a scene played by a character: esita, si volta, sussurra,
//    discute, sollievo…) applied as natural poses + expressions on the CURRENT situation
//    (standing / seated, props held, contacts kept), each with "Tre varianti" to choose from
//    (three different, believable takes: weight shift, head leads, asymmetry; never a
//    contortion), one undo step per choice. Works with ONE character (solo: true); with a
//    pair, the partner is the one the beat is played toward (dir.pair()).
//  - its scene state: dir.registerState('acting', {save, load}) -> scene.direction.sections.acting
//  - its voice commands: dir.registerVoice({id: 'acting', …}) ("Anna esita", "Marco è sollevato",
//    "un'altra variante")
//  - its tiles in the long-press character menu ("Regia" row): Recita…
//  - its CSS: direction/acting.css (prefix .pv-dir-acting-)
// Shared needs (pair, helpers, undo, menu, voice) belong to direction/index.js + helpers.js.

export function install(app, dir) {
  dir.registerSection({
    id: 'acting', label: 'Recitazione', icon: 'mask', order: 40, solo: true, title: 'Momenti di recitazione',
    build(el) {
      // EXTENSION: beat cards + "Tre varianti" strip for the selected character
      el.append(dir.ui.placeholder({
        icon: 'mask', title: 'Recitazione',
        text: 'Momenti di recitazione per il personaggio selezionato, ognuno con tre varianti da scegliere.',
        items: ['Esita', 'Si volta', 'Sussurra', 'Tre varianti'],
      }));
      return {
        // EXTENSION: onShow() / onHide() / onPair(a, b) / refresh()
      };
    },
    // EXTENSION: tiles of the "Regia" row of the long-press character menu
    menu(ch) {
      return {
        id: 'dir-act', label: 'Recita…', icon: 'mask', order: 40,
        onClick: () => { if (app.selection.character !== ch) app.select(ch, null); dir.openSection('acting'); },
      };
    },
  });

  // EXTENSION: dir.registerState('acting', { save, load });
  // EXTENSION: dir.registerVoice({ id: 'acting', match(text, ctx) { … }, run(m, ctx) { … } });
}

// Regia › Gesti — section STUB (Phase B core). The Gesti author replaces the placeholder.
//
// CONTRACT — this section owns:
//  - D14 gestures between two people: handshake, hug, hand on the shoulder, slap, offering /
//    passing an object, pointing at, pushing, holding hands… with REAL contacts
//    (app.posing.pinTo with target {character, bone}: the hand follows the other body),
//    reach / approach first (dir.placeAt, app.posing.approach, dir.faceEachOther), hand shapes
//    (app.posing.handShape), the other person reacting (head / eyes via dir.turnToward).
//    Both people in one undo step (dir.act); no interpenetration (props, the other body).
//  - its scene state: dir.registerState('interactions', {save, load}) -> scene.direction.sections.interactions
//  - its voice commands: dir.registerVoice({id: 'interactions', …}) ("Marco stringe la mano ad
//    Anna", "abbracciali", "Anna mette una mano sulla spalla di Marco")
//  - its tiles in the long-press character menu ("Regia" row): Gesto verso…
//  - its CSS: direction/interactions.css (prefix .pv-dir-interactions-)
// Shared needs (pair, helpers, undo, menu, voice) belong to direction/index.js + helpers.js.

export function install(app, dir) {
  dir.registerSection({
    id: 'interactions', label: 'Gesti', icon: 'hand', order: 30, title: 'Gesti tra due persone',
    build(el) {
      // EXTENSION: gesture cards for the pair (who gives, who receives; swap with the pair bar)
      el.append(dir.ui.placeholder({
        icon: 'hand', title: 'Gesti',
        text: 'Gesti tra due persone, con contatti veri tra le mani e il corpo dell’altro.',
        items: ['Stretta di mano', 'Abbraccio', 'Mano sulla spalla', 'Porgere un oggetto'],
      }));
      return {
        // EXTENSION: onShow() / onHide() / onPair(a, b) / refresh()
      };
    },
    // EXTENSION: tiles of the "Regia" row of the long-press character menu
    menu(ch, { x, y }) {
      return {
        id: 'dir-gesture', label: 'Gesto verso…', icon: 'hand', order: 30,
        onClick: async () => { const b = await dir.choosePartner(ch, { x, y, title: 'Gesto verso…' }); if (b) dir.openSection('interactions'); },
      };
    },
  });

  // EXTENSION: dir.registerState('interactions', { save, load });
  // EXTENSION: dir.registerVoice({ id: 'interactions', match(text, ctx) { … }, run(m, ctx) { … } });
}

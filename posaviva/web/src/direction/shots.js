// Regia › Inquadrature — section STUB (Phase B core). The Inquadrature author replaces the placeholder.
//
// CONTRACT — this section owns:
//  - D12 Campo / Controcampo: over-the-shoulder and single shots of the pair, matching reverse
//    shot, two-shot, with the 180° rule (dir.axis(a, b): line of action, side(point),
//    cameraSide; never cross it unless asked, warn when the camera is on the other side).
//    Camera moves go through app.sceneTools.camera (applyView / frameBox / setFocal, its own
//    commits held inside dir.step / dir.act); saved views stay the camera module's.
//  - the 180° line drawn on the stage while the section is visible (dir.addOverlay in onShow,
//    removed in onHide; never exported)
//  - its scene state: dir.registerState('shots', {save, load}) -> scene.direction.sections.shots
//  - its voice commands: dir.registerVoice({id: 'shots', …}) ("campo su Anna", "controcampo",
//    "inquadra i due", "da sopra la spalla di Marco")
//  - its CSS: direction/shots.css (prefix .pv-dir-shots-)
// Shared needs (pair, helpers, undo, menu, voice) belong to direction/index.js + helpers.js.

export function install(app, dir) {
  dir.registerSection({
    id: 'shots', label: 'Inquadrature', icon: 'twoShot', order: 20, title: 'Campo e controcampo',
    build(el) {
      // EXTENSION: shot cards (Campo, Controcampo, Due persone, Sopra la spalla…) + the 180° line
      el.append(dir.ui.placeholder({
        icon: 'twoShot', title: 'Inquadrature',
        text: 'Campo e controcampo sulla coppia, rispettando la regola dei 180°.',
        items: ['Campo e controcampo', 'Sopra la spalla', 'Linea dei 180°'],
      }));
      return {
        // EXTENSION: onShow() { off = dir.addOverlay(drawAxis) } / onHide() { off?.() } / onPair(a, b)
      };
    },
    // EXTENSION: menu(ch, {x, y, others}) -> tiles of the "Regia" row (none yet)
  });

  // EXTENSION: dir.registerState('shots', { save, load });
  // EXTENSION: dir.registerVoice({ id: 'shots', match(text, ctx) { … }, run(m, ctx) { … } });
}

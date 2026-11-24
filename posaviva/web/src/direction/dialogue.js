// Regia › Dialogo — section STUB (Phase B core). The Dialogo author replaces the placeholder.
//
// CONTRACT — this section owns:
//  - D11 "Collega sguardi" / "Scollega sguardi": gazes linked between characters that stay linked
//    when either moves (re-aim the eyes / head on 'placement' and 'pose' of the linked people;
//    app.face.setLookAtPoint is a fixed point), built on dir.turnToward(ch, other, {body}).
//  - D13 "Scambia battuta": who speaks and who listens (speaking / listening faces through
//    app.face presets + fine units, visemes for the speaker's mouth, dialogue expressions),
//    one tap swaps the roles; dir.faceEachOther() to set the two up.
//  - its scene state: dir.registerState('dialogue', {save, load}) -> scene.direction.sections.dialogue
//  - its voice commands: dir.registerVoice({id: 'dialogue', …}) ("Anna parla con Marco",
//    "Marco ascolta", "Anna guarda Marco", "si guardano", "scambia la battuta")
//  - its tiles in the long-press character menu ("Regia" row): Parla con…, Guarda…
//  - its CSS: direction/dialogue.css (prefix .pv-dir-dialogue-)
// Shared needs (pair, helpers, undo, menu, voice) belong to direction/index.js + helpers.js.

import { installTalkLayer } from './visemes.js';

export function install(app, dir) {
  installTalkLayer(app);
  dir.registerSection({
    id: 'dialogue', label: 'Dialogo', icon: 'dialogue', order: 10, title: 'Dialogo tra due personaggi',
    build(el) {
      // EXTENSION: the Dialogo controls (Collega sguardi, Scambia battuta, chi parla / chi ascolta)
      el.append(dir.ui.placeholder({
        icon: 'dialogue', title: 'Dialogo',
        text: 'Chi parla e chi ascolta: sguardi che si cercano, battute, espressioni e labbra.',
        items: ['Collega sguardi', 'Scambia battuta', 'Espressioni di dialogo'],
      }));
      return {
        // EXTENSION: onShow() / onHide() / onPair(a, b) / refresh()
      };
    },
    // EXTENSION: tiles of the "Regia" row of the long-press character menu
    menu(ch, { x, y }) {
      return [
        {
          id: 'dir-talk', label: 'Parla con…', icon: 'dialogue', order: 10,
          onClick: async () => { const b = await dir.choosePartner(ch, { x, y, title: 'Parla con…' }); if (b) dir.openSection('dialogue'); },
        },
        {
          // working sample of the core turn (head, neck and eyes toward the partner's eyes)
          id: 'dir-look', label: 'Guarda…', icon: 'eye', order: 20,
          onClick: async () => {
            const b = await dir.choosePartner(ch, { x, y, title: 'Guarda…' });
            if (b) dir.act('guarda', () => { dir.turnToward(ch, b, { body: 'chest' }); return true; });
          },
        },
      ];
    },
  });

  // EXTENSION: dir.registerState('dialogue', { save: () => state, load: (s) => { … } });

  // working sample of the voice hook: "Anna guarda Marco" (replace / extend freely)
  dir.registerVoice({
    id: 'dialogue-look',
    match(text, ctx) {
      if (!/(^|\s)(guarda|guardi|fissa)(\s|$)/.test(ctx.s) || /(^|\s)(camera|obiettivo|tavolo|finestra)(\s|$)/.test(ctx.s)) return null;
      const [a, b] = ctx.findPeople();
      return a && b && a !== b ? { a, b } : null;
    },
    run({ a, b }, ctx) {
      if (!ctx.app.characters.includes(a) || !ctx.app.characters.includes(b)) ctx.dir.fail('Personaggio non trovato');
      ctx.dir.setPair(a, b);
      const r = ctx.dir.turnToward(a, b, { body: 'chest' });
      return r?.reached ? `${a.name} guarda ${b.name}` : `${a.name} si gira verso ${b.name}`;
    },
  });
}

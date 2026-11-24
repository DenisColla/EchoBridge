// Regia › Gesti — body poses of the gestures between two people (authoring data + apply).
//
// The poses are written like the pose library's presets (pose/library-data/poses.js: local
// Euler degrees in the LEFT-side convention, `.R` keys mirrored, `.LR` both sides) on top of
// a library pose (`base`), and compiled once with the library's compiler. They are starting
// points: the gesture code then puts the hands where they must be (arm IK, real contacts on
// the other body), turns heads and eyes, so the numbers only set the attitude (weight shift,
// lean, asymmetry) and the elbows' swivel. Nothing here touches pose/library.js.
//
// Side convention: each pose is written for one side (see `side`); applyGesturePose(..., {mirror})
// gives the other one (mirrorPose: .L <-> .R, x / -y / -z).
import { compilePoseDef, applyPoseObject, applyHandPreset, mirrorPose, setSeatMark, presetMark, getPosePreset, HAND_BONES } from '../pose/library.js';
import { POSE_DEFS } from '../pose/library-data/poses.js';

const LIB = new Map(POSE_DEFS.map((d) => [d.id, d]));
/** library pose `id` with some joints replaced (metadata dropped) */
function over(id, joints) {
  const src = LIB.get(id) || LIB.get('relaxed');
  const out = {};
  for (const [k, v] of Object.entries(src)) if (!['id', 'label', 'cat', 'touch', 'note', 'seat'].includes(k)) out[k] = v;
  return Object.assign(out, joints);
}

/**
 * Pose definitions. side: the hand / side the pose is written for ('R' = the gesture's hand is
 * the right one, or the partner stands on the right).
 */
export const GESTURE_DEFS = {
  // A offers the right hand: weight toward the partner, right shoulder a little forward, open
  // knife hand (thumb up), head tilted in a friendly way
  offer: {
    side: 'R',
    def: over('relaxed', {
      root: [0, -4, 7],
      spine: [-5, 9, -6], neck: [-3, -5, 3], head: [3, -8, 7],
      'clav.R': [-10, 0, 3], 'clav.L': [2, 0, -2],
      'arm.R': [-48, -4, 20], 'fore.R': [26, -58, 0], 'wrist.R': [0, 0, -6], 'hand.R': 'karate',
      'arm.L': [2, 10, 39], 'fore.L': [18, 16, 0], 'wrist.L': [4, 0, 12], 'hand.L': 'relaxed',
      'thigh.R': [6, -6, -3], 'knee.R': -6,
      'thigh.L': [2, -10, 3], 'knee.L': -10, 'foot.L': [2, 0, 6],
    }),
  },
  // the hug, "left arm high" (around the partner's upper back), right arm low (around the waist);
  // head turned to its own left past the partner's head, torso leaning in
  hug: {
    side: 'L',
    def: over('relaxed', {
      root: [3, -3, 0],
      spine: [0, 4, 6], neck: [-4, 14, 6], head: [-2, 20, 10],
      'clav.LR': [-12, 0, -4],
      'arm.L': [-82, -28, -14], 'fore.L': [-62, 10, 0], 'wrist.L': [0, 0, 6], 'hand.L': ['relaxed', 0.5],
      'arm.R': [-52, 12, 26], 'fore.R': [-74, 12, 0], 'wrist.R': [0, 0, 6], 'hand.R': ['relaxed', 0.5],
      'thigh.L': [12, -6, 3], 'knee.L': -12, 'foot.L': [2, 0, 4],
      'thigh.R': [-10, -4, -2], 'knee.R': -8, 'foot.R': [-4, 0, 4],
    }),
  },
  // the taller one: both arms high around the shoulders, bending over the partner
  hug_tall: {
    side: 'L',
    def: over('relaxed', {
      root: [2, -3, 0],
      spine: [-12, 4, 6], neck: [-12, 12, 6], head: [-10, 18, 10],
      'clav.LR': [-12, 0, -6],
      'arm.LR': [-86, -24, -8], 'fore.LR': [-64, 10, 0], 'wrist.LR': [0, 0, 6], 'hand.LR': ['relaxed', 0.5],
      'thigh.L': [14, -6, 4], 'knee.L': -18, 'foot.L': [2, 0, 4],
      'thigh.R': [-10, -4, -2], 'knee.R': -10, 'foot.R': [-4, 0, 4],
    }),
  },
  // the shorter one: both arms around the waist, cheek against the chest (head to its left)
  hug_short: {
    side: 'L',
    def: over('relaxed', {
      root: [3, -3, 0],
      spine: [0, 6, 6], neck: [-2, 22, 8], head: [4, 26, 12],
      'clav.LR': [-10, 0, -2],
      'arm.LR': [-58, 14, 24], 'fore.LR': [-76, 12, 0], 'wrist.LR': [0, 0, 6], 'hand.LR': ['relaxed', 0.5],
      'thigh.L': [12, -6, 3], 'knee.L': -12, 'foot.L': [2, 0, 4],
      'thigh.R': [-10, -4, -2], 'knee.R': -8, 'foot.R': [-4, 0, 4],
    }),
  },
  // hugging someone much shorter (a child): kneeling upright on both knees (the shins behind,
  // nothing in front for the child's feet), arms around the child's shoulders, head to the left
  hug_kneel: {
    side: 'L',
    def: over('kneel', {
      spine: [-4, 4, 6], neck: [-4, 14, 6], head: [-2, 20, 10],
      'clav.LR': [-12, 0, -4],
      'arm.L': [-82, -28, -14], 'fore.L': [-62, 10, 0], 'wrist.L': [0, 0, 6], 'hand.L': ['relaxed', 0.5],
      'arm.R': [-52, 12, 26], 'fore.R': [-74, 12, 0], 'wrist.R': [0, 0, 6], 'hand.R': ['relaxed', 0.5],
      'thigh.LR': [0, -6, 6], 'knee.LR': -96, 'foot.LR': [-40, 0, 0],
    }),
    floor: true,
  },
  // consoling: the partner is on the LEFT; weight on the left leg, torso and head turned and
  // tilted toward the partner, left hand going to the partner's shoulder
  console: {
    side: 'L',
    def: over('relaxed', {
      root: [0, 5, 9],
      spine: [-4, 12, 7], neck: [-8, 8, 6], head: [-10, 10, 11],
      'clav.L': [-6, 0, -6], 'clav.R': [0, 0, 6],
      'arm.L': [-42, -12, -6], 'fore.L': [-24, 8, 0], 'wrist.L': [0, 0, 4], 'hand.L': ['relaxed', 0.4],
      'arm.R': [3, 8, 41], 'fore.R': [28, 10, 0], 'wrist.R': [2, 0, 6], 'hand.R': 'relaxed',
      'thigh.L': [0, -4, -5], 'knee.L': -1,
      'thigh.R': [9, -12, 4], 'knee.R': -18, 'foot.R': [2, 0, 6],
    }),
  },
  // consoling someone low (seated on the floor, lying): down on the right knee, left foot planted
  console_kneel: {
    side: 'L',
    def: over('kneel_one', {
      spine: [-10, 10, 6], neck: [-8, 6, 6], head: [-8, 10, 10],
      'clav.L': [-6, 0, -4],
      'arm.L': [-48, -12, -4], 'fore.L': [-24, 8, 0], 'hand.L': ['relaxed', 0.4],
      'arm.R': [-20, 20, 34], 'fore.R': [-20, 16, 0], 'hand.R': 'relaxed',
    }),
    floor: true,
  },
  // grabbing the partner's arm with the LEFT hand: front foot toward the partner, the body
  // leaning back a little (pulling), the free hand half closed
  grab: {
    side: 'L',
    def: over('relaxed', {
      root: [5, 0, 10],
      spine: [6, 12, 2], neck: [-8, 4, 0], head: [-6, 8, 4],
      'clav.L': [-10, 0, 0], 'clav.R': [4, 0, 4],
      'arm.L': [-46, -4, 22], 'fore.L': [26, 20, 0], 'wrist.L': [0, 0, 4], 'hand.L': 'grip',
      'arm.R': [10, 12, 36], 'fore.R': [-6, 12, 0], 'hand.R': 'half',
      'thigh.L': [14, -6, 2], 'knee.L': -10, 'foot.L': [4, 0, 2],
      'thigh.R': [-10, -6, -3], 'knee.R': -6, 'foot.R': [-4, 0, 6],
    }),
  },
  // handing over: the RIGHT hand holds the object out toward the partner
  give: {
    side: 'R',
    def: over('relaxed', {
      root: [0, -3, 6],
      spine: [-5, 8, -4], neck: [-4, -4, 2], head: [-2, -6, 4],
      'clav.R': [-10, 0, 2],
      'arm.R': [-50, 10, 26], 'fore.R': [-14, -40, 0], 'wrist.R': [0, 0, -4],
      'arm.L': [2, 10, 39], 'fore.L': [18, 16, 0], 'wrist.L': [4, 0, 12], 'hand.L': 'relaxed',
      'thigh.R': [6, -6, -3], 'knee.R': -6,
      'thigh.L': [2, -10, 3], 'knee.L': -10, 'foot.L': [2, 0, 6],
    }),
  },
  // receiving with the RIGHT hand
  receive: {
    side: 'R',
    def: over('relaxed', {
      root: [0, -3, 5],
      spine: [-6, 7, -4], neck: [-6, -3, 2], head: [-6, -5, 4],
      'clav.R': [-8, 0, 2],
      'arm.R': [-44, 6, 26], 'fore.R': [-6, -50, 0], 'wrist.R': [0, 0, -2], 'hand.R': 'open',
      'arm.L': [2, 10, 39], 'fore.L': [18, 16, 0], 'wrist.L': [4, 0, 12], 'hand.L': 'relaxed',
    }),
  },
  // running after someone: the run of the library, leaning more, the LEFT arm reaching out
  chase: {
    side: 'L',
    def: over('run', {
      root: [-14, 0, -6],
      spine: [-8, 14, 0], neck: [16, -8, 0], head: [12, -6, 0],
      'clav.L': [-12, 0, -4],
      'arm.L': [-78, -6, 28], 'fore.L': [24, 10, 0], 'wrist.L': [0, 0, -8], 'hand.L': 'open',
    }),
  },
  // running away and looking back over the LEFT shoulder
  flee: {
    side: 'L',
    def: over('run', {
      root: [-8, 0, -4],
      spine: [-4, 30, 0], neck: [6, 30, 4], head: [2, 26, 8],
      'clav.L': [8, 0, 0],
    }),
  },
};

// the hug's legs: the one who hugs steps in (left foot forward toward the middle, between the
// other's feet, right foot back), the other one stands with the feet a little apart
const STEP_IN = { 'thigh.L': [16, -4, -6], 'knee.L': -10, 'foot.L': [2, 0, 2], 'thigh.R': [-9, -4, -1], 'knee.R': -6, 'foot.R': [-3, 0, 4] };
const OPEN = { 'thigh.LR': [2, -8, 7], 'knee.LR': -4, 'foot.LR': [2, 0, 6] };
for (const id of ['hug', 'hug_tall', 'hug_short']) {
  const g = GESTURE_DEFS[id];
  GESTURE_DEFS[id + '_open'] = { ...g, def: { ...g.def, ...OPEN } };
  // (the .LR keys of OPEN would add to the .L / .R ones of STEP_IN: the step-in variant drops them)
  const d = { ...g.def };
  for (const k of Object.keys(d)) if (/^(thigh|knee|foot|toes)\./.test(k)) delete d[k];
  g.def = { ...d, ...STEP_IN };
  const o = { ...g.def };
  for (const k of Object.keys(o)) if (/^(thigh|knee|foot|toes)\./.test(k)) delete o[k];
  GESTURE_DEFS[id + '_open'].def = { ...o, ...OPEN };
}

const compiled = new Map();
function pose(id) {
  let p = compiled.get(id);
  if (!p) { p = compilePoseDef(GESTURE_DEFS[id].def, 1.15); compiled.set(id, p); }
  return p;
}

/**
 * Applies gesture pose `id` to ch (one 'pose' event; contacts of ch released, as a new pose
 * does). opts: {side (the side wanted; the pose is mirrored when it differs from the pose's
 * own side), keepHands (fingers kept: a hand holding a prop)}. Feet dropped on the character's
 * floor (its placement height). Records nothing.
 */
export function applyGesturePose(ch, id, { side = null, keepHands = false } = {}) {
  const g = GESTURE_DEFS[id];
  if (!g) return false;
  const mirror = !!side && side !== g.side;
  if (ch.data) setSeatMark(ch, 0);
  const p = mirror ? mirrorPose(pose(id)) : pose(id);
  return applyPoseObject(ch, p, { ground: true, keepHands, shoes: !g.floor, collide: false });
}

/** Natural standing pose (library 'relaxed', as new characters stand), hands kept when holding. */
export function applyStanding(ch, { mirror = false, keepHands = false } = {}) {
  const pre = getPosePreset('relaxed');
  if (!pre) return false;
  if (ch.data) setSeatMark(ch, 0);
  return applyPoseObject(ch, pre.pose, { ground: true, mirror, keepHands, presetId: 'relaxed', collide: true });
}

/** The arm bones of one side back as in the character's ready pose (relaxed when none), hand relaxed. */
export function relaxArm(ch, side) {
  const id = presetMark(ch) || 'relaxed';
  const pre = getPosePreset(id) || getPosePreset('relaxed');
  if (!pre) return;
  const p = ch.data?.pose?.presetMirror ? mirrorPose(pre.pose) : pre.pose;
  for (const n of ['clavicle', 'shoulder01', 'upperarm01', 'upperarm02', 'lowerarm01', 'lowerarm02', 'wrist'].map((b) => `${b}.${side}`)) {
    const i = ch.model.boneIndex.get(n);
    if (i === undefined) continue;
    const a = p.bones?.[n];
    if (a) ch.poseQuat[i].set(a[0], a[1], a[2], a[3]).normalize(); else ch.poseQuat[i].identity();
  }
  applyHandPreset(ch, 'relaxed', side);
}

export { HAND_BONES };

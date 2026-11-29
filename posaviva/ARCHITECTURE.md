# PosaViva — architecture & module contract

Mobile app (Android APK, Galaxy S25 Ultra target) for comic artists: poseable 3D human
references (3 female + 3 male body types), multiple characters per scene, clothes with
pose-dependent wrinkles, hair, face expressions, lights, camera/perspective tools, props.
UI language: **Italian**. Tech: Vite + three.js 0.187 (WebGL2) inside an Android WebView.

```
posaviva/
  tools/build-assets.mjs   MakeHuman CC0 data -> web/public/assets/human.{json,bin}
  tools/shot.cjs           headless screenshot helper (Playwright + SwiftShader)
  web/src/main.js          boot: loads model, App, Shell, then each module's index.js
  web/src/app.js           App (renderer, scene, camera, OrbitControls, characters, selection, tap router, history, (de)serialize)
  web/src/core/HumanModel.js  immutable shared data (topology, presets, deltas, bones, weights, eyes)
  web/src/core/Character.js   one poseable human (shape, expression morphs, skeleton, pose, CPU skinning, attachments)
  web/src/render/materials.js material library with render styles
  web/src/ui/kit.js, icons.js, shell.js, styles.css   UI component kit + app shell
  web/src/body/bodyModule.js  "Corpo" tool (reference example of a module)
  web/src/<module>/index.js   feature modules: render, scene, io(ui), pose, face, clothing, hair, props
  android/                 WebView shell (loads web/dist from assets)
```

## Units & coordinates
Meters, Y up, character faces **+Z** in its own space; character's LEFT side is **+X** (bones `*.L`).
Ground is y = 0. Each character: `ch.root` (THREE.Group: placement on ground, rotation.y, scale) >
`ch.rig` (always identity) > bones + skinned meshes. "Rig space" = character-local space.

## HumanModel (`app.model`)
- `vertexCount` (19158 mesh vertices: body + helpers), `groups` = `['body','tights','skirt','hair','eyeL','eyeR','eyelashes','teethUpper','teethLower','tongue']`
- `faceV` Uint16 (4 per face, 4th = 0xffff for triangles) mesh-vertex indices; `faceRV` same in render-vertex indices; `faceGroup` Uint8; `faceCount`
- `groupFaces[g]` face index lists; `groupVertices[g]` Uint32Array of mesh vertices of group g
- `rv2v`, `rvUV` render vertex -> mesh vertex / uv (UV seams split)
- `skinIndex` Uint8 (4/vertex, index into `bones`), `skinWeight` Float32 (4/vertex) — also defined for helper vertices
- `bones` [{name,parent,head,tail,plane}] (86 bones, parent-first), `boneIndex` Map name->index
- `presets` [{id,label,sex}] ids: `f_slim f_normal f_curvy m_slim m_normal m_curvy`; `sliders`; `expressionUnits` (34 morph units, e.g. `mouth-open`, `eye-left-closure`, `eyebrows-left-up` …)

Bone names: `root spine05 spine04 spine03 spine02 spine01 neck01 neck02 neck03 head eye.L/R`,
per side (.L/.R): `clavicle shoulder01 upperarm01 upperarm02(twist) lowerarm01 lowerarm02(twist) wrist metacarpal1-4 finger1-1..finger5-3 (finger1 = thumb) pelvis upperleg01 upperleg02(twist) lowerleg01 lowerleg02(twist) foot toe1-1..toe5-1`.
Face bones are merged into `head` (expressions are morph targets). Eye bones only drive the eyeball meshes.

## Character (`app.characters[i]`, `app.selection.character`)
Events (`ch.addEventListener(type, fn)`): `shape` (rest geometry + skeleton rebuilt), `pose`, `expression`, `appearance`, `visibility`.
- Shape: `presetId`, `sex` ('F'|'M'), `setPreset(id)`, `sliders{}` + `setSlider(id,v)`/`setSliders({})`, `rebuildShape()`.
- Rest data (rig space, grounded): `shapePositions` (no expression), `restPositions` (with expression morphs), `restNormals` (per mesh vertex, Float32 NV*3).
- Skeleton: `bones` (THREE.Bone[]), `boneByName`, `restGlobal[i]` (Matrix4 rest frame in rig space: columns X,Y,Z axes, Y = along bone head->tail, X = normal of the MakeHuman rotation plane), `jointPositions` Map.
- Pose: `poseQuat[i]` = rotation in the bone's **rest-local frame** (bone.quaternion = restLocalQuat * poseQuat). `rootOffset` (Vector3, rig space). `setBoneRotation(name, quat, apply=true)`, `getBoneRotation(name)`, `applyPose()` (call after editing poseQuat directly; fires `pose`), `resetPose()`, `getPose()`/`setPose(obj, partial)` (`{bones:{name:[x,y,z,w]}, root:[x,y,z]}`), `dropToGround()`.
  Mirror convention: for symmetric frames, the mirrored rotation of q=(x,y,z,w) on the opposite side bone is (x,-y,-z,w).
- CPU skinning: `updateSkinMatrices()` -> Float32Array(16*NB) rig-space; `skinPositions(rest, skinIndex, skinWeight, out)`; `getSkinnedPositions()` (cached skinned body vertices, rig space). Convert to world with `ch.rig.matrixWorld`.
- Meshes: `ch.body` (SkinnedMesh, draw groups: 0 skin, 1 eyelashes, 2 teeth, 3 tongue), `ch.eyeMesh`.
- `setHiddenBodyFaces(Uint8Array(faceCount)|null)` hides covered skin faces (owned by the clothing module).
- Attachments: `addAttachment(skinnedMesh)` binds to the character skeleton (geometry in rig rest space, `skinIndex` values = indices into `ch.bones`) — `removeAttachment(mesh)`.
- Appearance: `appearance {skin, eyes, lips, hair?}` + `setAppearance(patch)` (fires `appearance`).
- Per-module persistent state: `ch.data.<module>` (plain JSON). Serialized with the character.

## App (`app`)
`app.scene`, `app.world` (characters & props parent), `app.camera` (PerspectiveCamera, filmGauge 35), `app.controls` (OrbitControls),
`app.renderer`, `app.canvas`, `app.ground`, `app.grid`, `app.defaultLights` (the scene module may remove/replace these),
`app.model`, `app.materials`, `app.shell`.
- Characters: `addCharacter({preset, name, position, rotationY, json})`, `removeCharacter(ch)`, `duplicateCharacter(ch)`, `select(ch, part=null)`; `app.selection = {character, part}`.
- Events on app: `characters`, `selection` {character, part}, `history` {canUndo, canRedo}, `loaded`, `ready`, `resize`, `tool` {id}.
- Rendering is **on demand**: call `app.invalidate()` after any visual change. `addRenderHook(fn(dt) -> keepAnimating)`, `addAfterRenderHook`. A module may set `app.renderOverride = (renderer, scene, camera) => {...}` (post-processing).
- Input: `app.addTapHandler(fn({ndc,event,x,y}) -> consumed, priority)` (100 temporary modes such as camera aim, 50 props, 10 pose picking, 0 fallback). Long press: `app.addHoldHandler(fn({ndc,event,x,y}) -> false | true | {move(e), end(e, cancelled)}, priority)` (480 ms; 100 modes, 60 characters, 50 objects, 0 empty space; a returned session owns the pointer until release, orbit off), `app.holdActive`; context menus at the finger with `kit.stageMenu(items, {x, y, title, subtitle, body, width, onClose})` (see "Phase A"). Drags: listen to pointer events on `app.canvas` yourself and set `app.controls.enabled = false` while dragging a handle; restore after. `app.pushBackHandler(fn)` for Android back.
- Undo: call `app.commit(label)` when an interaction ENDS (slider change/release, drag end, preset applied). Undo/redo restores via `app.deserialize` (in place for existing characters).
  An operation made of several module actions that must be ONE undo step runs inside `await app.history.batch(label, async () => {...})` (alias `app.batch`); see "History batches" below.
- Modules: `create(app, shell)` returns an object with optional hooks: `onCharacterAdded(ch, opts)`, `onCharacterRemoved(ch)`, `deserializeCharacter(ch)` (rebuild from `ch.data.<module>` after load/undo — must be idempotent and cheap when nothing changed), `serializeScene()` / `deserializeScene(obj)` (scene-level state: lights, camera, props, style …).

## Materials (`render/materials.js`)
`materials.apply(mesh, spec | spec[])` assigns & tracks; `materials.release(mesh)`; `materials.setStyle('realistic'|'clay'|'toon'|'lines')`.
spec = `{kind, color, map?, normalMap?, normalScale?, roughness?, metalness?, sheen?, side?, transparent?, alphaTest?, vertexColors?}`;
kinds: `skin eye lashes teeth tongue cloth hair prop ground`. Never create raw materials for character/garment/hair/prop meshes — always go through `materials.apply` so render styles work everywhere. Specs are cached: reuse identical specs.

## UI (`ui/kit.js`, `ui/shell.js`)
`shell.registerTool({id, label, icon, group, order, title?, build(container, app) -> {onShow?, onHide?}})`.
Groups (toolbar buttons): `people` Personaggi, `pose` Posa, `direction` Regia, `look` Aspetto, `scene` Scena, `camera` Camera, `style` Stile — a group with several tools shows sub-tabs. With seven groups or more the toolbar gets `.many` (smaller type and pill on phones; the rail of a phone in landscape shares its height, no scrolling at 412 px).
`shell.openTool(id)`, `shell.closePanel()`, `shell.activeToolId`, `shell.hint(text, ms)`, `shell.overlay` (absolutely positioned layer above the canvas for 2D overlays/HUDs), `shell.topLeft` / `shell.topRight` (top bar slots).
Kit: `h, section, row, slider, toggle, segmented, button, swatches, cardGrid, chips, toast, haptic, icon` (see kit.js for options). Italian labels. Touch first: min 40px targets.

## Android bridge (when running in the APK)
`window.AndroidBridge.saveImage(base64Png, name)`, `saveTextFile(text, name, mime)`, `shareImage(base64Png, name)`, `vibrate(ms)`, `getDeviceInfo()`;
`window.__onAndroidBack` (set by the shell), CSS vars `--safe-top/right/bottom/left`, `window.__onInsets`.
Always feature-detect (`window.AndroidBridge?.x`) and provide a browser fallback.

## Dev
`cd posaviva/web && npx vite --port <yourPort>`; screenshots: `NODE_PATH=$(npm root -g) node posaviva/tools/shot.cjs out.png "<js to eval>" [w] [h]` with `URL=http://localhost:<port>/?only=...`.
`window.__pv = {app, shell, THREE, model, materials}` for debugging.
Performance target: 60 fps with 3 fully dressed characters on a Galaxy S25 Ultra; avoid per-frame allocations; heavy work only when state changes (throttle to animation frames).
Assets license: MakeHuman base mesh/targets/rig/eyes are CC0 1.0. Do not copy MakeHuman program code (AGPL); everything else is original.

## Module public APIs (as implemented)

### scene (luci, camera, guide prospettiche)

Runtime objects set by create():
- app.lightRig === app.sceneTools.lights (LightRig, lights.js). Members: state / getState() / setState(json); applyPreset(id: 'studio'|'rembrandt'|'backlight'|'top'|'horror'|'sunset'|'night'|'flat'); addLight(type 'sun'|'spot'|'point') -> id; removeLight(id); set(id, patch, {live}); setAmbient(patch, {live}); endLive(label) (commits); select(id); selected; lights; aimAtSubject(); subjectCenter(out); setHandlesPref(bool); setHandlesWanted(bool); setShadowQuality(maxMapSize) (an upper bound the render quality preset should call); markWorldDirty(); group (=== app.defaultLights now); hemi; handleGroup (userData.isHelper=true). Event 'change' {what:'state'|'change'|'live'|'select'|'handles'}. Every light created by the rig has light.userData.pvManagedShadow = true.
- app.sceneTools.camera (CameraRig, cameraRig.js). Members: focal; roll; keepFraming; views; setFocal(mm, {keepFraming, animate, commit}); setRoll(deg, {commit}); frameSubject({animate, commit}); quickAngle('eye'|'low'|'high'|'top'|'front'|'threeq'|'side'|'back'); startAim() / cancelAim() / aiming; aimAt(Vector3); raycastScene(ndc) -> hit (meshes in app.world + ground); saveView(i) / restoreView(i) / deleteView(i) / applyView(v, {animate, commit}); currentView(); commit(label) (bumps crev and calls app.commit); animating. Events 'change' ({live} during animations), 'aim' {active}, 'aimed' {point}, 'views'. Constants exported: FOCAL_MIN/MAX, FOCAL_CHIPS, DEFAULT_FOCAL, QUICK_ANGLES, CAMERA_FLOOR, MAX_VIEWS.
- app.sceneTools.guides (PerspectiveGuides, guides.js). Members: state / set(patch) / getState() / setState(); drawTo(ctx, W, H, pxScale) draws the guides for the current camera into any 2D context (for exports); frameRect(W, H) and getFrameRectNormalized() give the comic-panel crop rect (normalized 0..1) or null; info {vps:[{label,x,y,finite,onScreen}], horizon:{a,b,c,angle}, frame} in CSS px; alignToCharacter(); alignToView(); canvas. Events 'change', 'drawn'. Exported: FRAME_RATIOS, GUIDE_COLORS, defaultGuides().
- Module exports usable by others: LIGHT_PRESETS (lightPresets.js); kelvinToSRGB / kelvinToHex / setColorFromKelvin / kelvinGradientCSS (color.js); characterBounds / characterCenter / characterEyes / characterYaw / worldBounds (bounds.js, cheap skeleton-based bounds).
- Scene JSON: app.serialize().scene.scene = {v:1, lights:{preset, ambient, lights:[...], handles}, camera:{p,t,f,r,keep,crev,views:[{p,t,f,r,thumb}|null x6]}, guides:{visible, mode, horizon, yaw, density, color, opacity, thirds, frame, mask, gridSync}}.
- Conventions: objects with userData.isHelper === true (the 'pvLightHandles' group) are editor helpers and must not appear in exports. The module sets renderer.shadowMap.type = PCFShadowMap and patches THREE.ShaderChunk.shadowmap_pars_fragment once (smooth grid PCF).

### render (stili, inchiostro, cattura)

**Capture**
- `app.capture({scale = 2, transparent, width, height}) -> Promise<HTMLCanvasElement>` (2D canvas, straight alpha).
  - Default size is the canvas CSS size × `scale`. With only `width` or only `height`, the view's aspect is kept. With both, the camera aspect is changed temporarily and the vertical field of view is preserved.
  - Output is capped at 8192 px per side and 36 Mpx.
  - If `transparent` is omitted, it defaults to true when the background is "Trasparente". Transparent output hides background and grid; the floor keeps only received shadows (or is hidden in the lines style or with shadows off).
  - Helper objects are hidden in captures unless `userData.export === true`. DOM overlays are never included.

**Module object** (`app.modules.render`)
- `getSettings()` returns the scene-level settings: `{style, outline:{realistic,clay,toon,lines}, inkWidth (CSS px), inkColor, crease (0..1), bg:{type:'solid'|'gradient'|'transparent', color, top, bottom}, ground, grid, shadows, ao, aoIntensity, exposure}`.
- `set(patch, {commit?: label})` merges nested objects and records an undo step when `commit` is given.
- `setStyle(id) -> Promise`.
- `setQuality('alta'|'media'|'bassa')`, `setPref('dynamic'|'fps', bool)`; `quality` and `prefs` getters (device preferences, kept in localStorage, not in the scene).
- `capture` (same as `app.capture`); `pipeline`, `perf`, `materials`, `STYLES`.
- Hooks `serializeScene()` / `deserializeScene(obj)`.

**Events on app**
- `'renderstyle' {settings}` after any style setting change.
- `'capture' {phase: 'before'|'after', transparent}` around a capture.

**Materials** (`render/materials.js`)
- Existing API unchanged (`apply`, `release`, `setStyle`, `setTexture`, `STYLES`, `factories`).
- Added `isTracked(obj)` and `kindOf(obj)`, and a `'refresh'` event after materials are reassigned.
- `kind: 'eye'` alpha-tests the transparent cornea and tints the iris with `spec.color`.
- Optional `spec.opacity`; `spec.side` may also be 'front' / 'back' / 'double'; props accept `sheen`.
- Textures used: `textures.eye`, `textures.skinDetail` (main.js loads both).

**Conventions for other modules**
- Every mesh not managed by `materials.apply` is treated as a UI helper: drawn above the ink, never outlined, hidden in captures unless `userData.export === true`.
- Garment meshes (`kind: 'cloth'`) automatically get fold lines from normal maps or geometric folds.
- Meshes with `userData.isGround` or `kind: 'ground'` are never outlined.
- Shadow quality cap goes through `app.lightRig.setShadowQuality(size)` when present (called at start and on the 'ready' event); unmanaged lights are only capped, never raised.

### props (oggetti di scena)

Module entry `web/src/props/index.js`:
- `create(app, shell)` returns the module hooks: onCharacterAdded, onCharacterRemoved, serializeScene, deserializeScene.
- It also re-exports `PROP_TYPES` and `CATEGORIES`.

**`app.props` (PropManager, an EventDispatcher)**

Methods:
- `add(typeId, {near: character, select = true})` → Prop. A hand prop goes into a free hand of `near`.
- `remove(prop)`, `duplicate(prop)`, `clear()`
- `select(prop|null)`; `selected` property.
- `attach(prop, ch, 'L'|'R', {pose = true})`: puts a prop in a hand. `pose` closes the fingers around it.
- `detach(prop, {ground = false})`: releases it, keeping where it is in the world.
- `closeHand(prop)`
- `freeHand(ch)` → 'R' | 'L' | null; `heldBy(ch, side)`
- `ground(prop, {straighten})` → the prop it landed on, or null for the floor.
- `straighten(prop)`
- Setters: `setYaw`, `setTilt`, `setHeight`, `moveTo`, `setScale`, `setParams`, `setColor`, `setGrip`.
- `pick(ndc, {occlusion = true})` → {prop, point, distance} | null. A character's body in front of the prop blocks the pick.
- `serialize()` / `deserialize(obj)`

Properties:
- `props`: Prop[]
- `meshes`: cached array of every prop mesh. Each mesh has `userData.prop` (the Prop) and `userData.role`; the prop's root group also has `userData.prop`. Useful for raycasts, e.g. camera aim.
- `gizmo`: snap setting (`setSnap`) and the last drawn handle positions.

Events:
- 'list': props added or removed.
- 'select' {prop}
- 'change' {prop}

**Prop**
- Fields: id, type (catalog entry), params, color, scale, hold ({ch, characterId, side} | null), grip ({slide, twist, flip}), root (Group), meshes.
- Methods: `worldBox(box)`, `worldMinY()`, `toJSON()`.

**Helpers in grip.js**
- `fistFrame(ch, side)` → Matrix4 in wrist-bone space.
  - Origin: centre of a closed fist.
  - +Y: handle axis, exiting on the thumb side.
  - +Z: knuckle direction.
  - +X: out of the palm.
- `wrapHand(ch, side, radiusMeters, {base, thumb})`: closes a hand around any cylinder radius.

**Other**
- Tap handler registered at priority 50; it returns false when no prop is hit.
- An Android back handler is pushed only while a prop is being edited.
- The gizmo is a 2D canvas, `canvas.pv-pr-gizmo`, inside `shell.overlay`. It is never exported in PNG captures.

### ui / io (shell, personaggi, scene, export)

KIT (ui/kit.js). Unchanged: h, section, row, slider, toggle, segmented, button, swatches, cardGrid, chips, icon, plus:
- toast(message, ms=2200 | {ms, kind: 'ok'|'error'|'warning'|'info', icon, action: {label, onClick}}) -> element
- haptic(ms | 'tick'|'light'|'medium'|'heavy'|'success'|'warning'|'error') — respects the Vibrazione setting
New:
- setHapticsEnabled(bool), hapticsEnabled()
- iconButton({icon, title, onClick, variant, active, size}) -> button with .setActive / .setDisabled / .setIcon
- modal({title, subtitle, icon, body, actions: [{label, value, variant, icon, onClick -> false keeps it open}], kind: 'dialog'|'sheet', dismissable, className, onClose}) -> {el, card, body, close(v), result: Promise}
- confirmDialog(text, {title, okLabel, cancelLabel, danger, icon}) -> Promise<boolean>
- promptDialog(label, value, {title, okLabel, placeholder, maxLength}) -> Promise<string|null>
- sheetMenu(items: [{id, label, icon, hint, danger, disabled, checked, onClick} | {separator} | {header}], {title, anchor}) -> Promise<id|null>
- hasOpenLayer(), closeTopLayer() — dialogs and menus close first on Android back
Button variant 'danger-solid' added. New icons: filePlus, file, fileCode, upload, edit, female, male, sparkle, help, vibrate, globe, gauge, bookOpen, checkCircle, warning, clock, tap, pinch, orbit, library, heart, arrowLeft, crop, transparent, storage, user, userPlus, swap.

SHELL (ui/shell.js). Same constructor and same members (registerTool, openTool, closePanel, activeToolId, hint, overlay, topLeft, topRight, panel, panelBody, toolbar, canvasHost, TOOL_GROUPS). Shell now extends EventTarget. Added:
- shell.mode: 'sheet' | 'side'
- shell.panelOpen
- shell.sheetSnap, shell.setSheetSnap('peek'|'half'|'full'), shell.snapHeights()
- shell.getViewInsets() -> {top, right, bottom, left}: CSS px of the canvas covered by opaque UI
- shell.safeInsets() -> px
- shell 'layout' event {live, insets}; app event 'uilayout' {insets, live}
- CSS vars on <html>: --cover-top/right/bottom/left, --pv-free-cx
- openTool now catches exceptions thrown by a tool's build/onShow and logs them.

UI MODULE (app.modules.ui):
- scenes (SceneManager): list(), get(id), save({name, asNew}), open(id), load(json, {id, name, clean}), newScene(), rename, duplicate, remove, removeAll, exportText(), parseFile(text, name), dirty, current {id, name}, flushAutosave(); fires 'change' and 'autosave-error'
- exporter: capture({scale, width, height, transparent}) -> canvas, thumbnail(), crop(canvas, rect), saveImage(canvas, name), shareImage(canvas, name), saveText(text, name, mime), pickTextFile()
- viewOffset: cur {s, ox, oy}, active, suspend(), resume(), without(fn), setEnabled(b), holdSelection(ms), refreshAfter(ms)
- settings: get/set of haptics, tips, quality, tipsSeen, exportScale/Transparent/Crop; fires 'change'
- thumbs: get/peek(presetId, {w, h, region: 'full'|'bust', color}) -> data-URL body-shape thumbnails
- people: open({add}), add(presetId), frame(ch, {commit}), toggleHidden, rename, duplicate, remove, freeSpot(), MAX 8
- openPeople({add}), addCharacter(presetId), saveScene(), newScene(), openScenes(), openExport({share}), exportSceneFile(), importSceneFile(), openSettings(), openInfo(), showOnboarding(), tip(groupId)

PERSISTENCE AND URL FLAGS:
- Per-character state: ch.data.ui.hidden (character is hidden = ch.root.visible false; a 'visibility' event is dispatched on change).
- localStorage keys: posaviva.scenes, posaviva.autosave, posaviva.settings, posaviva.onboarded ('1'), posaviva.ui.sheet.
- URL flag ?tour=1 forces the onboarding and tips, which are otherwise skipped when navigator.webdriver is true.
- Renaming a character dispatches app 'characters'.

### pose (posa interattiva, IK, mani)

app.posing (set in create()):
- controls: ControlSet — list[], get(id), forBone(boneIndex), fingerId(finger 1..5, seg 0..3, side). Control ids (= app.selection.part values): 'pelvis','abdomen','chest','neck','head'; per side '.L'/'.R': 'shoulder','arm','forearm','hand','thigh','shin','foot','toes'; fingers 'f{n}{j}.S' with n 1..5 (1 = thumb) and j 0..3 (0 = metacarpal, not for the thumb; 1 = base, 2 = media, 3 = punta), e.g. 'f21.R' = right index finger base. Each control: {id, label (Italian), side, pivot, own[], axes:[{key, label, min, max (radians, anatomical/display space), extra, hinge, drives}], mirrorId}.
- rig: PoseRig — read(ch, ctrl, k) / readDisplay / write(ch, ctrl, k, rad, clamp=true) -> shared {value, clamped} / limitsOf / offset / euler / setEuler / snapshot / project / rotateWorld / setWorldQuat / axisWorld / worldPos / worldQuat / pointOnBone / refreshBone / refreshControl / resetControl / mirrorControl. Call ch.applyPose() after writes.
- ik: IKSolver — solveLimb(ch, chains['hand.L'|'hand.R'|'foot.L'|'foot.R'], targetWorld, endQuat?), aimHead(ch, target, snapNeck, snapHead), movePelvis(ch, rigOffset, pins), pin(ch, side), solvePinned(ch, pin), effectorPoint(ch, id).
- state (getter copy: {mode:'rotate'|'ik'|'move', limits, pinFeet, showJoints}); setMode(m); setPref(key, value).
- selectPart(ch, id); getAngle(ch, id, axisKey) -> degrees (display/anatomical space); setAngle(ch, id, axisKey, deg, commit=false); pick(ndc) -> {character, point, bone, control} | null.
- Operations: resetPart(ch, ctrl), mirrorPart(ch, ctrl), mirrorPose(ch), resetPose(ch), copyPose(src, dst), dropToGround(ch) — each applies the pose and records an undo step.
- gizmo: read-only overlay state (screen positions of rings, effectors, dots, ground ring), useful for tests.
Events dispatched: {type:'placement'} on the Character and {type:'placement', character} on app while a character is moved or turned in Sposta mode; one 'pose' event on the character when a placement drag ends.
Module exports: controls.js {ControlSet, AXIS_COLORS, FINGER_NAMES, toDeg, toRad}; rig.js {PoseRig}; ik.js {IKSolver}; picking.js {Picker}; highlight.js {Highlight}; thumbs.js {ThumbRenderer, getThumbRenderer(app) -> render(preset, sex), renderHand(preset, sex), cached(), persist()}; gizmo.js {PoseGizmo, wrapAngle}.
Tools registered: 'pose' (group pose, order 10), 'poselib' (order 15), 'hands' (order 20). Tap handler priority 10. Android back handler: deselects the part while a posing tool is active.
localStorage keys: 'posaviva.pose.prefs', 'posaviva.pose.thumbs.v1'.

### pose/library.js (pose e mani pronte)

Exports of web/src/pose/library.js (the existing contract is unchanged, plus new extras):
- POSE_CATEGORIES: [{id, label}] with ids stand, action, fight, sit, floor, gesture (In piedi, Azione, Combattimento, Seduti, A terra, Gesti).
- POSE_PRESETS: [{id, label, category, pose:{bones:{name:[x,y,z,w]}, root:[x,y,z]}, ground:boolean, air?:number, touch?:{L|R:[vertex, standoff]}}]. There are 48 entries. 'air' is meters above the floor after the drop (jump 0.35, jump_arms_up 0.4, fall 0.5). 'touch' holds the hand-on-body points described below.
- HAND_PRESETS: [{id, label, bones:{'finger1-1':[x,y,z,w], ...}}], left hand, bone names without side suffix. There are 22 entries, and each one sets all 19 finger and metacarpal bones. Ids: relaxed, open, spread, half, fist, wave, karate, claw, point, peace, thumbs_up, ok, horns, finger_gun, count1, count2, count3, grip, pinch, hold, cup, phone.
- PRESERVED_BONES: ['eye.L','eye.R'].
- HAND_BONES: the 19 hand bone names without suffix.
- HIP_REF = 0.872: the f_normal root height used to scale root offsets.
- applyPosePreset(ch, id, {mirror=false, keepHands=false}) -> boolean. Fires exactly one 'pose' event. It does not record undo: the caller calls app.commit.
  1. Resets every bone except the eyes (and, with keepHands, except the fingers), sets the pose and scales the root offset.
  2. Moves the hands back onto their recorded body points.
  3. Drops the body to the floor unless ground is false, then adds 'air'.
- applyPoseObject(ch, pose, {ground=true, air=0, mirror=false, keepHands=false, touch=null}): applies any pose in the contract format with the same logic, e.g. for user-saved poses.
- applyHandPreset(ch, id, side='L'|'R'|'both', amount=1): blends from the open rest hand to the preset (0..1), then calls ch.applyPose().
- mirrorPose(pose): swaps .L and .R, maps (x,y,z,w) to (x,-y,-z,w) and negates root x.
- getPosePreset(id), getHandPreset(id).
- compilePoseDef(def): turns one entry written in the poses.js format into {bones, root}.
- measureTouch(ch, side, boneRegex?) -> [vertex, distance, bone]: finds the nearest body point to a hand, used to fill in 'touch' data.
No app.* methods and no events are added.

### face (viso, occhi, sguardo)

Module entry: web/src/face/index.js exports create(app, shell) (hooks onCharacterAdded, onCharacterRemoved, deserializeCharacter), DEFAULT_FACE, DEFAULT_HAIR, faceState(ch) (fills ch.data.face defaults).

app.face (FaceController, added at runtime):
- state(ch?) -> ch.data.face = {preset, intensity, fine:{id:v}, mirror, gaze:[gx,gy], lookAtCamera, lookAt:[x,y,z]|null, brows, lashes}
- setPreset(ch, id, commit=true); setIntensity(ch, v, commit); setFine(ch, id, v, commit); resetFine(ch); toggleMirror(ch); resetExpression(ch); applyExpression(ch, now); flushExpression(ch)
- setGaze(ch, gx, gy, commit) (gx>0 = character's left, gy>0 = up, both -1..1); commitGaze(ch); setLookAtCamera(ch, bool); setLookAtPoint(ch, Vector3|[x,y,z]|null)
- setBrows(ch, 'thin'|'natural'|'thick'|'arched'|'straight'|'none'); setLashes(ch, bool)
- rigs (Map ch -> FaceRig with .lashes.mesh / .brows.mesh), eyeTexture (shared CanvasTexture)
App event: 'facechange' {character, what: 'expression'|'gaze'|'brows'|'lashes'}.

Reusable exports:
- expressions.js: PRESETS, PRESET_BY_ID, FINE_GROUPS, FINE_BY_ID, composeExpression(st), mirrorUnit(u), isAsymmetric(id), sameWeights(a,b)
- brows.js: BROW_STYLES, BROW_BY_ID
- gaze.js: gazeQuat(yaw,pitch), aimHeadLocal(ch,T), freeTarget(ch,gx,gy), headWorldMatrix(ch), worldToHead(ch,p), eyesWorld(ch), currentPad(ch), YAW_MAX, PITCH_MAX
- faceIcons.js: faceIconSVG(id), faceIconURL(id)
- eyeTexture.js: createEyeTexture(centers,size), rng(seed), IRIS_UV, PUPIL_UV
- landmarks.js: faceLandmarks(model,ch) (eyelash guide grids, brow triangles, eye UV centres), boneRestPos(ch,name)

Meshes added per character through ch.addAttachment: 'face:lashes' (kind 'lashes') and 'face:brows' (kind 'hair', vertexColors). Both have userData.faceModule set and userData.pickable = false, and cast no shadows.

Hair colour: brows and lashes follow ch.appearance.hair; the hair module only needs ch.setAppearance({hair: '#rrggbb'}).

Eye bones eye.L / eye.R are owned by this module; the pose module already preserves them in its presets.

### clothing (vestiti e pieghe)

Module object (returned by create(app, shell)) and the same API on `app.clothing`:
- `wear(ch, id, patch?)`: wears garment `id`, replacing what is in its slot. A dress removes top and bottom, and the reverse. `patch` = `{color, fit, wrinkles}`. Returns the item.
- `takeOff(ch, id)`, `update(ch, id, {color?, fit? 0..1, wrinkles? 0..2})`.
- `setItems(ch, items | ids)` replaces the whole outfit; `items(ch)` returns a copy.
- `setIntensity(k)` sets the global "Pieghe" 0..2; `intensity` (getter).
- `whenIdle()` resolves when no garment build is pending (used by tests, and useful before thumbnails or exports).
- `catalog`: `{GARMENTS, CATEGORIES, STYLES, OUTFITS}`. Garment ids: tshirt, tank, longsleeve, sweatshirt, trackjacket, shirt, blazer, sporttop (women only), jeans, trousers, sweatpants, cargo, shorts, leggings, miniskirt, pencilskirt, flaredskirt, dress, sneakers, dressshoes, boots, socks, underwear.
- `manager` (`ClothingManager`, a three.js EventDispatcher). Events: `'change'` `{character}` after any outfit change; `'built'` `{character}` when its build queue drains; `'intensity'`.
- Hooks: `onCharacterAdded`, `onCharacterRemoved`, `deserializeCharacter` (cheap when nothing changed), `serializeScene()` → `{wrinkles}`, `deserializeScene`.

Per-character state: `ch.data.clothing = {items: [{id, color, fit, wrinkles}]}`.

Garment meshes are attachments named `'garment:<id>'`, with `userData.clothing = true` and `userData.garment = id`. Materials use kind `'cloth'`; groups are main fabric, trim/rib and hardware/sole (kind `'prop'`). The module owns `ch.setHiddenBodyFaces`, and other modules should not call it on scene characters.

**Fit settings (round 5, `clothing/catalog.js`, per garment `fit`):**
- `ease` `[at Vestibilità 0, at 1]` and `easeMid` (ease at Vestibilità 0.5: the five steps Aderente / Slim / Normale / Comodo / Largo follow a curve, not a straight line).
- `easeMap(coords, i, P0, bi, t)`: per-vertex ease multiplier by body region (e.g. `topEase`, `trouserEase`: skinny / slim / straight / relaxed / wide legs; tops from fitted to oversize).
- `contact` (default 0.75): share of the ease removed where the body surface faces up (shoulders, top of the bust and buttocks), so the fabric rests there and falls straight below the bust, belly and buttocks.
- `sleeve` and `leg` blocks `{loose, slope, slopeUpper, bridgeSlope}`: looseness and taper of tubes; `wSmoothMin`, `loopSmooth`: smoothing of skin weights / hem and cuff loops.
- `app.clothing.manager.budget`: garment build time allowed per frame (ms); tests may raise it.
- Shoes and socks are drawn front faces only. Trousers, skirts and dresses stay over the underwear while posing; a top lying on another garment takes that garment's skin weights where they touch; bra straps and edge details count as occupied space for the next layer up.
- The Vestibilità slider of the clothes panel follows `app.clothing.update(ch, id, {fit})` calls made from code.

**Round 6: fit, edges, wrinkles, fabric (`clothing/*`, `render/materials.js`):**
- Fit fields (catalog header documents them): `hull`, `bridgeSlope`, `membrane` (2-D front/back membrane over bust, belly, shoulder blades; `tension` = sag) and `seatBridge` (trousers span the gluteal cleft and the groin V) accept a number or `[at Vestibilità 0, at 1]`; `bumpSigma`; `leg.sexShift {F: dt}` (women's cuts a step slimmer). Helpers in catalog.js: `TOP_HEM`/`BAND_HEM` (tops end at T 1.1 / 1.05), `ribHemT(sex, t)` (women's rib hems at least T 0.62), `STRAP_INSET`/`strapNeck`, `shoeHem`, `FEET`, `jacketEase`, `tuckedEase`, `fadeAbove`, `BLAZER_FRONT`. Masks are called `mask(kit, sex, opts)`.
- Garment fields: `hemLift` (m, tops rise with raised arms), `replacesBra` (sporttop: the underwear geoKey gets `|nobra`, no cups or straps), `foldFade` (also scales the fold room left for the next layer). The shirt is always tucked (hem T 1.25, `edges.hem: {type:'none'}`); the blazer hem sits at T 0.3, above the crotch.
- `GarmentRuntime.update` order: wrinkles → hem lift (`_liftPass`) → layer → leg → seat (`_seatPass`) → floor → `write()` → fold cavity. The seat pass (bottoms, skirts, hems of tops, covered underwear via `updateSeat`, positions only) poses with dual quaternions when *Deformazione morbida* is on, clamps to the back-of-thigh line plus each garment's own height (layers keep their order) and is cached while thighs and pelvis do not move. Offsets live in rest space (`s3`, `liftY`); `seatClamp` is set by the manager (underwear is pressed only under a bottom or a dress). `write(normals = true)`.
- `skirtCoverage(topo, bi, draft, hidden)`: body faces inside a skirt are hidden (except near the hem). Leg colliders: 3 capsules per leg.
- Edges: collars and lapels are one closed, outward-facing piece (`collarExtras` spec `roll`, `smooth`; flap points parented to the garment vertex under them). Rolled hems ride their edge vertex (turn-up ≤ `HEM_TURN_MAX` 7 mm). Band, waistband, cuff and sole borders are iso-line splits (`garment.js bandSplit`, `soleSplit`; a draft may give `triGroups(vs)` = `g0 | g1<<2 | diag<<4` for per-triangle groups). Inherited skin weights of a layer over another are low-passed (`smoothSkinWeights`, 3 passes) so hems do not shear into teeth. Hardware: `blazerButtons: {open, buttonGap, edgeX}` (notched lapels, two buttons, front edge, cutaway), `sleeveButtons: n`, `placket: width` (shirt). Necklines meet the shoulder rise in a smooth max (`NECK_ROUND`).
- Wrinkles: strain folds are bounded by the slack (`pvCap`: 9 mm + 1.3 × inward room, per fabric), `LIFT_CAP` 0.25, `foldGain(t)` (less gain on close fits), default spread 2. Joint crease folds (`wrinkles.js creaseSetup`): each frame reads bend angle/direction of shoulder, elbow, hip and knee (bones `shoulder01, upperarm01/02, lowerarm01, pelvis, upperleg01/02, lowerleg01` .L/.R) and draws half-lock fans on the inner side of the bend, plus armpit and crotch-to-knee tension ridges; depth/wavelength from `FOLD_FABRIC` (rib, micro, leather, sneaker: none), catalog `wrinkle.k`, `wlArm`/`wlLeg`, `kt`. Arm/leg `rings` static folds go to a separate field that eases off as the elbow/knee bends (`staticFolds(..., ringOut)`), and rings are irregular.
- Fabric: detail atlas on uv1 per garment (`atlas` field: body coordinate ranges per panel, shelf-packed at ~1 mm/texel, `atlasLayout`, `atlasUV(layout, r, theta, coord, out, o)`; panels follow tailoring lines, `legCut`/`armCut`), uploaded with `flipY = false`, encoding R tone, G thread, B relief height (bump in the shader). Drawings per garment in `fabrics.js` (`detailMap(def)`, `debugAtlas`); 1024² for main garments, 512² for shoes, socks, underwear. Fabric character maps (256 px, uv0, `fabricChar`, `fabricScale`) are generated in idle slices after boot (`whenFabricsReady`, `onFabricUpdate`; `manager.whenIdle()` waits for them). Per-fabric BRDF in `FABRICS` (sheen, specular, `calf` with clearcoat for dress shoes). Catalog `stitch {hem, top}` = `[d1, d2, width, stitch length]` draws stitch lines along the real edges (attribute `pvEdge`: distance to the boundary, top-edge flag); `thread`, `trimFabric`, `detailSize`. Fold cavity (attribute `pvCav`, `GarmentRuntime._cavityPass`, Laplacian of the fold displacement) darkens valleys independent of the light; at most every 45 ms while dragging, then once 60 ms after the last change (`runtime.onCavity` redraws). Skipped on shoes, socks, underwear.
- Cloth material spec (`kind 'cloth'`): `map` (atlas), `fabricMap`, `fabricK`, `weaveTone`, `relief`, `thread`, `hem`, `hemTop`, `cavity`, `sheenRough`, `specular`, `sheenTint`, `clearcoat`; the `pv-cloth` hook is added only when the spec has `map`, `fabricMap`, `hem` or `cavity`. Clay shows relief only, toon tone + thread + cavity cel band, lines unchanged. The hook fetches the detail texel and the weave texel once each (the relief bump and three's normal chunk reuse them).
- Hem lift moves every fine vertex of a top below the armpits except the sleeves (limbs 1/2): side hem vertices with thigh coordinates are lifted too. Blazer flap pockets sit at T 1.4, clear of the front cutaway.
- Cost (integration A/B, SwiftShader, same machine): default-budget builds +2% CPU over 12 outfits (noise level), per-pose update unchanged except seated poses (+1..7 ms once per pose change, seat pass), fold cavity 0.2..1 ms per pose change; garment textures per outfit about -35% (e.g. 28 MB -> 18 MB with mips: shoes, socks, underwear at 512², plus 256² fabric maps).

### hair (capelli e barba)

Module entry: hair/index.js exports create(app, shell). Module hooks: onCharacterAdded(ch) assigns default state if missing; onCharacterRemoved(ch); deserializeCharacter(ch) is idempotent and cheap. There is no scene-level state, so no serializeScene/deserializeScene.

app.hair = {
  rigs: Map<Character, HairRig>,
  styles: STYLES  // [{id, label, part, length, volume, bangs?, material?}]
                  // ids: nessuno rasato corti_classici corti_spettinati undercut pompadour caschetto lunghi_lisci lunghi_mossi ricci afro coda chignon treccia codini cresta raccolti
  beards: BEARDS  // [{id, label}], ids: nessuna corta piena pizzetto baffi
  getState(ch)    // returns a copy of ch.data.hair
  setStyle(ch, patch, commit = 'capelli')  // patch: any of {style, color, length 0..1, volume 0..1, parting 'left'|'center'|'right', bangs, beard}
                                           // normalizes the state, applies color and appearance; commit=false skips the undo step
}

App event 'hairchange' {character} fires on every hair edit.

Per-character state: ch.data.hair = {style, color '#rrggbb', length, volume, parting, bangs, beard}. The hair color is mirrored into ch.appearance.hair (the face module already reads it for brows and lashes).

Meshes are character attachments: 'hair' (SkinnedMesh; cap uses skin weights, clumps are rigid on the head bone) and 'beard' (SkinnedMesh with skin weights). Both have userData.pickable = false and userData.hairModule = true, cast and receive shadows, and use materials.apply with kind 'hair' (the stubble beard uses a transparent spec).

Listens to app.clothing.manager 'built' {character} so long hair drapes over rebuilt outfits. Garments are found as character attachments whose material kind is 'cloth'.

### Core additions (integration)
- `ch.setPlacement({position, rotationY})` fires `placement`; the pose module also dispatches `placement` on the character and on `app` while dragging.
- `ch.setGroundClearance(m)` raises the body (shoe soles; set by clothing). `ch.dropToGround()` drops onto the character's own placement height + clearance.
- `ch.bodySpecOverrides[groupIndex] = spec` overrides body draw-group materials (the face module hides the helper eyelashes, group 1).
- `ch.setBoneRotationSilent(name, quat)` updates a bone without a `pose` event (gaze).
- `model.addExpressionUnit(name, sparse)`; unknown expression units are ignored when loading.
- `deserializeScene(obj, {fromHistory})`; `app.history.restoring`.
- Module hook `provideInitialScene()` (io restores the autosave before the default character is created).
- `app.renderNow()` falls back to a plain render if `app.renderOverride` throws.

## Integration notes (QA rounds)

### Core
- `app.routeTap(event)` runs the tap handlers (gizmos pass a press released without dragging through it); taps are timed with event timestamps.
- `app.contextLost`, app events `contextlost` / `contextrestored`; `app.holdRendering(on)`.
- The frame loop sleeps after ~45 idle frames and wakes on `invalidate()`, canvas input or a 500 ms heartbeat that runs render hooks: call `app.invalidate()` or return true from a render hook whenever something visible changes. Render hooks, after-render hooks and module hooks are isolated with try/catch.
- `model.normalTopology`, `model.expressionRegion`, `model.expressionVersion`. human.bin format v2: slider deltas skip the unused tights/skirt/hair proxy vertices. The body `uv`/`skinIndex`/`skinWeight` BufferAttributes are shared by all characters (never modify them per character); the body index is Uint16.
- `ch.dropToGround()` keeps the skin `groundClearance` above the floor and makes attachments tagged `userData.groundContact` (shoes) touch the floor.

### Pose
- `POSE_PRESETS[i].seat` (m above the floor: 0.45 chair poses, 0.65 stool). `applyPoseObject(ch, pose, {seat, collide})`: seat fits the buttocks to that height with standing feet planted by leg IK; collide pushes arms out of torso/head/legs. `applyPosePreset` passes `seat` and `collide:true`.
- `poses.js` accepts raw bone keys such as `'upperarm01.R': [x,y,z]` (local Euler ZXY). Thumbnail cache key `posaviva.pose.thumbs.v2`.
- A press on a gizmo handle released without dragging is routed as a tap; undo/redo keep the selected part; the Sposta turn knob moves to a visible spot when the sheet would hide it.

### Clothing & hair
- `app.clothing.outerOffsets(ch)` -> Float32Array(body vertex count): outer garment surface height (m, along the rest normal) over each rest body vertex, 0 where uncovered, null before the first build. Used by the hair colliders, refreshed on the clothing `built` event.
- Shoe meshes carry `userData.groundContact = true`; clothing sets `ch.setGroundClearance()` from the outsole.

### Render & face
- Material kind `brows` (shaded like hair, never inked). Kind `eye` accepts `spec.cornea:true` (additive glossy cornea shell) and `spec.iris=[u0,v0,u1,v1,irisR,pupilR]`. Face attachment `face:cornea` (SkinnedMesh sharing ch.eyeMesh attributes, `userData.faceModule='cornea'`, not pickable).
- Ink rules: hair and beards are contour/overlap only; semi-transparent `hair` shells (opacity < 0.95) are never inked and become a grey tone in `lines`; materials with `userData.pvNoInk` are skipped by the G-buffer. `render/materials.js` exports `inkLinePx`.
- The face module rewrites jaw-moving expression units at startup (`face/mouth.js`) so the tongue follows the jaw.

### Scene & io
- `guides.drawOnCapture(canvas, {crop})`; `drawTo` options `{camera, area, markers, mask, frameBorder}`; `guides.info.area` (exported image or panel frame in on-screen CSS px, following the UI view offset). Framing transitions refit `app.modules.ui.viewOffset` when they end. Export setting `exportGuides` (io).

### UI
- In multi-tool groups the sub-tabs live in the header row. CSS var `--pv-toast-bottom` is set by the shell. `kit.swatches` accepts `onInput` (live) besides `onChange` (commit). Slider double-tap resets on release. Android back with nothing open shows "Premi di nuovo Indietro per uscire" and exits on a second back within 2 s. Splash styles are inline in index.html. The bottom sheet has no backdrop blur (cost while posing).

### Android bridge (final)
`window.__onAndroidBack` (set by the shell); CSS vars `--safe-top/right/bottom/left` and `--gesture-left/right` (system back-gesture zones in CSS px, 0 with 3-button navigation); `window.__onInsets({top,right,bottom,left,gestureLeft,gestureRight})`.

### Final round additions
- Clothing: each garment mesh has its OWN `THREE.Skeleton` (same `ch.bones`, bind inverses frozen at build time, `mesh.userData.ownSkeleton = true`) so garments ride the bones during shape-slider drags until the staged rebuild; never rebind garments. Builds are staged over frames (~12 ms budget). `groundClearance` is measured from the built shoe. Garments (except shoes) never go below the character's floor.
- Hair: builds staged across frames (the old mesh stays until the swap); head map reused when a slider only moves the head; stubble uses an alpha stipple map. On a sex change, hair/outfit still equal to the old defaults switch to the new sex's defaults.
- Render: `app.modules.render.applyRendererState()`; IBL intensity = style env x `app.lightRig.envScale` (getter on the light rig); `app.capture()` rejects with an Italian message while `app.contextLost`; PMREM rebuilt on `contextrestored`; garment fold ink threshold `valleyK = lerp(70, 12, crease)`.
- Face: Viso has "Primo piano" / "Figura intera"; `app.face.composeFor(ch)`; lids follow the gaze in all modes.
- Pose: `pose/focus.js {focusPoints, focusHead, focusHand, faceForward}` (Mani: "Inquadra la mano"); `library.js` exports `lowestGroundY(ch, withShoes)`, `seatMark`, `setSeatMark`, `measureSeat`; `applyPoseObject` opts `shoes` (default true); `ch.data.pose = {seat}`; copyPose re-fits the seat.
- Scene/io: camera state stores the view aspect; `app.sceneTools.camera.refitForAspect(oldAspect)`, `subjectInView(tol)`; the subject is framed at `ready` when no camera was restored and reframed on orientation flips. `io/viewOffset.update()` computes `target` synchronously (public). New characters are spaced by their widths and named "Donna 1", "Uomo 2"…
- Core: `ch.dropToGround()` uses shoe soles (and ignores foot/toe skin) when shoes are worn.
- Empty state class `.pv-body-empty` is shared by all character panels.

### Quick close-ups (`web/src/focus/`)
- Lens button next to the selected body part (`.pv-focus-lens`) and a fixed "Zoom rapido" button (bottom-right of the free view) with a menu: Corpo intero, Testa, Mano sx/dx, Piede sx/dx, Parte selezionata.
- While in a close-up the orbit target follows the part (stored in the pivot bone's frame); "Torna alla vista" or Android back restores the view from before the first close-up. Nothing is committed.
- API: `app.modules.focus.focus(ch, id)` with id `'body' | 'head' | 'hand.L' | 'hand.R' | 'foot.L' | 'foot.R' | <pose control id>`, `.exit()`, `.active`. Helpers in `pose/focus.js`: `focusControl`, `focusFoot`, `boneRegion`, `worldPoints`.

## Phase 1 — anatomy & fluidity (integration notes)
- **Pose**: mode `line` (Linea d'azione: draw a stroke over the character, the chain pelvis/foot → head/hand fits it). Prefs `softSpine` ("Colonna morbida": abdomen/chest/neck drive spine05..neck03 with overlapping profiles) and `counterTilt` ("Il bacino compensa"). `app.posing.{modes, drawLine, actionLine, naturalness, setNaturalness, dynamism, curve}`; per-character `ch.data.pose.nat` (Naturalezza). New characters (added without json) get a natural relaxed pose; pass `{pose:false}` to `addCharacter` for an A-pose dummy.
- **Skin & anatomy**: weights smoothed per joint region in the asset build; pose-space correctives (`meta.correctives`, `model.correctives`, `model.correctiveRegion`). Character: `displayPositions`/`displayNormals` (rest + correctives, what is drawn and CPU-skinned), `correctiveOffsets`, `flushCorrectives()`, `setCorrectivesEnabled(bool)`, event `corrective`. `restPositions`/`restNormals` are unchanged by the pose. `ch.appearance.definition` (0..1, null = preset default), `ch.skinSpec()`; assets `skin_normal.png` / `skin_normal_m.png`.
- **Render**: `softSkin` ("Deformazione morbida", dual-quaternion skinning in every library material, G-buffer and shadow pass; `app.modules.render.softSkin {enabled, supported, active}` + `change` event). CPU skinning (`ch.skinPositions`) uses the same DQ path when active. `anatomy` (0..1, "Linee anatomiche" in toon/lines).
- **Guide**: `app.modules.ui.openGuide({topic, query})`; content in `io/guideData.js` (topics with `when(env)` feature checks, `status:'planned'` placeholders). When renaming a visible label, update guideData.js; audit with `tools/collect.js` + `tools/checklabels.mjs`.
- **Clothing**: hidden-face masks are keyed by geoKey + build version (rebuilt-in-place garments refresh the mask, e.g. after a sex change).
- **Props registry**: `registerPropTypes(types, categories)`, `registerPropRoles(roles)`, `onPropTypesChanged(fn)` (props/catalog.js) for buildings, exteriors and interiors.

## Round 5 — landscapes, voice, projects (integration contract)

### History batches (core, `app.js`)
- `await app.history.batch(label, fn)` (alias `app.batch(label, fn)`): runs `fn` (sync or async) as ONE undo step and resolves to its result. While it runs, every `app.commit()` / `history.push()` of the modules is held (only the latest label is remembered), `undo()` / `redo()` are ignored and `canUndo` / `canRedo` read false. When the outermost batch ends, one step is recorded with `label` — only if the scene changed, and also when `fn` throws (the error is re-thrown). Batches nest: inner ones merge into the outermost.
- Low level: `const release = app.history.hold(); … release(label)` (idempotent). `release(null)` records with the last held module label, `release(false)` records nothing (the changes then join the next step). `app.history.held` is true while a batch is open; the app `history` event carries `{canUndo, canRedo, held}` (the top bar greys Annulla / Ripeti during a batch).
- `history.reset()` inside a batch (a scene opened by it) is allowed: the batch then records only what changed after the reset.
- Users: voice commands (`'comando vocale'`). Use it for any future multi-module operation instead of shadowing `history.push`.

### landscapes (paesaggi) — `web/src/landscapes/`, tool Scena › Paesaggi (`id 'landscapes'`)
Ready environments generated around the characters (city, nature, fantasy, rooms), different every time, editable afterwards (every object is a normal prop or animal). Details: `web/src/landscapes/README.md`.

`app.landscapes` (LandscapeManager, EventDispatcher):
- `presets` `[{id, label, group: 'citta'|'natura'|'fantasy'|'stanze', tags: [Italian words]}]` (28; ids e.g. `strada incrocio vicolo tetto piazza residenziale parcheggio porto bosco pineta montagna deserto spiaggia fattoria lago prato giungla villaggio rovine castello` + rooms).
- `await generate({preset?, place?, time?, weather?, season?, density?, features?, seed?})` -> `{id, seed, spec}`: `place` is free Italian text ("una spiaggia al tramonto"); `time` / `weather` / `season` accept Italian synonyms (notte / notturno, sole / sereno, piove / pioggia, nevica / neve, foschia / nebbia, autunnale…); `features` e.g. `alberi auto fontana neon lampioni panchine fiori rocce animali barche bancarelle fuoco cespugli lanterne`; `seed` rebuilds a previous result exactly. One undo step (`'paesaggio'`).
- `await regenerate()` (same spec, new seed); `setAtmosphere({time, weather, season})` (light, sky and weather in place, objects kept); `clear()` (objects + environment removed, previous lights restored); `current` (`{id, seed, spec, resolved, frame, group, animals, …}` | null); `busy`.
- Ground: `heightAt(x, z)` (terrain, roofs, piers; 0 without a landscape), `hasTerrain`, `rayGround(ray, lift?, target?)`. **Every module that puts things on the ground uses `heightAt`**: props (`app.props.floorAt / floorUnder`), exteriors (`app.city.groundY`), buildings (lowest point of the footprint), animals (`app.animals.floorAt`), characters (Posa › Appoggia a terra, `app.city.liftCharacter`, which leaves characters on a support alone), camera floor (`sceneTools.camera.floorAt`). Drags move along the ground with `rayGround`.
- `serialize()` / `deserialize(obj)`; `exportData()` -> `{v: 1, landscape: {id, seed, spec, resolved, frame, chars, …}, items: [prop JSON], animals: [animal JSON]}` and `await applySaved(data)` (one undo step) for the Progetti item type `landscape`. "Salva" in the panel opens `app.projects.openSaveSheet({type: 'landscape', name, data})`.
- Events: `generated` `{id, seed, spec, resolved, ms}`, `cleared`, `change`, `progress` `{done, total}`.
- Module exports: `PRESETS, GROUPS, resolve(spec, seed), matchPreset(text), TIMES, WEATHERS, SEASONS`.
- Scene JSON: `app.serialize().scene.landscapes = {v: 1, cur: {id, seed, spec, resolved, frame, chars, group, animals, prevLights, ms, items} | null}`. The environment layer is rebuilt from `(spec, seed, frame)` on undo / load; objects are saved by props / animals, lights by the scene module.
- Prop types: 19 `ls_*` types in category `'paesaggio'` (fontana, insegna, tetto, barca, molo, container, gru, bancarella, pozzo, carretto, rovina, fieno, ombrellone, lettino, cactus, tropicale, felce, lanterna, falò) with material roles `'l:*'` (`l:water`, `l:sail`, `l:hay`, `l:flame`, …).
- Conventions: generated props share the group `'L<landscape id>'` ("Separa" in Oggetti / Esterni detaches one, so Rigenera keeps it). The terrain / water meshes live in `app.world` with `userData.isGround` + `userData.noBounds` (hit by camera aim and look-at, ignored by framing and light fitting). `app.ground` and the grid are hidden while a landscape is active and restored by `clear()`. The sky dome is an `isGround` mesh with an unmanaged `ShaderMaterial`: the render pipeline classifies it as `grounds` (drawn before the ink, id 0 in the G-buffer, shadow catcher in transparent exports) — keep that classification. `scene.fog` (`FogExp2`) is owned by the landscape (off in `lines`, grey in `clay`). Rain / snow are static UI-layer meshes exported in captures (`userData.export`). Far terrain / far scatter are `kind: 'ground'` (never inked); near scatter and objects are `kind: 'prop'`.
- localStorage: `posaviva.landscapes.recent` (last 6 generations, for variety).

### voice (comandi vocali e scritti) — `web/src/voice/`
Describe a scene in Italian by voice or text ("metti un uomo con una maglietta bianca seduto sul divano con un cane accanto"); details and file list in `web/src/voice/README.md`.
- Entry `voice/index.js` `create(app, shell)` (no scene state, no character hooks). `app.voice = {run(text, {mode}) -> Promise<{done, failed, unknown, plan, source: 'offline'|'cloud', note, undoIndex}>, parse(text) -> Promise<plan> (offline only), execute(plan), open({listen}), close(), openSettings(), engine() -> Promise<{cat, lex, parseOffline, understand, run, executor, sceneCtx}>, speech, ui}`.
- UI: mic FAB `.pv-vc-fab` bottom-left of the free view (`left: --cover-left + 14px; bottom: --cover-bottom + 14px`, mirrors `.pv-focus-fab` on the right), panel `.pv-vc-panel` (fixed, z-index 40, above toolbar and sheet; closes when a tool opens; Android back closes it), settings sheet "Comandi vocali" (`kit.modal` sheet; also reachable from Menu › Impostazioni › Comandi vocali and the Guida action `openVoice`).
- Plan format (`voice/plan.js`): `{actions, unknown}`; actions `addCharacter / addAnimal / addProp / addRoom / landscape / modify / camera / lights / remove / project`; Place `{relation, target, target2, side}` (relations `left right front behind beside near on under center corner wall between around seat hand floor in row facing`), Target `{kind: new|character|animal|prop|it|selected|camera|room|window|door|all, index|id|type|query|name|ordinal|all}`; `project {op: 'save'|'open'|'browse', what: scene|landscape|character|pose, name, project, section, sectionKind, query, target}`. Validated by `normalizePlan(plan, catalogs)`; zod schema `voice/schema.js` (same plan) for the cloud mode.
- Offline parser `voice/parser.js` (project clauses first, `voice/projectCmd.js`: "salva la scena come X nel progetto Y, tavola 3", "apri la scena X", "applica il paesaggio / la posa X", "inserisci il personaggio X", "apri i progetti"), vocabulary from the runtime catalogs (`voice/vocab.js collectCatalogs(app)`: presets, garments, hair, beards, pose presets, expressions, animal species + family poses, PROP_TYPES incl. registered buildings / exteriors / landscape types, ROOM_PRESETS, city kits, `app.landscapes.presets`, LIGHT_PRESETS, camera quick angles) and the saved items of `app.projects`. Built in idle time ~5 s after `ready`.
- Cloud (optional, "Ibrida"): `@anthropic-ai/sdk` in the browser, model `claude-opus-5-5`, `client.messages.parse` + `zodOutputFormat(PlanSchema)`, `output_config.effort 'low'`, system prompt = instructions + vocabulary (cache_control) + scene summary (incl. project and saved-item names); only with the user's own key, online; refusal / any error -> offline parse. Never called without a key.
- Executor `voice/executor.js` + solver `voice/spatial.js`: **one undo step** — the command runs inside `app.history.batch('comando vocale', …)` (module commits held; the result panel's Annulla undoes the whole command); trailing saves ("… e salva la scena") run after the step is recorded, so the saved scene counts as unchanged. LEFT / RIGHT = viewer's, FRONT / BEHIND = target's front; seats measured by rays (`seatOf`), "seduto al tavolo" = a free chair at that table (or a new one), top surfaces (`topOf`), occupancy cells for big props, room clamping (`stanza` props), dependents move with a table. Public module APIs used: `app.buildings.add(id, {near, place, commit:false, select:false, toast:false})`, `app.city.addItem(id, {near, commit:false, select:false, toast:false})` / `addKit`, `app.city.liftCharacter`, `app.props.add / create(state, {emit})`, `app.landscapes.generate / setAtmosphere / clear`, `app.projects.saveItem / loadItem / find / create / createSection / open`.
- localStorage: `posaviva.voice` `{lang, mode, apiKey}` (the key stays on the device), `posaviva.voice.history`.
- Android: `AndroidBridge.startListening(lang) -> "ok"|"error:<code>"`, `stopListening()`, `cancelListening()`, `speechAvailable()`; events `window.__onSpeech({state|partial|final|level|error, message})`; SpeechRecognizer on-device when available (API 31+), else `EXTRA_PREFER_OFFLINE`; `RECORD_AUDIO` asked at runtime (Italian explanation on denial); `INTERNET` + `ACCESS_NETWORK_STATE` only for the hybrid mode; `<queries>` RecognitionService.

### projects (Progetti) — `web/src/projects/`
A comic artist's archive: projects (one per comic) -> ordered sections (`capitolo` / `tavola` / `vignetta`, free names) -> saved items of 4 types. Details: `web/src/projects/README.md`.

| type | saved data | how it comes back |
|------|------------|-------------------|
| `scene` | `app.serialize()` | replaces the scene (asks about unsaved changes unless `force`) |
| `landscape` | `app.landscapes.exportData()`, or `{kind: 'environment', scene: {props, animals, lights, landscapes}}` for a place built by hand | `applySaved` / environment replaced, characters and camera kept (one undo step) |
| `character` | `ch.toJSON()` without id / position | a NEW character at a free spot, facing the camera, framed (one undo step) |
| `pose` | `{bones, root (f_normal units), ground: 'shoes'|'skin'|null, seat}` | applied to the selected character like Copia su… (re-grounded / seated; one undo step) |

`app.projects` (also `app.modules.projects`) — queries are synchronous on in-memory headers after `await app.projects.ready`; changes return Promises and throw `Error` with an Italian message:
- `list()` -> `[{id, name, created, updated, counts: {total, scene, landscape, character, pose}, sectionCount}]`; `current` / `currentSection` (default target of saves), `setCurrent(projectId, sectionId?)`; `get(id)`; `create(name)`, `rename(id, name)`, `remove(id)`.
- `sections(projectId)` -> `[{id, projectId, name, kind, order}]`; `section(id)`; `createSection(projectId, name, kind)`, `updateSection(id, {name, kind})`, `renameSection`, `moveSection(id, ±1)`, `removeSection(id, {withItems})`, `nextSectionName(projectId, kind)` ("Tavola 3").
- `saveItem({type, name, projectId?, sectionId?, data?, thumb?, id?, character?})` -> item header (data omitted: the current scene / landscape / selected or given character / its pose; type `scene` without data: the scene on screen becomes that saved scene). `loadItem(id, {character?, force?})` -> `{item, ok, character?}`. `getItem(id)` (header + data + thumb), `item(id)`, `items({projectId, sectionId, type})`, `find(text | {text, type, projectId})` (best matches first), `thumbs(ids)` -> Map id -> data URL, `renameItem`, `moveItem(id, {projectId, sectionId})`, `duplicateItem`, `removeItem`, `usage(projectId)`.
- Files: `exportProject(id)`, `importFile()`, `importText(text, fileName)`; `.posaviva` = `{app: 'PosaViva', kind: 'project', version: 1, project, sections[], items: [{…header, data, thumb}]}` (import always creates a new project).
- UI: `open({projectId, type, query})` (browser), `openSaveSheet({type, name, data, thumb, character, projectId, sectionId, title, silent})` -> item | null (asks name / project / section, shows its own success toast). Events: `addEventListener('change', e => e.what)` with `what` in `projects | sections | items | current | all`. Constants `TYPES`, `SECTION_KINDS`.
- Storage: IndexedDB `posaviva-projects` (stores `projects`, `sections`, `items` headers, `data` payloads, `thumbs` JPEG data URLs); memory fallback when IndexedDB is missing (`app.projects.persistent === false`, the UI warns). localStorage `posaviva.projects.current` `{projectId, sectionId}` and `posaviva.projects.migrated`; the old `posaviva.scenes` key is migrated into the project «I miei fumetti» (same ids) and removed.
- io / ui changes that come with it: `app.modules.ui` gains `openProjects({projectId, type, query})`, `saveIn(opts)`, `loadScene(json, {id, name, guard})`, `guardUnsaved(what)`; `openScenes()` opens the Progetti browser (one Escape closes it). `scenes`: saved scenes are `app.projects` items of type `scene`; `list()` returns headers; `open(id)` is async; new `adopt(item)`, `adoptName(name)`, `detach()`, `location()`. `exporter.pickTextFile(accept, maxBytes)`. Shell sub-tabs fit levels `compact` then `tight`. New icons: `book, mountain, mic, section, arrowUp, arrowDown, landscape`. Projects UI CSS prefix `.pv-pj-*`. Menu › Impostazioni has a «Comandi vocali» row (`app.voice?.openSettings()`); the Guida has the topics `paesaggi`, `voce`, `progetti` and the action `openVoice`.

## Realistic bodies (Blender Studio Human Base Meshes, CC0)
- Body shapes come from `tools/hbm` (`fit.py` non-rigid fit of the MakeHuman topology onto the scan-based "Human Base Meshes" v1.4.1 bodies, `bake.py` normal-map bake from the Multires L3 sculpt, `run.sh` end-to-end incl. venv with bpy). Results are stored in `tools/hbm/data` (fit_f/fit_m + baked maps), so `node tools/build-assets.mjs` alone reproduces the assets; without that data the build falls back to plain MakeHuman.
- `f_normal`/`m_normal` = fitted bodies; other presets = fitted + (MakeHuman preset − MakeHuman normal). Topology, rig, weights, expressions, helpers unchanged. `skin_normal*.png` are 2048 px sculpt bakes; `Character.PRESET_DEFINITION` retuned. Credits in `web/public/assets/CREDITS-human.txt`.
- Pose: `HIP_REF = 0.872` is the unit of preset and saved-pose root offsets (not the current f_normal hip height). Thumbnail cache key `posaviva.pose.thumbs.v4`. `resolveArms` also checks fingertips.
- Clothing: the crotch landmark ignores the genital region; the waist landmark stays ≥ 4.5 cm below the bust.

## Device tiers & performance (phones and tablets)
Target devices: Galaxy S25 Ultra (Adreno 830), Tab S9 / S9+ (Adreno 740) = tier **top**; OnePlus Nord 2 5G (Mali-G77 MC9), Tab S6 (Adreno 640) = tier **mid**.
- `render/device.js`: `detectDevice(gl)` (GPU string via WEBGL_debug_renderer_info, deviceMemory, cores, screen, `AndroidBridge.getDeviceInfo()`), `classifyGpu(str)`, `pixelRatioFor(q, cssW, cssH)`, `QUALITY` presets `alta / media / bassa` = `{prCap, maxMP (total rendered megapixels: tablets), shadow, ao: 'on'|'rest'|'off', aoSamples, shadowEvery, texMax, fps, buildBudget}`. Tier → default preset: top → alta, mid → media, low → bassa. Simulate with `?tier=mid` or `?gpu=Adreno%20(TM)%20640&mem=6` (or localStorage `posaviva.device.sim`).
- `app.modules.render`: `device`; `setQuality('auto'|'alta'|'media'|'bassa')` ('auto' = tier default, a manual level is remembered; prefs `posaviva.render.prefs` v2); `quality` (effective preset + `auto`); `prefs.quality` is the effective level and `prefs.auto` tells whether it is automatic. AO 'rest' = no AO while frames flow, one AO frame when the image is still; 'off' = screen only (exports keep AO). `texMax` lowers `renderer.capabilities.maxTextureSize` (three.js scales images at upload; glTF ImageBitmaps are converted by `materials.js fitTextureToCap`); captures use the real GPU limit.
- Core (`app.js`): **`app.invalidate()` = the scene changed (shadow maps are re-rendered); `app.invalidateView()` = only the view changed (camera, zoom, resolution: shadow maps reused)**. OrbitControls use invalidateView. Render hooks returning true count as scene changes. `app.shadowCache` (default true), `app.shadowEvery` (refresh every N frames while the content changes every frame; always on the frame after), `app.refreshShadows()`. `app.setFrameRateCap(fps)` (decimates only displays well above the cap, e.g. 120 Hz -> 60), `app.frameRateCap`. `app.trimMemory(level)` -> app event `'memorypressure' {level, background}`: drop caches you can rebuild (render drops screen targets and unused materials). `app.drawSuspended` (boot: hooks run, nothing drawn behind the splash). The canvas redraws on `visibilitychange` / `pageshow`.
- Characters are frustum culled: every skinned mesh of a character (body, eyes, skinned attachments with identity transform) shares `ch._cullSphere` (rig space, refitted to the posed joints + 0.4 m in `applyPose()`). `Character.frustumCulling = false` restores the old behaviour.
- Boot: garments build behind the splash without drawing (`clothing.manager.budget` 40 ms meanwhile), programs are precompiled with `renderer.compileAsync` when `KHR_parallel_shader_compile` exists.
- Android: `AndroidBridge.getDeviceInfo()` adds `socModel, socManufacturer, hardware, board, ramMB, lowRam, memoryClassMB, cores, smallestWidthDp, tablet, refreshRates, thermalStatus, powerSave, webView`; `AndroidBridge.setPreferredFrameRate(fps)` (0 = fastest panel rate; the preset's fps: 60 on Media / Bassa, remembered for the next start); page hooks `window.__onTrimMemory(level)` and `window.__onDeviceState({thermal, powerSave})` (heat / battery saver: 60 fps cap, lower resolution when severe). WebView: offscreen pre-raster (>= 5 GB RAM), renderer priority kept in the background with >= 8 GB RAM, `LOAD_NO_CACHE`; WebView older than Chromium 94 (three.js r187 class static blocks) -> Italian dialog to update «Android System WebView».
- Benchmark: `tools/bench.cjs <out.json> interior|city small|s25u|nord2|tabs6|tabs9|tabs9p` (draw calls / triangles over all passes, programs, GPU memory tracked through WebGL calls, JS ms idle / posing, boot).

## Tablets & S Pen (Galaxy Tab S6 / S9 / S9+; phones unchanged)
- **Tiers** (`ui/shell.js`): `shell.tier` = `'phone'` | `'tablet'` (>= 700 px wide and >= 600 px tall: portrait 800 x 1280, a big split-screen window) | `'tablet-wide'` (landscape >= 1000 px: 1280 x 800, 1400 x 876); `shell.tablet`. Classes `pv-tablet` / `pv-tablet-wide` on `#app` **and `<html>`** (body-level layers read them). Tablets use `shell.mode === 'side'` in both orientations; phones keep `sheet` (portrait) / `side` (landscape). Rotation and multi-window resizes re-tier live (matchMedia + ResizeObserver).
- **Side panel** (tablets): two widths + drag on its left edge (`.pv-panel-grip`, double tap toggles) + header button `.pv-panel-width`; `shell.sideWidth`, `shell.sideWidths()` → `{normal, wide, min, max}` (normal 352 portrait / ~31 % of the width landscape; wide 440 / 560; the view keeps >= 300 px), `shell.setSideWidth(px | 'normal' | 'wide' | 'toggle', {live})`, CSS var `--side-w` on `<html>`, remembered per tier in localStorage `posaviva.ui.side`. `getViewInsets()` uses the target width (not the animating one).
- **Rail**: 88 / 96 px with labels; the sub-tools of the active group are listed under it (`.pv-rail-subs` / `.pv-rail-sub[data-tool]`) and the panel header shows the tool title; when the rail has no room (short split screen) the header chips come back (`shell._railSubsOk`).
- **Docking**: `shell.setDock(id, el | null)` docks a floating panel in the side-panel slot (the voice panel `.pv-vc-panel` on tablets): insets, top bar (`.pv-docked`) and the view offset make room; `shell.viewCovered` = tool panel or dock open (used by `io/viewOffset.js`). Ignored on phones.
- **Styles**: `ui/tablet.css` (rail, panel, type one step larger, touch targets >= 44 px, centered dialogs/sheets via `:where(html.pv-tablet)`); module tweaks at the end of their own stylesheets under `html.pv-tablet`. **Card grids**: the panel body is a size container (`pvpanel`) on tablets; from 450 px of content `.pv-cards` switch to `auto-fill` with the phone card size, from `--pv-cols` (set by `kit.cardGrid`; hand-built grids declare it: `.pv-pr-grid` 4, `.pv-ls-grid` / `.pv-ct-grid` 3).
- **Top bar** (`io/topbar.js`): `.pv-io-quick` (Progetti, Salva, Esporta) shown by a container query on the bar (`pvtop`): icons from 600 px of bar, labels from 860 px; never on phones.
- **Progetti** (`projects/ui.js`, `.split` / `.three`): portrait = projects | content, landscape = projects | sections | content (`.pv-pj-nav`, `.pv-pj-secnav`, sections scroll the content to `[data-sec]`); phones keep the single pane (`.pv-pj-frame` is `display: contents`). **Guida**: two-pane reader (already from 700 px), larger card and type on tablets.
- **S Pen** (`io/pen.js`, `app.modules.ui.pen`): palm rejection (touches ignored everywhere while the pen touches, on the view while it hovers; touches already down are cancelled with a synthetic `pointercancel` carrying `e.pvSynthetic`); barrel button held = orbit (OrbitControls `mouseButtons` set for that gesture only, restored after `pointerup`; the pose gizmo skips presses with `buttons & 2`); option «La penna non muove la vista» (pen drags off the handles do not orbit; fingers do); hover glow (teal `Highlight` instance) on the part a press would grab under the hovering pen, in Posa / Mani (Ruota) and with no panel while Tocco diretto is on (the hips glow the pelvis; a hand small on screen glows whole, wrist, palm and fingers: `direct.palmAsHand`); over the body only a ring stroke hides it (`gizmo.hitTestBody`). Pose gizmo hit radii scale with the pointer type (`hitTest(x, y, pointerType)`, `hitDot(x, y, pointerType)`: pen 0.55, mouse 0.75, touch 1). Settings `penPalm`, `penBarrel`, `penNoOrbit`, `penHover`, `penSeen` in `posaviva.settings`; Impostazioni › «Penna (S Pen)» on tablets or once a pen was used (also the S25 Ultra's S Pen). Guide topic `penna`.

## Phase A — touch, objects, light (integration)
Interaction ideas for a touch-first comic set: touch a limb and drag it, send a hand / foot to a point, long-press a character and slide it, long-press an object for what to do with it, light that comes from the scene, stage conveniences. Modules: `pose/direct.js`, `pose/contacts.js`, `pose/carry.js`, `pose/approach.js`, `props/actions.js`, `scene/practicals*.js`, `ui/shortcuts.js`, `ui/shell.js`.

### Input routing (who gets a press)
- **Gizmos first**: capture-phase `pointerdown` listeners that take a press (`stopPropagation` / `preventDefault`: pose rings / ball / effectors / Sposta, props, animals, light handles) never become a long press or a direct drag. Over the body (Tocco diretto) a selected part's rings and ball take only a press right on a stroke (7 px, pen 4 px) or on the ball (`gizmo.hitTestBody`, `_yieldsToBody`); the rings of a part selected by a direct drag are **quiet** (`gizmo.setQuiet(ch, part)` / `isQuiet()`: drawn at half opacity, no Primo piano lens) and take no press on another body part; a tap on the part makes them normal handles again. A ring press held still for the long-press time goes to the hold handlers (`app.holdFrom(e, drift, {x, y, t})`, origin = where the press started). The Primo piano lens also hides while "Tocca un punto" is armed. In *Ruota la vista* (`direct.suspended`) the rings are hidden and take nothing.
- **Long press** (`app.addHoldHandler`, 480 ms without moving 10 px, S Pen 3 px, one finger; handlers get `{ndc, event, x, y, x0, y0, t0, drift, pointerType}`, x0 / y0 / t0 = where and when the press started): a ring at the finger fills from 200 ms (`.pv-hold-ring`, `app.js` `HoldRing`, not for the mouse). Priority **60** characters (`pose/carry.js`), **50** objects (`props/actions.js`: props, exteriors, buildings, animals), **0** empty space (`scene/index.js`: *Luce ambientale*, or the menu of a light source nobody else took). Every handler that opens a menu while the finger is still down returns a no-op session `{move(){}, end(){}}` so the camera does not orbit until the finger lifts. No long press starts for mouse middle / right buttons or with the S Pen barrel button held (`app.penBarrel`): those are camera gestures. Core fix: a session released **on the canvas** ends normally; only a release elsewhere ends it as cancelled.
- **Carry vs slow drag** (`pose/carry.js` + `direct.holdPoses(e)`): when Tocco diretto poses the press (`direct.posesTouch()`: no panel, Posa, Mani; not Sposta, not Linea in Posa, not *Ruota la vista*) the trunk, shoulders, upper arms and thighs carry the character (`CARRY_PARTS` pelvis / abdomen / chest / shoulder / arm / thigh, plus the hip bone `spine05`). A long press on a hand, finger, forearm, foot, toes, shin, neck or head lifts nothing: once it moves 8 px it becomes the same pose drag as a press that moved at once (`direct.dragFrom({id, x0, y0, t0, hit, type}, e)`, never undone as a pinch), released still it opens the character menu (subtitle «Tieni premuto il busto e trascina per spostarlo»). Where touch does not pose, any part carries. Carry walks toward the finger in steps and stops against a table, wall or person (never jumps to the other side).
- **Direct touch** (`pose/direct.js`, *Tocco diretto*, pref `direct`): canvas capture listeners installed on app `ready` (after every module's handles). A press on the body is only remembered; it becomes a pose drag when it moves past 10 px (the core router cancels its long press at the same distance) and its moves are stopped at the canvas parent (no orbit; the router still sees them). Off in Sposta, in Linea with the Posa panel open, while "Tocca un punto" is armed, during a hold session, for pen barrel / mouse buttons > 0, outside Posa / Mani / no panel. A second finger before the drag starts gives the gesture to the camera; one within 300 ms of the drag or before 40 px of travel undoes the drag (no step) and the camera pinches (`PINCH_MS`, `PINCH_PX`). The palm (metacarpal controls `f{n}0`) counts as the hand outside the Mani tool, and so do the fingers while the hand spans less than 110 px on screen (wrist to middle fingertip, `direct.palmAsHand(ctrl, ch)`, `direct.handSpan(ch, side)`; drag = IK, tap = hand menu, selection `hand.S`); larger, a finger drag curls that finger. A move still waiting for its frame is applied on release (slow frames). Limb IK drags only take steps that bring the handle closer to the finger (backtracking: a finger beyond reach gives one stable pose, no flicker). FK drags: a forearm / shin drag also moves the upper arm / thigh (damped), a chest drag the abdomen; abdomen and chest are pulled from the top of the chest, the neck from the middle of the head (`SPINE_LEVER`); the solver includes the pelvis counter-tilt («Il bacino compensa»). The hint shows «X · al limite» at a limit and a warning when nothing moved. `direct.suspended` / `setSuspended(on)` (*Ruota la vista* in close-ups: every drag orbits, the selected part is deselected; app event `directtouch`), `direct.posesTouch()`, `direct.holdPoses(e)`, `direct.dragFrom(p, e)`. Close-ups (focus) select no part; a one-time tip (`posaviva.focus.orbitTip`) offers «Ruota ovunque».
- **Taps**: 100 armed "Tocca un punto" (`direct.arm`, consumes every tap until done / Indietro), 50 props (select + Oggetti), 10 pose picking (selects the part; a hand / foot also opens the touch menu). The hand / foot menu has no backdrop: the next touch on the canvas closes it and goes on as usual (a tap on a prop then selects the prop). On short screens (under 500 px) it drops the second lines, is 300 px wide and opens beside the finger on the side away from the body (`kit.stageMenu` `prefer`).
- **"Tocca un punto"** (`direct.arm`, contacts.js reach): a hand sent below the hips squats first (feet planted; knees bend only for a low target, at a table the hips flex). The back may add a total bend of 0.6 rad (0.85 for the floor), counted on abdomen + chest flexion and side bend (`ik.reachSnapshot(..., {spineMax})`; straightening is always allowed). The free arm keeps its world direction. More than 5 cm short: the pose is restored, no contact is stored, and the toast says «Troppo lontano da qui» with **Avvicina** (`direct.approachAndReach(ch, eff, hit)`: walks there with the point on the hand's side, one step `raggiungi`; if it still fails nothing is recorded). `contacts.solve` updates the character's world matrices first (a scene loaded into fresh characters keeps its contacts). The public `app.posing.pinTo` keeps its contract (with keep the contact is stored either way).

### kit.stageMenu (ui/kit.js)
- Placement: below the finger, else above it, else beside it (never over the point touched); `opts.side` puts it beside the finger first (a light being adjusted stays in view), `opts.prefer` `'left'|'right'` picks the side. It is placed again whenever the card changes size (ResizeObserver). Items with `checkable` keep a check mark that follows their `.checked` class (`data-id` = id), so a menu can update it live.
- Ghost clicks: a menu opened by a finger that is still down (long press) or has just lifted (tap) ignores clicks until a real `pointerdown` inside it (scripted `el.click()` and keyboard activation always count). Modules no longer carry their own guard.
- The on-stage shortcut column (`.pv-stage-fabs`, `.pv-focus-wrap`) steps aside while a menu card covers it (`html.pv-fabs-aside`). `closeStageMenus()` closes every open stage menu (Vista pulita).
- The touch menu adds `.pv-pose-touchmenu` (no backdrop, the scene stays live); objects `.pv-oa`.

### app.posing additions (pose/index.js)
- `pinTo(ch, eff, point, normal, {keep = true, target, commit = true, label})` -> bool (within 3 cm; with keep the contact is stored either way). `eff` `'hand.L'|'hand.R'|'foot.L'|'foot.R'`; points / normals as Vector3, `[x,y,z]` or `{x,y,z}`; `target` `{character, bone}` | `{prop}` | an Object3D | omitted (found with a short ray).
- `unpin(ch, eff, {commit})`, `pins(ch)` -> `[{effector, point, normal, target?}]` (world).
- `reach(ch, eff, point, {commit})` -> bool (no contact; walked in small steps like a drag).
- `handShape(ch, 'L'|'R'|'both', 'pugno'|'aperta'|'afferra'|'indica'|'rilassata' | hand preset id, {commit})`.
- `approach(ch, point, faceToward?, {distance, commit})` -> `{position, rotationY}` | null (free spot: props, room walls and characters avoided, landscape / exterior ground; floor contacts travel, unreachable ones are let go).
- `armReach(ch, eff)`, `touchMenu(ch, eff, x, y)`, `surfaceAt(x, y, opts)`; objects `contacts` (ContactPins), `direct` (DirectTouch), `carry` (CharacterCarry). Prefs `direct`, `keepContacts` ("Mantieni il contatto") in `posaviva.pose.prefs`.
- Each call is one undo step (`commit: false` inside `app.history.batch`). Applying a whole new pose (`applyPoseObject`, presets, voice, Progetti), Azzera posa and Specchia posa release the contacts (`applyPoseObject(..., {keepContacts: true})` keeps them); a duplicated / inserted copy drops them.
- Contacts are re-solved on every `pose` / `placement` event of the character and of the characters it touches (nothing runs without contacts); contacts on a prop follow it (`props` `change`). Ring markers on a 2D overlay canvas (`.pv-pose-pins`), never exported, hidden in Vista pulita.

### app.objectActions (props/actions.js, created by props/index.js)
- `affordances(target)`, `actorFor(target)`, `openMenu(target, {x, y, point, normal, actor})`, `closeMenu()`, `pick(ndc)`; actions (each `Promise<string|false>`, one undo step via `app.history.batch`, Italian toast when impossible): `sit`, `lie(ch, prop|null, 'back'|'side'|'front')`, `sitFloor`, `sitAtTable`, `take`, `putDown(ch, prop, {on, point})`, `setOpen(prop, open, {ch})`, `look`, `approach`, `lean`, `kneel`, `pet`, `lookOut`, `move`, `rotate90`, `duplicate`, `remove`, `details`; `voiceMatch(text)` / `voiceRun(match)` (voice/engine.js routes object commands here). `target` = Prop | Animal | `{kind, obj}`.
- Uses the touch contract: walking to a spot = `app.posing.approach`; leaning on a table = two `pinTo` contacts on the top (target: the table) + `handShape('aperta')`; taking = `handShape('afferra')` then the grip; petting = `reach`. Placing a character elsewhere (sit, lie, kneel…) releases its contacts first. An action that fails half-way rolls back its recorded step (no undo / redo entry left).
- Placement details: floor sit / lie keep a 0.43 m footprint clear of other characters; perched seats (low wall…) settle the hips and thighs on the top (`settleOn`); `lie(ch, prop, variant, {point})` on a bunk bed uses the pressed bunk (`voice/spatial.js` `topOf(p, {bed, below})`); leaning on a counter without a point uses the top at leaning height; animals get an oriented footprint from their posed body (Inginocchiati accanto / Accarezza reach the animal); walk-to stops use the exact spot. **Chi?** is one row that scrolls sideways (fade on the cut side, a `+N ›` button, the acting character scrolled into view). Inginocchiati only for beds, sofas, rugs and low things on the floor.
- Light sources: `app.practicals.menuSection(prop)` (body + items) at the top of the menu when `app.practicals.hitsSource(prop, point)`.
- Room structure (Stanza, Pavimento, Muro): a long press on a floor or a ceiling returns false (the empty space of the set: *Luce ambientale* at priority 0); on a wall the room's actions plus **Luce ambientale…**; near a window its controls on top.
- Catalog: `AFFORD` per type, `type.afford`, `carryHand(...)` grips for ~90 carryable models (`hand.carry`: not auto-held when added; Tazza held 1.7 cm lower), `open` flag params on armadio / cassettiera / comodino / schedario / frigo (and variants). `props/grip.js` puts the thumb on the side of thick bodies and re-solves a finger joint whose hand-preset start is inside the body. Poltrona club: seat 0.44 m, arms 0.62 m, back 0.84 m. `props/gen/util.js`: `hollowBox`, `hangingClothes`, `pulledDrawer`.

### app.practicals (scene/practicals.js)
- `isSource(prop)`, `isWindow(prop)`, `hitsSource(prop, worldPoint)`, `state(prop)`, `set(prop, {on, intensity, color, mode}, commit = true | 'label' | false)`, `solo(prop)`, `mix(prop)`, `setSceneOnly(bool)`, `sceneOnly`, `mode` (`mix|solo|scene`), `soloId`, `windowState(prop)`, `sources()`, `menuSection(prop)`, `openMenu(prop, x, y)`, `ambientMenu(x, y)`, `stats`; event `change` `{what: 'state'|'list'|'mode'}`. `practicalsUI.js`: `applyAmbient(pr, 'giorno'|'tramonto'|'notte'|'studio')` (one step; hand-set windows go back to auto), `openAmbientMenu`, `buildMenuSection`, `buildSourcesSection` (Luci › *Fonti nella scena*).
- `practicalSources.js`: `SOURCES` (lamps, candles, screens, street lamps, lanterns, neon, bonfires, fireplaces, furniture lamps / screens with `when`, `defaultOn`, `day`, `screenMap`), `PRACTICAL_TYPES` (candela, lucine, camino), windows of finestra / muro / stanza.
- Budget by quality: a fixed pool of slots per preset (alta 6 point + 3 spot, at most 8 lit, 1 lamp shadow, + window shadow and cool bounce; media 3 + 1, at most 3, no lamp shadows; bassa 2 + 1, at most 2), created with the first lamp of the session and kept whether lamps are lit, added or deleted (resized only by the quality preset): switching never recompiles. Slot 0 of each kind is shadow-capable at alta; idle it renders no shadow map (`shadow.autoUpdate` false) and casts nothing (`shadow.intensity` 0) but draws its map once. The nearest window sun keeps `castShadow` in every mode (Chiusa included); each window sun has a light cookie in the opening's shape, so the wall's outer face stays unlit. `patchLightLoop(app)` (exported, run once by the constructor) wraps `RE_Direct` of the point / spot loops in `if (directLight.visible)`: idle, out-of-range and out-of-cone lights skip the BRDF. `onFrame` redraws only on change: `app.refreshShadows()` when a casting light moved or changed, `app.invalidateView()` for intensity / colour / glow, nothing otherwise (re-ranks run every 400 ms while over budget). A lamp over the budget only glows; its menu shows «Troppe luci accese…».
- Menus (`practicalsUI.js`): lamp = **Accesa** + **Intensità** on one row, **Colore…** expands the swatches, the object's actions are under **Azioni…**; window = titled with the window's own name (not «Stanza»), a row of pictograms **Auto / Giorno / Tramonto / Notte / Chiusa** under «Luce dalla finestra» + intensity, **Solo la luce della finestra**; «Accendi solo questa» / «Combina con la luce di studio» check marks follow the state live. Luce ambientale subtitle = «Segue il paesaggio» / «Senza paesaggio» + the active preset (or «solo luci della scena»). LightRig: `setLevel`, `setTint`, `setStudioScale`, `applyPresetDef`, `state.level` / `state.tint`; `AMBIENT_PRESETS`.

### Stage UI (ui/shell.js, ui/shortcuts.js)
- Vista pulita: `shell.cleanView`, `setCleanView(on, {restore})`, `toggleCleanView()`, shell event `cleanview` and app event `{type: 'cleanview', on}`; classes `pv-clean` on `#app` and `<html>`; restore by the corner button, Indietro / Esc, two-finger double tap; top-bar button and ☰ › *Vista pulita*. It closes stage menus, the hand / foot menu and a pending "Tocca un punto", hides contact markers; floating UI of other modules marks itself `data-pv-fab` / `data-pv-chrome`.
- Sheet height (phones): `sheetRange()`, `sheetHeight`, `setSheetHeight(px, {live, persist, magnet})`, snaps `SNAP_LABELS` Mini / Medio / Alto, remembered as a fraction (`posaviva.ui.sheet`). Side panel: edge drag, double tap = normal / wide; tablets 280–520 px, phones in landscape 260–440 px (the view keeps 360 px); widths remembered per tier (`posaviva.ui.side`). The sheet's drag badge names the snap at either end even when over-dragged («Alto», not a percentage).
- `shell.shortcuts`: `centerCharacters()` (one step `inquadra`, `CameraRig.frameBox(box)`), `openEnvironments()`, `applyEnvironment(presetId)`, `clearEnvironment()`. CSS vars `--fab-l/r/b`, `#app[data-fabs] = col|row|none`.

### Serialization (save / load / undo / Progetti)
- `ch.data.pose.pins = [{e, p, n, f, t?: {k: 'ch'|'prop', id, b?, p, n, f}}]` (contacts).
- Prop JSON: `light` `{on, intensity, color, mode}` (practical state), `params.open` (open furniture), `hold` (held objects, existing).
- `app.serialize().scene.scene.practicals = {v: 1, mode, solo}`; lights `state.level`, `state.tint`.
- Not in the scene (device preferences): `posaviva.pose.prefs` (`direct`, `keepContacts`), `posaviva.ui.sheet`, `posaviva.ui.side`, `posaviva.ui.cleanTip`, `posaviva.focus.orbitTip`.
- Guide topics: `tocco-diretto`, `menu-mano`, `contatti`, `sposta-premendo`, `azioni-oggetti`, `luci-scena`, `luce-ambientale`, `vista-pulita`, `pannello`, `scorciatoie` (io/guideData.js); spots `clean`, `fabs` (io/guide.js). `tools/collect.js` opens the stage menus for the label audit.

## Phase B — Regia (direction)
Directing two or more people for a comic panel: who looks at whom, who speaks, shots that keep the 180° rule, gestures with real contacts, acting beats, marks on a floor plan. Toolbar group **Regia** (`id 'direction'`, icon `clapper`, after Posa), one tool `'direction'`. Module `web/src/direction/` (MODULES after `projects`, before `voice`):

| file | owner | contents |
|------|-------|----------|
| `index.js` | core | `app.direction` (the contract is its JSDoc header), tool registration, pair, state, undo helpers, menu row, voice registry, pair marks on the floor |
| `helpers.js` | core | body geometry, natural turn (`turnTowardPoint`), `placeAt`, `turnBody`, `freeSpot`, `groundAt` |
| `panel.js`, `voice.js`, `direction.css` | core | Regia panel (pair bar, tabs, empty state, `placeholder`), voice matching helpers (`norm`, `findPeople`) |
| `dialogue.js` | Dialogo | D11 Collega sguardi, D13 Scambia battuta (speaking / listening faces, visemes, dialogue expressions); tiles Parla con…, Guarda… |
| `shots.js` | Inquadrature | D12 Campo / Controcampo, 180° rule (`dir.axis`), the line on the stage |
| `interactions.js` | Gesti | D14 gestures between two people with real contacts (`app.posing.pinTo` on the other body); tile Gesto verso… |
| `acting.js` | Recitazione | D15 acting beats with Tre varianti (`solo`); tile Recita… |
| `blocking.js` | Posti | D16 top-down blocking map, marks (`solo`) |

Each section file exports `install(app, dir)` and calls `dir.registerSection({id, label, icon, order, solo?, build(el, ctx), menu?})`; it owns its scene state (`dir.registerState(<id>, …)`), its voice commands (`dir.registerVoice`), its tiles in the character menu and its own CSS (`direction/<id>.css`, prefix `.pv-dir-<id>-`). A CONTRACT comment at the top of each file lists what it owns; shared needs go to the core files, never into another section's file.

### Panel
- Pair bar **Chi ⇄ Con chi** (A violet, B teal, distance under the swap button): tap A = *Chi?* chooser, tap B = *Con chi?* chooser, ⇄ swaps (B becomes the selected character). While the panel is open the pair is marked on the floor (rings + dashed line on the pose overlay canvas: never exported, hidden in Vista pulita).
- Section tabs (icon over label, horizontal scroll with faded edges when narrow); the last one is remembered (`posaviva.direction.section`, device preference). Sections are built on first show; `onShow` / `onHide` / `onPair(a, b)` follow the panel.
- Fewer than two visible characters: an empty state (*Serve un altro personaggio* / *Nessun personaggio in scena*, button **Aggiungi personaggio** = Personaggi › Aggiungi) and only the `solo` sections (Recitazione, Posti).

### app.direction (summary; full signatures in direction/index.js)
- Pair: `pair() -> [a, b]` (a = selected or first visible, b = remembered partner or nearest), `setPair(a, b)` (selects a; remembers both ways; saved with the scene), `onPairChange(fn(a, b)) -> off`, `choosePartner(anchor, {x, y, title = 'Con chi?', subtitle, remember, exclude, ask = 'auto'})` (one other person: resolved at once; nobody: toast with **Aggiungi**), `chooseCharacter({…})`, `people()`, `byId(id)`, `addCharacter()`.
- Bodies (fresh matrices, any body / scale, seated or standing): `eyesWorld`, `headWorld`, `chestWorld`, `pelvisWorld`, `forward(ch, {part: 'body'|'chest'|'head'|'root', flat})`, `distance(a, b)` (hips, horizontal), `axis(a, b)` → `{a, b, mid, groundA, groundB, dir, normal, length, side(p), cameraSide}`, `isStanding`, `isSeated` (seat mark of the pose library), `isReclined` (lying), `groundAt(x, z)`, `freeSpot(ch, p)`, `yawBetween`, `pitchOf`.
- Staging (one undo step each, merged into an enclosing step): `turnToward(ch, target, {amount, body: 'eyes'|'head'|'chest'|'full', square, eyes, label})`, `faceEachOther(a, b, {body, amount})`, `placeAt(ch, p, yaw, {check})`, `turnBody(ch, angle)`.
- Undo and errors: `step(label, fn)` (sync, `history.hold`), `batch(label, fn)`, `act(label, fn)` (a user action: one step, rolled back with an Italian toast when it throws `dir.fail(message)`; nested acts join the outer one).
- `registerState(key, {save, load})`, `addOverlay(fn(g, project)) -> off`, `registerVoice({id, match, run, priority})`, `voiceMatch`, `voiceRun`, `openSection(id)`, `activeSection`, `sections()`, `ui.placeholder`, `ui.meters`.

### Natural turn (turnToward)
Measured, not guessed: the target's yaw is taken from the hips' facing and its pitch from the eyes; the head direction is driven to it by a few iterations on the anatomical controls (limits respected, signs calibrated once on the rig). The eyes lead and keep up to 14° (22 % of the turn); the head always turns enough for the eyes to stay within a comfortable 28° / 18°, whatever `amount`. Neck 60 % / head 40 % of the yaw (a joint at its limit passes the rest on), neck 45 % / head 55 % of the pitch, a slight head tilt toward the turned side (≤ 4°). `'chest'` adds the torso as an absolute share of big turns (10–35 %, abdomen 35 % / chest 65 %, so repeated turns never pile up). `'full'` first turns the whole standing body on the ground about the hips (feet follow the terrain, floor contacts travel, unreachable contacts are let go), leaving up to 20° to the torso and head (`square`: none). A seated / kneeling person never spins (`'full'` acts as `'chest'`), a lying one only turns the head (`isReclined`). The eyes end on the target through `app.face.setLookAtPoint` (a fixed world point: links that follow a moving person belong to Dialogo).

### Hooks into other modules
- `app.posing.addCharacterMenuItems(fn, {group = 'Regia', order})` (pose/carry.js): items of a group become one row of tiles above **Elimina** in the long-press character menu; `app.posing.characterMenu(ch, x, y)` opens that menu. The menu is 292 px wide with a row and, on a short wide screen (phone in landscape), lays its items in two columns: nothing scrolls at 915 × 412.
- `kit.stageMenu`: items `{row: [items], label}` (tiles: icon over a short label, ≥ 44 px, words never split; the row is a grid of ≥ 52 px columns that wraps: the six Regia tiles are 4 + 2 on a phone, one line in the 372 px two-column menu of a phone in landscape) and `opts.columns`.
- Voice (`voice/engine.js`): `app.objectActions.voiceMatch(text)` first, then `app.direction.voiceMatch(text)`, then the scene parser / cloud. A direction match becomes the plan `{actions: [{type: 'direction'}], direction}` and runs through `app.direction.voiceRun` as one step `'comando vocale'` (the panel's Annulla undoes it). These pseudo actions are not in `plan.js` / `schema.js`: the cloud plan schema is unchanged and never sees them. Matchers must be specific (two named people and a verb of the section; `ctx.findPeople(text)` resolves names, "la donna" / "lui"…). Sample in dialogue.js: "Anna guarda Marco".
- Guide: `io/guideData.js` lists **Regia** in the toolbar steps when `app.direction` and the tool exist (`hasRegia`); Regia topics go in a chapter of their own, guarded the same way.

### Serialization
`app.serialize().scene.direction = {v: 1, partners: {chId: chId}, sections: {<key>: …}}`. It is applied on the app `loaded` event (after a load / undo / redo, once the characters exist); a scene without it resets every section (`load(undefined)`). Section states reference characters by `ch.id`. Device preference: `posaviva.direction.section`.

### Dialogo (D11 sguardi, D13 battuta) — `direction/dialogue*.js`, `visemes.js`
Files: `dialogue.js` (section, panel, tiles **Parla con…** / **Guarda…**, actions, state, `dir.dialogue`), `dialogue-gaze.js` (`GazeLinks`, restyle engine, overlay), `dialogue-talk.js` (talk, reactions, postures, faces, swap), `dialogue-gesture.js` (gesture IK toward the listener, chin on the fist), `dialogue-voice.js` (matchers), `visemes.js` (mouth shapes and brow accent face layer), `dialogue.css` (`.pv-dir-dialogue-`).
- **Gaze links** (`GazeLinks`): `looker id -> {to: {k: 'ch'|'prop'|'pt'|'cam', id?, p? (prop-local or world)}, body: 'eyes'|'head'|'chest'}`.
  - Listeners on every character's `pose` / `placement` / `shape` / `visibility` events and on `app.props` `change` re-aim the look **synchronously**, inside the step of the change that caused it (`history.hold()` released with `false`): a carry or a Sposta commit already holds the re-aimed pose. Up to 4 passes let two people looking at each other converge.
  - Signatures (looker or target eyes moved more than 1.5 mm, owned bones edited, root turned) keep idle cost at zero. Skipped while `history.restoring` and for the events of a character being loaded; the state is applied on `loaded`.
- **Restyle** (one deterministic staging per character): restore the base pose of the owned bones (spine05..spine01, neck01..03, head, clavicle and shoulder01 both sides), `turnTowardPoint` toward the target (eyes off), the role posture as semantic offsets (nod / tilt / turn / neckNod / neckTilt / lean / chestTilt / chestTurn / shrugL/R / fwdL/R, signs calibrated once on the rig), the gesture arm (talk), then the eyes (`app.face.aimEyesAt`, camera, or a free gaze).
  - A pose changed by someone else becomes the new base (minus the offsets that were added). A drag on the head / neck of a linked character sets its link body to `'eyes'`, on the chest to `'head'`. A gaze set elsewhere (a `facechange` 'gaze' outside a restyle, e.g. Viso, `turnToward` of another section) removes the link.
  - Explicit looks turn a standing person on the spot first when the target is more than 80° away (40° left to chest and head); live re-aims never move the feet. Seated / lying people never spin.
- **Talk** (`{s, l, m, b, g, n, r, k, f, lf}`): speaker = pair A, listener = pair B, gaze-linked. Speaker: face preset (with the `SPEAK_FACES` postures), the `talk` face layer (mouth A/E/O/M/rest, brows auto/up/frown/flat), a gesture toward the listener (`none|open|point|palm|fist|count 1-3`). Listener: reaction `listen|nod|surprised|skeptical|smile|offended|thinking` (face + posture; thinking adds a free gaze up and away and the chin on a loose fist). Intensity 0–1 (live while dragging, one step on release), `faceOnly`. Scambia keeps each person's face (an automatic 'attentive' goes back to the person's own face) and returns the old gesture arm to its exact snapshot; `arms` keep `{side, before, after}` per person; an arm edited by the user is left alone; a solved arm is reused while the listener's direction in the chest frame changes by less than 3° and 4 cm.
- **Gestures** (`solveGesture`): the arm starts from rest, limb IK walks it to a palm target framed from the shoulder and the listener's direction (clamped to ±55° of the chest); hand presets (open, point, fist, count1-3, half). The hand is lifted above a prop top found by a props-only raycast and kept out of other people's trunks (capsules); a pointing hand stops about 27 cm before the listener's chest. It uses the hand on the listener's side unless that hand has a contact or holds an object.
- **Face additions** (additive, `face/index.js`): `app.face.addLayer({id, apply(st, weights, ch), reset?(st)}) -> remover` (layers applied in `composeFor` with the same limits; Neutro resets them), `app.face.aimEyesAt(ch, point|null)` (live look-at, no undo step). New presets in `face/expressions.js`: irony, suspicion, relief, tired, doubt, whisper, resigned, attentive, skeptical, offended (icons in `faceIcons.js`); Imbarazzo is the existing shy. `ch.data.face.talk = {m, b, k}`.
- **API** `app.direction.dialogue`: reads `speaker()`, `listener()`, `talk()`, `links()` (`[{who, target, kind, body}]`), `linkOf(ch)`, `lookPoint(ch)`; actions (Promise, one step each) `start(a, b, opts)`, `set(patch, label)`, `swap()`, `end()`, `linkPair(a, b, {body})`, `link(ch, target: character | 'camera' | Vector3 | {prop, point}, {body})`, `lookAll(target, {body})`, `unlink(chars?)`, `setBody(chars, body)`.
- **State** `sections.dialogue = {v: 1, links: [{w, k, id?, p?, b}], staged: {chId: {b: [52 quaternion floats], o: {offsets}}}, talk, arms: {chId: {s, k, b, a}}, prefs}` (omitted when empty).
- **UI**: a Sguardi card (link rows with ×, **Collega sguardi** / **Scollega**, **Guarda…**, **Tutti guardano**, **Si gira con** Occhi / Testa / Busto) and a Battuta card (**Fai parlare**, roles + **Scambia battuta**, the speaker / listener pickers, **Intensità**, **Applica solo al viso**, **Fine battuta**). Overlay while the section is shown: dashed arrows from the eyes to what they look at, a speech bubble over the speaker (≈ 0.25 ms per frame).

### Inquadrature (D12) — `direction/shots.js`, `shots-engine.js`, `shots.css`
- **ShotEngine** (no UI, no undo): frame = canvas aspect, `opts.aspect` / `opts.rect`, or the guides' Vignetta (`getFrameRectNormalized`). Lens model `tanY = 35 / (2 f max(a, 1))` (as CameraRig). `orient(C, W, u, v, f)` solves yaw / pitch in closed form so the world point W lands at frame (u, v), no roll.
  - `single` (CU / MCU / MS), `ots` (over the foreground person's shoulder: back distance × lateral offset × height, focal from size `focalFor(fh, d)`, foreground scored by `reach()`), `two` (around the line normal, eye separation ≈ ±0.31 of the frame), `totale` (bisection to fit everybody plus nearby furniture, `roomReach`, a wider lens near walls). Lenses: OTS ≈ 50 mm, close-up 85, two-shot 35, totale 24–28.
  - Sizes in adult units × `bodyScale(ch)`; eyes on the upper third, on the side opposite the gaze (look room); narrow frames loosen it. `VARIANTS`: 6 angles for **Nuova controinquadratura**. A clean single replaces an OTS that frames badly (very close pair, furniture behind the foreground person).
  - Scoring: body spheres on 27 bones, the shoulder tops and the hair volume (`bodyOcclusion` of face points, `facing`, `insideBody`); set occluders (props without glass, animals) prefiltered by box then raycast (`blocked`), `badSpot` (inside furniture, within 20 cm of a wall, above a ceiling, outside the shot's room except through missing walls). ≤ 216 candidates, ≤ 18 raycast sets.
- **Side of the line**: `sections.shots.sides['idA|idB'] = ±1` (sorted ids) relative to `dir.axis`. A first shot takes `engine.openSide` (chests turned that way + free room) unless the camera's side is within 0.35 of it; the shoulder tagged «cambia lato» and **Cambia lato** flip it on purpose (toast).
- **Undo**: `shoot()` = `dir.act(label, …)`: `cam.applyView(final, {animate: false})`, `cam.commit(label)` (crev bump), state updated; after the act `CameraRig.animateFrom(previous)` only shows the move (skipped inside a voice batch). One step per shot.
- **Stage**: `dir.addOverlay(drawAxis)` while the section is shown (amber line, dashed beyond the pair, teal band on the camera side, «Asse 180°» pill, red when crossed). Crossing watch on controls / rig `change`, one check per frame, muted for our own moves: toast «Hai scavalcato l'asse» with **Torna dal lato giusto** (`engine.mirrored`: camera and target reflected across the line's vertical plane, one step).
- **API** `app.direction.shots`: `shoot(kind, {subject, partner, shoulder, variant, height, frame, animate, toast})` → `{name, view, clear} | false` (kinds campo, controcampo, ots, cu, two, totale, variant), shortcuts `campo`, `controcampo`, `two`, `closeUp`, `totale`, `another`, `sideFor(a, b)`, `line()`, `backToSide()`, `changeSide()`, `save({x, y})`, `last`, `height`, `axisVisible` (device preference `posaviva.direction.shots.axis`), `engine`. Primo piano di chi parla uses `dir.dialogue.speaker()`.
- **CameraRig** (additive): `saveView(slot, {name})` (names shown in Camera › Viste salvate: `scene/cameraPanel.js`), `firstFreeView()`, `animateFrom(view, {duration})`, `isAtView(v)`.
- **State** `sections.shots = {sides, height?, last?}`. Tile **Inquadra** (Campo su…, Primo piano, Due personaggi, Totale).

### Posti (D16) — `direction/blocking.js`, `blocking-map.js`, `blocking.css`
- **BlockingMap**: 2D canvas, view `{cx, cz, s (px/m), a}` with `a` = camera yaw at fit (map left = screen left; `fit()` on show and with the fit button). Draws stanza walls (missing walls dashed, door swing, window), props as oriented footprints (WeakMap cache), people (chest arrows, A violet / B teal, dashed disc when seated), the camera cone (vignette-aware) and target, the pair axis, marks, a 1 m scale bar. Pinch zoom, one-finger pan, `touch-action: none`.
- **Drags**, each inside `app.history.hold()` → one release: 'sposta sulla pianta' (live `placeAt(check: false)`, the release snaps with `placeAt(check: true)`; seated / kneeling people stand up first), 'ruota sulla pianta' (a seated person turns torso and head instead), 'sposta camera' / 'punta camera', 'sposta posto', 'orienta posto'.
- **Marks** `app.direction.marks`: `list()` → `[{id, label, x, z, yaw | null, who | null}]`, `get`, `byLabel`, `add(x, z, {yaw, label, who})`, `move`, `setYaw`, `remove`, `clear`, `markCurrent(people?)` (one step each), `assign(ch, idOrLabel)` (stands up + `app.posing.approach(..., {exact: true})`, one step 'al posto'), `onChange(fn)`, `mapPoint(x, z)`. Mark menu: *Chi va qui?*, **Rivolto alla camera**, **Verso gli altri**, **Elimina posto**. Tape crosses on the stage floor while the section is shown. Tile **Al posto…** when marks exist. Device preference `posaviva.direction.blocking.mode`.
- **State** `sections.blocking = {marks: [{id, label, x, z, yaw, who}]}`.

### Gesti (D14) — `direction/interactions*.js`
Files: `interactions.js` (section, panel, tile **Gesto verso…**, voice, state, `app.direction.gestures`), `interactions-gestures.js` (staging and the gestures), `interactions-poses.js` (gesture body poses authored as overrides of library poses, `compilePoseDef`), `interactions-body.js` (body measures, `coreGap`), `interactions.css`.
- `app.direction.gestures.perform(id, a, b, {prop})` → Promise<string|false>, ids `consola|porgi|stringi|abbraccio|afferra|passa|consegna|insegue|avvicina|scambia|sciogli`; one step (`dir.act`), a failure rolls back with an Italian toast. Also `last`, `nextFor(a, b)` ('stringi' | 'consegna' follow-up card), `linked(a, b)`, `menu(a, b, x, y)`, `list()`, `stats`.
- **Staging** (every gesture): contacts left between the two are released; a seated / kneeling / lying actor stands up (in front of the seat, or beside it when a table is in front); `findSpot` tries rings around B's hips with `dir.freeSpot` (props, room walls, other people); `standAt` puts the hips at the target; `plantFeet` lays lifted feet flat (leg IK through `contacts.place`); a third person who can no longer reach one of the two lets go (`releaseLost`).
- Distances: handshake ≈ 0.57 × average stature hips to hips; Consola shoulders side by side, A 82–124° from B's facing; Si avvicina 0.7 × stature (0.6 to a seated B); Insegue 0.95 × stature; Abbraccio fitted with `coreGap` (CPU-skinned vertices binned 3.5 cm by height × lateral offset, arms excluded, clothing margin `dressMargin`), staggered feet, heads side by side.
- **Contacts** (`app.posing.contacts.pinTo` with `{character, bone}` targets, so hands follow either body): handshake one-way palm on palm (two hands pinned to each other drift); hug four palms on the spine bones, through a waypoint beside the flank, left arm high / right arm low for both, the taller over the shoulders, an adult much taller than a standing child kneels (`hug_kneel`, ratio > 1.32); Consola on the top of a lower shoulder or the outer upper arm; Afferra on the forearm (`pinBest`); Passa B's palm on the object's far face; Consegna `props.attach` to B's hand. Grips `props/grip.js` `wrapHand`.
- Reactions and faces through `app.face` (sad, compassion, smile, happy, determined, surprised, scared at moderate intensities) and `dir.turnToward`.
- **State** `sections.interactions = {v: 1, g, a, b, side?, sideB?, prop?}` (the last gesture: Stringi, Consegna and Scambia ruoli continue from it). Poses, contacts, faces and held objects are saved by their own modules.
- Pose-module internals used read only: `contacts._effector`, `contacts.ctx.picker`, `contacts.suspend` / `changed` / `releaseLost` / `place`.

### Recitazione (D15) — `direction/acting*.js`
Files: `acting.js` (section, tiles, Tre varianti, menu **Recita…**, voice, state, `dir.acting`), `acting-beats.js` (`BEATS`, `playBeat`), `acting-body.js` (layers, landmarks, hands, faces, body capsules, snapshots), `acting-find.js` (doors, desks / tables, walls, free spots), `acting-thumbs.js` (`TakeThumbs`), `acting.css`.
- **Beats**: `turn` Si volta · `door` Esita alla porta · `whisper` Sussurra (`partner: 'need'`) · `desk` Discute alla scrivania · `think` Pensieroso · `point` Indica fuori campo · `wall` Si appoggia al muro · `relief` Sollievo. **Takes** (`VARIANTS`): 0 Accennata (t 0.42), 1 Visibile (0.72), 2 Marcata (1.0). A take (or another beat) never piles up: it restarts from the character's **base** (state before the beat).
- **Body layers** in the pose-library format (`compilePoseDef`, mirrored with `mirrorPose`), blended with `blendDef`; `applyLayer` by situation: standing = whole body (grounded, feet planted, arms out of the body), seated / kneeling / floor = upper body only, lying = head and face only. Busy limbs (holding a prop, pinned) are kept.
- Head and eyes through `dir.turnToward`. Hands: `placeHand` (fist frame of props/grip.js + two-bone IK), `handOnBody`, real contacts on the door handle / jamb, the desk top, the partner's shoulder (Sussurra Marcata).
- Collisions: `bodySpheres` / `separation(a, b, dir)` capsules between people; furniture via `standSpot` (spatial.js obstacles minus the thing leaned on).
- Set queries: `findDoor` (Porta, Stanza door, Muro with a doorway; a doorway blocked by furniture is passed over, all blocked = hesitate in place naming the prop), `findTable` (`affordancesOf` 'table', top 0.45–1.25 m; `addDesk` within the step when none within 6 m), `findWalls` (32 rays at chest height, the first surface still there 0.45 m lower and 0.4 m higher wins).
- **Engine** `playBeat(app, dir, records, {id, actor, partner, vi, preview})`: synchronous inside the caller's step; restores the bases of re-posed characters while their record is current (`sigOf`: pose + placement ≈ 1° / 1 cm).
- **Tre varianti thumbnails** (`TakeThumbs`): each take is played on the real characters inside a held step (`app.history.hold()`, released with `false`), rendered from the current camera cropped around the people (128×160 @2x, sRGB target), then every changed character is restored through `ch.fromJSON` + `deserializeCharacter`. One take per frame; cache key = beat, take, bases, camera, set, style, worn meshes; waits for `app.clothing.whenIdle()` (≤ 8 s).
- **API** `app.direction.acting`: `beats()`, `takes`, `play(id, ch, {partner, take, toast, select})` → Promise<{text, info}|false> (one step), `setTake(ch, take)`, `current(ch)`, `openMenu(ch, x, y)`, `renderTakes(ch)`, `thumbs`, `stats`.
- **State** `sections.acting = {v: 1, recs: {chId: {beat, v, role, with, base, sig}}}` (bases: pose, placement, `data.pose`, `data.face`).

### Integration notes (Phase B)
- **Voice ownership** (`registerVoice` priorities, highest first): Gesti `interactions` 5, Dialogo `dialogue-swap` 3, `dialogue-reply` / `-mutual` / `-unlink` / `-all` 2, `dialogue-talk` / `-react` / `-look` 1, then `shots`, `blocking`, `acting`, `dialogue-detail` 0. One owner per phrase: whispering into an ear and arguing at a desk are Recitazione beats (`dialogue-talk` steps aside for `sussurr* / bisbigli* / orecchio` and `discut* / litig*` + a desk word); «scambia i ruoli» belongs to Gesti unless a dialogue runs between two people who are not in contact (then Dialogo swaps who speaks); «fuori campo», «in campo», «campo visivo» are never a shot; «staccatevi» alone releases the contacts. Documented in `voice/README.md`.
- **Previews**: `dir.preview(fn)` / `dir.previewing` (core). The take thumbnails of Recitazione play each take inside it; the Dialogo gaze links ignore character, prop and face events meanwhile (no re-aim of the people looking at the actor, no dropped link, staged bases untouched). Any future "try it and put it back" render (Phase 3 sequences) should use it too.
- **Shots and close partners**: the shot engine's body model adds the hair volume (a 3 × 3 × 3 grid over the strands' own rest-space box; cells holding strands become spheres carried by the head bone; short hair inside the head sphere is skipped; a volume up to 3 s old is reused) and the tops of the shoulders (shoulder01 spheres, a trapezius sphere between spine05 and each shoulder), so a partner's long hair or shoulder leaning in counts as cover for a face. A single also tries wider angles (to 66°) and a camera 0.32 higher / 0.25 lower as fallbacks; a result whose subject face is still covered by bodies (`hb > 1`) is reported as not `clear` (toast: Nuova controinquadratura). Cameras more than 0.25 m inside a Stanza's walls skip the wall raycasts (5–30 ms per shot in the furnished kitchen).
- **Explicit beats over live links**: a section that sets someone's gaze on purpose (Gesti reactions, Recitazione `turnToward`, Viso) goes through `app.face` → `facechange` 'gaze' → Dialogo drops that person's link in the same undo step; links of the other people stay and keep following.
- **Beats after gestures**: `dir.gestures.letGo(ch)` (Gesti) releases every contact between ch and other people, both ways, and relaxes the arms that held someone; `playBeat` calls it for the actor before a beat (also inside the thumbnails' preview), so a beat replaces a hug or a handshake instead of acting with hands locked on another body. A kneeling / crouching actor stands up to hesitate in place (Esita alla porta without a reachable door); a seated one stays seated.
- **Walk-free spots near large furniture** (`pose/approach.js`): a large piece around the point (L kitchen, desk row, bar counter, area > 6 m²) counts by its occupied floor cells (`voice/spatial.js` `occupancy`), not as an enclosure probed by rays (from inside a solid cabinet no ray hits a wall, so a spot inside the counter looked free). Only Stanza is an enclosure. Used by `app.posing.approach`, `dir.placeAt` / `freeSpot`, the marks of Posti and the gestures' spots.
- **Contacts and loads** (`pose/contacts.js`): the pose event of a load (a character whose `data` object was replaced, or one created from a saved scene with pins: `contacts.loading(ch)`) does not solve its contacts again; the saved pose already holds them (contacts on clothes are accepted a few cm off, and the re-solve moved the arm by up to ~13°). The next move re-solves as before.
- **Cost** (SwiftShader test VM, 3 dressed people in the furnished Cucina, quality media): a frame costs the same with or without live gaze links (1.4–1.8 s per software-rendered frame either way, within noise); idle links cost nothing per frame; a placement event costs 0.2 ms without links, 0.9 ms with one looker, 4.8 ms with two lookers and a gesture arm to re-aim. Overlays 0.1–0.25 ms per frame while their section is shown. A shot solves in 5–30 ms, the three take thumbnails in 2–3 s.
- **Undo and the pair**: the pair chosen in the pair bar is not a step (like the selection); undo / redo bring back the pair of the restored snapshot (`scene.direction.partners`).
- **Guide**: chapter `regia` in `io/guideData.js` (topics `regia`, `sguardi`, `battuta`, `inquadrature`, `gesti`, `recitazione`, `posti`, `hasRegia`), context keys `direction` / `direction:<section>` (`io/guide.js` `contextTopicId`), `go: {tool: 'direction', section}` opens the panel on a section. `tools/collect.js` has a `regia` block (every section, also after a talk / gesture / beat / marks, the pair choosers, the Regia tiles of the character menu and their menus); `tools/checklabels.mjs` ignores soft hyphens (U+00AD, used by «Nuova controinquadratura»).

## Phase 3 — Sequenza di vignette (E17–E20) — `web/src/sequence/`
Tool Camera › Vignette (`id 'sequence'`, order 88) + a strip of thumbnails docked at the bottom of the free view.
- State (scene key `sequence`, absent when there is no sequence): `{v, cur, open, panels: [{id, aspect (guides frame id), cam ({p,t,f,r} = CameraRig.currentView()), snap, balloons, thumb?, ar?}]}`. The panel on screen is the LIVE scene (`snap` null); every other panel holds a full `app.serialize()` without the `sequence` key. Switching = freeze the live scene into its panel (camera, aspect, snapshot, picture) + `app.deserialize(other)` + `cam.applyView` with a new camera `crev` (so undo brings the camera back) — ONE undo step via `app.history.batch`. Every strip action (start, next, continue, duplicate, remove, move, go, align, balloon edit, panel format) is one step.
- Memory: snapshots are JSON strings stored once in a blob table; `History` sets `app.history.capturing` while it serializes an undo step and the module then writes `{ref}` keys instead of the snapshots (saved scenes / projects / files get the objects). Thumbnails (104 px JPEG) stay outside the undo history (saved with the scene); Prima / Dopo previews (≤ 640 px JPEG) only in memory (16 max). A scene loaded without the key ends the sequence (`'loaded'` without `deserializeScene`).
- `app.sequence`: `start()`, `next()`, `continueNext()` (then a "cosa cambia?" menu: Posa, Gesto tra soggetti / Segna i posti via `app.direction.openSection`, Inquadratura, Detta o scrivi), `duplicate(i)`, `remove(i)`, `move(i, ±1)`, `go(i)`, `align(i)` (clothes, hair, held props, lights of panel i-1 into panel i: `continuity.js carryLook`), `warnings(panelId)` (vs the previous panel: clothes / hair / held / time of day / 180° line of the Regia pair; cached per snapshot pair), `compare()`, `page()`, `openContinuity()`, `addBalloon({text, kind, anchor})`, `balloons()`, `setAspect(frameId)`, `drawBalloons(canvas)`, `on(fn)`.
- Balloons (`balloons.js`): normalized to the camera image (the exported picture), so they stay put for that panel's camera; kinds `parla pensa urla didascalia`; `anchor` = character id → the tail follows the mouth (`app.direction.eyesWorld` − 7.5 cm). One canvas drawing serves screen (through the view-offset mapping), thumbnails and export (`io/sheets.js` compose calls `app.sequence.drawBalloons` before the crop).
- Shell: `shell.setBottomExtra(px)` — a bar docked at the bottom of the free view counts in `getViewInsets()` (FABs, toasts and view offset move above the strip); the strip hides while a phone sheet is open (a pill "Vignetta n/N" brings it back) and in Vista pulita.
- Voice (offline, `app.direction.registerVoice`, `sequence/voice.js`): "nuova vignetta / vignetta successiva", "continua la vignetta", "duplica / elimina la vignetta (3)", "sposta la vignetta a destra", "vai alla vignetta 3 / precedente / ultima", "prima e dopo", "lettura in miniatura", "controlla la continuità", "allinea alla precedente", "aggiungi un balloon a Marco che dice …". Guide chapter `sequenza` (topics vignette, continua-vignetta, balloon, continuita, lettura-miniatura).

## Phase 3 — export, tablet, project file, lens shift, Due toni, adaptive quality (F21–F25, H31)
- **Layered export (F21)** — `app.capture({..., layer})`, `layer` = `'all'` (default) | `'characters'` | `'environment'` (render/index.js `isolateLayer`). Same camera and size for every layer, so the PNGs stack pixel-perfect. `characters`: only meshes under a `ch.root` (held props ride the wrist bone, so they are included), always transparent; every other renderable is moved to layer 30, which only the shadow cameras see (`shadow.camera.layers.enable(30)`): the environment still casts its shadows on the characters. `environment`: character meshes hidden (no character shadows). Restored in `finally`; the `'capture'` event carries `layer`. UI: Esporta immagine › **Contenuto** (Scena completa / Solo personaggi / Solo ambiente / Tutti i livelli), **Risoluzione** 1×–4×. `app.modules.ui.renderExports({layer: 'all'|'characters'|'environment'|'set', scale, transparent, crop, guides}) -> [{name, blob, layer}]` (names `<stamp>-scena|personaggi|ambiente.png`), kept in `exporter.lastExports`; `exporter.saveFiles(files)`, `exporter.shareFiles(files)`. Settings key `exportLayer`.
- **Lens shift (F22)** — `app.sceneTools.camera.shift {x, y}` (fractions of the frame, ±0.5; y > 0 raises the frame), `setShift(x, y, {commit})`, `levelVerticals({commit})` («Verticali dritte»: pitch 0, roll 0, a vertical shift that keeps the old centre). The camera's `updateProjectionMatrix` is wrapped once (cameraRig `_patchProjection`): the shift is added to the projection's off-centre terms after every update, scaled to the full view when `io/viewOffset` uses `setViewOffset`, so screen, picking, guides and exports agree. Saved in the camera state as `sh: [x, y]`; changes commit through `cam.commit` (crev) so undo restores them. Camera panel section **Decentramento (ottica basculabile)**.
- **Invia al tablet (F23)** — `io/tablet.js openTablet(ctx, files?)` (default `exporter.lastExports`, else a fresh 2× full scene); QR code from `io/qr.js` (offline encoder: byte mode, level M, versions 1–10; `qrMatrix(text)`, `qrSvg(text, {px})`). Android bridge: `tabletClear()`, `tabletAddFile(base64, name, mime) -> "ok:<name>"|"error:…"` (files in `cache/tablet`, names reduced to `[A-Za-z0-9._-]`), `tabletStart() -> JSON {ok, url} | {ok: false, error: 'no_network'|msg}`, `tabletStop()`, `tabletShare()` (ACTION_SEND / SEND_MULTIPLE through the FileProvider path `tablet/`). `TabletServer.java`: GET-only HTTP server bound to the Wi-Fi / hotspot IPv4 address (port 8765, else any free port), random token in every URL (`/t/<token>/` page, `/t/<token>/f/<name>` file, `?dl=1` download), at most 6 concurrent requests; stopped when the dialog closes and in `MainActivity.onDestroy`. Browser build: Web Share or download.
- **Project file (F24)** — `io/projectFile.js`: `.posaviva` version 2 = `{app: 'PosaViva', kind: 'project', format: 'posaviva-project', version: 2, exported, project, sections, items (the current Progetti project, as in v1), scene: {name, data: app.serialize()}, poses: [{name, data, from}] (pose items of the other projects), settings: {export: {exportScale…}, render: {quality, adaptive}}}`. `validateProjectPackage` (Italian errors; newer versions rejected); import = `app.projects.store.importProject` (new project, poses added as items) + optional opening of the scene (unsaved-changes guard). Menu › **Esporta progetto (.posaviva)** / **Importa progetto** (WebView file chooser). `app.modules.ui`: `exportProject()`, `importProject()`, `importProjectText(text, {openScene})`, `buildProjectPackage()`.
- **Due toni + ink (F25)** — style id `'twotone'` (render/materials.js `twotone` factory + `twoToneHook`): the direct light is summed and measured like the toon style, then split once at `twoTone.threshold` into two flat colours shared by every material (global uniforms: live changes, no recompiles). Scene setting `render.twoTone = {threshold, light, shadow}`; outlines on by default; ink slider **Spessore china** 0.5–8 px (`inkWidth`). Sky (landscapes) and animal ink treat it like `toon`.
- **Adaptive quality (H31)** — render/perf.js: when a press moves > 6 px or the orbit controls move the camera, the pixel ratio drops to ~70% (not below 0.75 unless already lower) and `app.shadowEvery` rises to 4; ~200 ms after the gesture ends both are restored and `app.refreshShadows()` runs. Device pref `posaviva.render.prefs.adaptive` (default true), `perf.setAdaptive(bool)`, `perf.gestureActive`; toggle Stile › Qualità e prestazioni › **Qualità adattiva**. Captures are unaffected (own render targets).
- **Voice** (`io/exportVoice.js`, through `app.direction.registerVoice`, priority -1, one undo step): «esporta solo i personaggi / solo l'ambiente / tutti i livelli», «esporta l'immagine», «invia al tablet», «esporta il progetto», «stile due toni», «verticali dritte», «decentra in alto / in basso / a destra / a sinistra», «azzera il decentramento», «china più spessa / più sottile».
- **Guide**: chapter `consegna` (topics `livelli`, `tablet`, `progetto-file`, `decentramento`, `due-toni`, `qualita-adattiva`).


## Schizzo → posa (C10) and voice hold / chooser (H30)

### sketch — `web/src/sketch/` (module `sketch`, loaded after `direction`, before `voice`)
- `app.sketch = {open(ch?), close(), isOpen, pad, recognize(strokes), apply(ch, state) -> Promise<bool>, interpret(state, signal)}`. Entry points: Posa › Posa intera › **Da schizzo…**, voice «disegna la posa (di Anna)» / «schizzo» (hook on `app.direction.registerVoice`, id `sketch`).
- Units: strokes and joints are `{x, y}` in **canvas-height units** relative to the 3D canvas rect (y down), `aspect = W/H`; the camera the figure was drawn through is stored (`cameraSnapshot` `{p, q, fov, aspect, zoom}`), so a re-apply after an orbit gives the same pose.
- `recognize.js` (pure): resample → head circle (closed round stroke or a loop inside a stroke) → RDP corners → stroke graph (nodes merged within 5 % of the figure size, T junctions split, gaps < 18 % bridged) → extremities by geodesic distance from the neck; the pair sharing the longest prefix = feet (prefix = spine, its end = pelvis), the two farthest others = hands; elbows / knees at the sharpest corner of the limb path, else mid length. Shoulders / hips are placed from stick proportions (`guessed`). Fallback `method: 'line'` = line of action (head at the upper end, one leg along the line). Joints `JOINTS` (15), labels `JOINT_LABEL`, segments `BONES`. Sides follow the **front-view convention**: the figure's left is on the screen right; the lift swaps them for a back view.
- `lift.js`: joints → rays of the stored camera → plane through the hips facing the camera; scale = second largest drawn/real bone ratio; depth per bone `sqrt(L² − (l/s)²)` (Taylor). Sign: depth hints (cloud) > prior in the body frame (knees / hands forward, spine and head slightly forward, the shin always on the knee-bending side) > `flips` (`arm.L/R`, `leg.L/R`, `torso`). Body yaw: `facing` (`auto` = from the drawn hip / shoulder widths + the side the limbs reach, `front`, `q-left`, `p-left`, `q-right`, `p-right`, `back`) on `ch.root.rotation.y`. Pose: `PoseRig.rotateControl` (anatomical limits) — pelvis 40 % of the tilt, abdomen / chest the rest (leftover back on the pelvis), neck / head, each limb aimed upper → twist about its axis so the hinge bends in the drawn plane → lower, twice.
- `apply` = ONE undo step `'posa da schizzo'` (`app.history.batch`): `posing.resetPose` (contacts released, seat mark cleared) → lift → `posing.dropToGround` (option **Appoggia a terra**) → `ch.data.sketch` = packed pad state `{v:1, aspect, cam, strokes (flat, RDP 0.0015, ≤ 60), joints, guessed, manual, facing, flips, depth, ground, name, method}` (saved with the character, restored by undo / load, reopened by the pad).
- `pad.js` (`.pv-sk`, fixed, z-index 50, `data-pv-chrome`): Disegna / Correggi punti (48 px joint targets, name over the finger), Annulla tratto, Cancella, Vista menu, Avanti / dietro menu (+ Appoggia a terra, Scambia sinistra e destra), Interpreta con Claude, Applica. Pen palm rejection (after a pen stroke fingers do not draw). Android back closes it. Joints moved by hand survive re-recognition after new strokes.
- `cloud.js` (opt-in): same configuration as the voice cloud mode — `CLOUD_MODEL` of `voice/cloud.js`, the key of `posaviva.voice` (voice settings, never in the repo), SDK in the browser, `messages.parse` + `zodOutputFormat`, effort low. Sends a 512 px PNG of the strokes + the offline guess (image coordinates); answer `{name, facing, joints: {head, neck, shoulder_L…: {x, y, z}}}` checked by `validate` and mapped back; a `back` answer is converted to the front-view convention. Without a key: a toast with **Impostazioni**, the offline result stays.

### Voice (H30) — `voice/choose.js`, `voice/ui.js`
- **Hold to talk**: press and hold the mic FAB (300 ms): the panel opens listening (`.pv-vc-fab.holding`), release = `speech.stop()` and the final transcript runs; a short tap behaves as before. `ui.holdToTalk {holding, end(cancel)}`.
- **Chooser**: the offline parser marks targets it had to guess (`guess: true`: several matches, no ordinal, none selected; kept by `normalizePlan`). Before execution `disambiguate(app, eng, plan)` (also `app.voice.disambiguate(plan)`) asks «Quale intendi?» (`kit.stageMenu`, candidates with «a sinistra / al centro / a destra», «più vicino / lontano») for guessed character / prop / animal targets, `it` (first clause) and `selected` with nothing selected; the pick is written as `id`; dismissing it = the command does not run. Targets after a clause that creates things are not checked.
- **Tap chooser**: tap handler priority 12 — two characters hit within 0.25 m of depth and neither selected → «Chi vuoi selezionare?». Uses the new `app.posing.pickAll(ndc)` (every character under the point, nearest first).

## Tracce di scena e letto vero (G26, G27)

### traces/ — tool Aspetto › Tracce (`id 'traces'`), `app.traces`
- State `ch.data.traces = {layers: {target: [[legs, arms, head, torso] × 6]}, strokes: {target: [[type, r, u, v, …]]}}`; target `'body'` or a garment id; types (index) `dust mud blood wear wet soot`, stroke type 6 = erase; u, v, r quantised to 1/4096. Saved with the character; `deserializeCharacter` → `refresh(ch)` (cheap, idempotent); clothing `built` / `change` re-bind rebuilt garment meshes.
- Rendering (`traces/shader.js`): a `materials.specFilters` entry adds `traces: TraceSet` to the skin / cloth specs of a mesh with `userData.pvTraces`; a `materials.specHooks` entry adds the `pv-traces` onBeforeCompile hook (not in 'lines'). Amounts and painted masks are uniforms of the set (`pvTrAmt[6]`, `pvTrA/B`, `pvTrK`): edits never compile programs (one extra program per traced kind and style, kept while the character lives). Attribute `pvTrR` (legs, arms, head, low) from the skin weights (`traces/regions.js`; the body's is shared as `model._pvTrR`). Garments read uv1 (atlas) and tear (`discard`) with strong wear; skin gets scrapes.
- API: `set(ch, {target: 'all'|'body'|id, type, region: 'legs'|'arms'|'head'|'torso'|'all', amount}, label|false)`, `get`, `clear(ch, target, type, label)`, `look(ch, id, label)` (LOOKS `battaglia pioggia incendio fango deserto pulito`), `has`, `targets(ch)`, `setPaint({on, type, erase, size (m), target})`. A call with a label is ONE step (`app.history.batch`). Paint mode: window capture pointer listeners raycast the selected character (uv / uv1; brush radius from the hit triangle), masks 512² (body) / 256² (garments); one drag = one step; a tap handler (priority 100) swallows taps while painting.
- `render/materials.js` extension points: `specFilters`, `specHooks`, exported `addHook`; the spec key maps `v.isTraceSet` to its id.

### bedding/ — `app.bedding`
- Bed type `letto` params (`props/gen/furniture.js`): `cover` `coperta|piumone|lenzuolo|nessuna|fissa` (`fissa` = the old static blanket), `coverTo` `piedi|vita|petto|spalle`, `tuck` (Rimbocca). Non-`fissa` beds are built with soft pillows (role `pillow`, `pillowGeo`) and no blanket, and set `prop.info = {W, L, top, mattress}` (`Prop.rebuild` keeps `parts.$info`; keys starting with `$` are not roles).
- The cover is a mesh under `prop.pivot`, not in `prop.meshes` (placement rays ignore it; `userData.bedding`). Drape: 3 cm heightfield of mattress + pillows + skinned bodies of the characters on the bed (pelvis over the mattress at `top-0.2..top+0.32`), membrane relaxation with a sag per cover type, then the cloth is laid by arc length per row (tenting shortens the side drop), hangs at the sides / foot or tucks under the mattress, rumples when `made` is off, quilting for the duvet, folded-back top sheet with Rimbocca. Pillows are dented in place under each head (`userData.pvRest`). Recomputed from a per-frame signature (bed params and placement, character placement, pose / shape events), throttled to ~8/s; never per frame otherwise.
- API: `bedOf(ch)`, `set(bed, patch, label)` (one step), `flush()`. Voice (`bedding/voice.js`): "rimbocca le coperte", "copri Anna fino alle spalle", "metti il piumone", "togli la coperta", "disfa / rifai il letto".

### Gravity hair (`hair/physics.js`, `hair/rig.js`)
- `GuideSolver.iterate` scales the pull to the styled shape by the head's uprightness (`-gravity.y` in head space: 1 upright → 0.12 lying or upside down): long hair falls with gravity.
- `BodyColliders.groundY` (world): the rig sets it before `update(false)` from `_supportY()`, a downward ray from the head centre against `app.props.meshes` (only when the head is tilted), else the floor (`app.landscapes.heightAt`). It is part of the re-solve signature, so a lying head spreads its hair on the pillow / mattress / floor.

### Voice and guide
- `traces/voice.js` on `app.direction.registerVoice` (priority 3): "sporca di fango le gambe di Marco", "sangue sul viso di lui", "strappa i jeans di Luca", "Anna è bagnata fradicia", "Marco dopo la battaglia", "pulisci Anna"; sentences that add someone ("metti una donna bagnata…") go to the scene parser. Bed matcher priority 4.
- Guide topics `tracce` (aspetto), `letto` (scena).

## Sea (Mare) — `web/src/sea/`
The sea is a **landscape preset family** (group `'mare'` of Paesaggi) plus a module `sea` (after `landscapes` in `main.js`).
- Files: `waves.js` (Gerstner field, pure math: `makeWaves({state, seed, wind, calm})` -> `{displace, height, normal, foam, fade}`; `SEA_STATES` calmo / mosso / tempesta, `canonSea(text)`), `ocean.js` (`Ocean`: surface mesh + underwater look, owned by the landscape `Environment` as `env.ocean`), `presets.js` (`SEA_PRESETS`: `mare_aperto`, `veliero`, `barca_remi`, `sottacqua`), `types.js` (prop types, category `'mare'`), `index.js` (`app.sea`, floating, swimming, helm / oars, voice).
- Landscape hooks (landscapes/): the resolved spec gains `sea` (cleanSpec / resolve; drawn last and only for group `mare`, so other presets keep their seeds); a preset sets `g.ocean = {state, seed, wind, level, ground: 'surface'|'seabed', calm: [rects where the waves fade], holes: [ellipses where the surface sinks, inside hulls], seabed(x, z)}` and `g.flatStage = false`; `_envDesc` passes it as `desc.ocean`; `Gen.add(…, {tilt: [nx, nz]})` tilts an item on the wave (props rotate `'YXZ'`); `setAtmosphere({sea})` changes the waves in place (one step `'mare'`); `heightAt` = max(terrain, wave surface) on open water when `ground === 'surface'` (decks win), so props dragged on the sea ride the waves; the manager dispatches **`beforecommit` `{what: 'generate'|'atmosphere'|'saved'}`** right before its commit (sea: characters / floating props re-placed inside the same undo step); presets may carry `paint(ctx2d)` for their card thumbnail.
- Ocean: polar grid (0.28–0.35 m near the stage, 128 / 192 segments by tier), vertex colours (deep water, crests, Jacobian foam), managed material kind `'ground'` (`isGround`, `noBounds`), ripple normal map, low roughness (cheap reflections), horizon through the landscape fog (`fogScale` 1.25 / 1.8). Static (rendering stays on demand). A render hook compares the camera with the surface: **underwater** = own `FogExp2` + background (style-aware: none in `lines`, grey in `clay`), sky hidden, BackSide underside of the surface, a `HemisphereLight` fill (always present, intensity 0 above water: no recompiles), lazily built FX (caustics on the floor, light shafts, particles, bubbles from submerged heads; `userData.export`). App event `{type: 'underwater', on}`.
- Props (`sea_*`): `veliero` (hull, planked deck, bulwark + railing posts, 1–3 masts with yards, square sails spiegate / raccolte, jib, shrouds and stays, bowsprit; `heavy`, afford `floor`), `timone` (wheel in the XY plane facing +Z, `HELM` dims, param `turn`), `barca` (rowboat, origin on the floorboards, `ROWBOAT`, oars `acqua|alzati|nessuno`, `oarPoints(params)`), `salvagente`, `barile`, `cima`, `ancora`, `alga`, `corallo`. `type.float = {draft, fixed?}` marks floating types.
- `app.sea`: `states, active, state, underwater, level, heightAt, normalAt, inWater(ch), setState(id), float(target), swim(ch, kind), grabHelm(ch, helm?), releaseHelm(ch), takeOars(ch, boat?), dive(on)`; every action is one undo step (through `app.objectActions.runStep`).
- Swimming: pose category `water` (**In acqua**): `swim` Nuota, `float_back` Galleggia, `tread` Sta a galla, `dive` Si immerge (`ground: false`). When a character's preset mark becomes one of them (any source: panel, voice), the sea `pose` listener puts it at the waterline (hips / head referenced) in the same step; on the sea floor (`ground: 'seabed'`) swimmers stay off the sand.
- Buoyancy (render hook, every 350 ms): head under water -> `ch.buoyancy = 1` (hair physics: gravity reversed at 0.6, no floor; `hair/physics.js`); hips under water -> `GarmentRuntime.float = 1` (skirt tubes lift and flare like a bell in rest space; `clothing/assemble.js _legPass`); a synthetic `pose` event `{reason: 'buoyancy'}` re-solves both. Runtime only (derived from the scene).
- Object actions: `app.objectActions.registerProvider({items(target, actor, hit), voiceMatch(norm, text), voiceRun(match)})` (new in props/actions.js: items run as one step, provider voice matchers run first), `fail(msg)`, `runStep(label, fn)`. Sea items: **Prendi il timone** / **Lascia il timone** (stand at the wheel, `pinTo` both hands on the rim at the spokes nearest to 10 and 2 o'clock, target the helm prop, `handShape('afferra')`), **Prendi i remi** (sit_chair at the thwart height facing the stern, hands pinned on the oar handles), **Galleggia sulle onde**.
- Voice (offline, provider): «mare calmo / mosso / in tempesta» (creates Mare aperto when there is no sea), «Anna nuota / galleggia / sta a galla / si immerge», «prendi / lascia il timone», «Marco rema», «vai sott'acqua» / «torna in superficie». Landscape requests («una nave in mezzo al mare in tempesta», «un fondale sott'acqua») go through the landscape parser (preset tags + `canonSea` on the place text).
- Guide: chapter `mare`, topics `mare`, `nuotare`, `sottacqua`, `timone`.

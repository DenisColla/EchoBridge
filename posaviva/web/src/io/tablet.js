// "Invia al tablet": the last exported images reach a tablet on the same Wi-Fi.
// APK: the files are staged in the app cache and a small LAN HTTP server (Android
// TabletServer) serves them as a page with download links; the dialog shows its URL and a
// QR code (io/qr.js, generated offline). "Condividi…" opens the Android share sheet with
// the same files. The server stops when the dialog closes.
// Browser build (no bridge): the files are shared with the Web Share API or downloaded.
import { h, icon, button, toast, haptic, modal } from '../ui/kit.js';
import { qrSvg } from './qr.js';
import { stamp, blobBase64 } from './exporter.js';
import { busy } from './sheets.js';

const bridge = () => window.AndroidBridge;
export const hasTabletServer = () => typeof bridge()?.tabletStart === 'function';

/** canvas -> PNG Blob */
export const pngBlob = (canvas) => new Promise((r) => canvas.toBlob(r, 'image/png'));

const fmtSize = (n) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1048576).toFixed(1).replace('.', ',')} MB`);

/**
 * Opens the "Invia al tablet" dialog.
 * files: [{name, blob}] (default: the last export, else a fresh "Scena completa" at 2×).
 */
export async function openTablet(ctx, files = null) {
  const { exporter } = ctx;
  if (!files?.length) files = exporter.lastExports?.length ? exporter.lastExports : null;
  if (!files?.length) {
    const b = busy('Preparo l\'immagine…');
    try {
      await new Promise((r) => setTimeout(r, 30));
      const canvas = await exporter.capture({ scale: 2 });
      const blob = await pngBlob(canvas);
      if (!blob) throw new Error('immagine troppo grande');
      files = [{ name: `${stamp()}.png`, blob }];
      exporter.lastExports = files;
    } catch (e) {
      b.close();
      toast(`Impossibile preparare l'immagine: ${e.message || e}`, { kind: 'error' });
      return null;
    }
    b.close();
  }

  const list = h('div', { class: 'pv-io-tablet-files' }, ...files.map((f) => h('div', { class: 'pv-io-tablet-file' },
    icon('image', 18), h('span', { class: 'name' }, f.name), h('span', { class: 'size' }, fmtSize(f.blob.size)))));

  // ---- browser build: no LAN server, share or download
  if (!hasTabletServer()) {
    const share = async () => {
      const fl = typeof File === 'function' ? files.map((f) => new File([f.blob], f.name, { type: f.blob.type || 'image/png' })) : [];
      if (fl.length && navigator.canShare?.({ files: fl })) {
        try { await navigator.share({ files: fl, title: 'PosaViva' }); return; } catch (e) { if (e?.name === 'AbortError') return; }
      }
      download();
    };
    const download = () => { for (const f of files) exporter._download(f.blob, f.name); toast(files.length > 1 ? `${files.length} file scaricati` : 'File scaricato', { kind: 'ok' }); };
    return modal({
      title: 'Invia al tablet', icon: 'tablet', kind: 'sheet', className: 'pv-io-tablet',
      body: h('div', {}, h('p', { class: 'pv-io-note' }, 'Il collegamento diretto via Wi-Fi è disponibile nell\'app Android. Qui puoi condividere o scaricare i file.'), list),
      actions: [{ label: 'Scarica', icon: 'download', variant: 'ghost', onClick: () => { download(); return false; } },
        { label: 'Condividi…', icon: 'share', variant: 'primary', onClick: () => { share(); return false; } }],
    });
  }

  // ---- APK: stage the files and start the LAN server
  const b = busy('Preparo il collegamento…');
  let res;
  try {
    await new Promise((r) => setTimeout(r, 30));
    bridge().tabletClear();
    for (const f of files) {
      const r = String(bridge().tabletAddFile(await blobBase64(f.blob), f.name, f.blob.type || 'image/png') || '');
      if (!r.startsWith('ok')) throw new Error(r.replace(/^error:/, '') || 'file non salvato');
    }
    res = JSON.parse(String(bridge().tabletStart() || '{}'));
  } catch (e) {
    res = { ok: false, error: e.message || String(e) };
  }
  b.close();

  const shareBtn = button({ label: 'Condividi…', icon: 'share', onClick: () => { haptic('tick'); bridge().tabletShare?.(); } });
  let body;
  if (res?.ok && res.url) {
    const qr = h('div', { class: 'pv-io-tablet-qr', 'aria-label': 'Codice QR dell\'indirizzo' });
    try { qr.innerHTML = qrSvg(res.url, { px: 5 }); } catch { qr.replaceChildren(icon('warning', 30)); }
    body = h('div', { class: 'pv-io-tablet-body' },
      qr,
      h('div', { class: 'pv-io-tablet-info' },
        h('p', { class: 'pv-io-tablet-step' }, '1. Collega il tablet alla stessa rete Wi-Fi del telefono.'),
        h('p', { class: 'pv-io-tablet-step' }, '2. Inquadra il codice con la fotocamera del tablet, oppure scrivi l\'indirizzo nel browser:'),
        h('div', { class: 'pv-io-tablet-url', title: 'Indirizzo' }, res.url),
        list,
        h('p', { class: 'pv-io-note' }, 'Il collegamento resta attivo finché questa finestra è aperta.')));
  } else {
    const msg = res?.error === 'no_network'
      ? 'Nessuna rete Wi-Fi: collega il telefono a una rete Wi-Fi (o attiva l\'hotspot) e riprova, oppure usa «Condividi…».'
      : `Impossibile avviare il collegamento${res?.error ? ` (${res.error})` : ''}. Usa «Condividi…».`;
    body = h('div', {}, h('p', { class: 'pv-io-note warn' }, msg), list);
  }
  body.appendChild(h('div', { class: 'pv-io-tablet-actions' }, shareBtn));
  const m = modal({
    title: 'Invia al tablet', icon: 'tablet', kind: 'sheet', className: 'pv-io-tablet', body,
    actions: [{ label: 'Chiudi', variant: 'primary', value: 'close' }],
    onClose: () => { try { bridge().tabletStop(); } catch { /* ignore */ } },
  });
  if (res?.ok) haptic('success');
  return m;
}

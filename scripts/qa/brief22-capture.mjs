import fs from 'node:fs';
import path from 'node:path';

/**
 * BRIEF22: the top-bar usage chip and its popover, per theme and width. Synthetic fixture (usage-fixture.ts
 * usageFixture22) shaped like the owner's screenshot; a visual comparison only, never live quota.
 * Writes <tag>/<theme>/w<width>-{bar,chip,pop}.png and an inspection JSON with the geometry checks.
 */
export async function captureUsage({ send, evaluate, nav, sleep, selectedUrl: terminalUrl, outDir, tag, state, errors, sizes, selectedSizes, settle }) {
  // The 개요 tab: its top bar keeps the chip on a phone too (the terminal tucks it into the drawer below 720px).
  const selectedUrl = terminalUrl.replace('?hub=msg', '?hub=home');
  const manifest = { tag, fixture: state.usageFixture, clock: state.usageClock, provenance: 'Synthetic visual comparison only; does not prove live quota or refresh.', views: {}, errors };
  const shot = async (file, clip) => {
    const result = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false, ...(clip ? { clip: { ...clip, scale: 1 } } : {}) });
    if (!result.result?.data) throw new Error('Missing screenshot: ' + file);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, Buffer.from(result.result.data, 'base64'));
  };
  const box = (sel) => evaluate(`(() => {const e=document.querySelector(${JSON.stringify(sel)});if(!e)return null;const r=e.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height};})()`);
  const pad = (b, p, size) => { const x = Math.max(0, Math.floor(b.x - p)), y = Math.max(0, Math.floor(b.y - p)); return { x, y, width: Math.min(size.width - x, Math.ceil(b.width + 2 * p)), height: Math.min(size.height - y, Math.ceil(b.height + 2 * p)) }; };
  for (const theme of (process.env.THEMES || 'dark').split(',')) {
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
    for (const sizeName of selectedSizes) {
      const size = sizes[sizeName];
      if (!size) throw new Error('Unknown viewport: ' + sizeName);
      const dir = path.join(outDir, tag, theme);
      await send('Emulation.setDeviceMetricsOverride', { width: size.width, height: size.height, deviceScaleFactor: size.scale, mobile: size.mobile });
      await send('Emulation.setTouchEmulationEnabled', { enabled: size.mobile });
      await nav(selectedUrl); await sleep(settle);
      await evaluate('localStorage.clear(); true');
      await nav(selectedUrl); await sleep(settle);
      await evaluate('document.fonts.ready.then(() => true)');
      const key = `${theme}-w${size.width}`;
      const bar = await box('.topbar');
      const chip = await box('button.usage-strip');
      if (!chip || chip.width === 0) { errors.push({ kind: 'missing-chip', key }); continue; }
      if (bar) await shot(path.join(dir, `w${size.width}-bar.png`), { x: 0, y: 0, width: size.width, height: Math.ceil(bar.y + bar.height) });
      await shot(path.join(dir, `w${size.width}-chip.png`), pad(chip, 8, size));
      await evaluate(`document.querySelector('button.usage-strip').click(); true`);
      await sleep(400);
      const geometry = await evaluate(`(() => {
        const panel=document.querySelector('.usage-strip-pop'); if(!panel)return null;
        const r=panel.getBoundingClientRect();
        const chip=document.querySelector('button.usage-strip').getBoundingClientRect();
        // Korean text stacked one glyph per line: a text box much taller than wide with a short line.
        const stacked=[...panel.querySelectorAll('*')].filter(e=>e.childNodes.length&&[...e.childNodes].some(n=>n.nodeType===3&&n.textContent.trim().length>1)).filter(e=>{const q=e.getBoundingClientRect();const lh=parseFloat(getComputedStyle(e).lineHeight)||16;return q.height>lh*2.2&&q.width<lh*2.5;}).map(e=>e.textContent.trim().slice(0,20));
        return {x:r.x,y:r.y,width:r.width,height:r.height,viewport:{width:innerWidth,height:innerHeight},
          chip:{x:chip.x,width:chip.width,right:chip.right},
          documentOverflow:document.documentElement.scrollWidth>innerWidth,
          panelInside:r.left>=0&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1,
          panelHorizontalOverflow:panel.scrollWidth>panel.clientWidth+1,
          panelScrolls:panel.scrollHeight>panel.clientHeight+1,
          stacked,
          text:panel.innerText,
          rows:[...panel.querySelectorAll('[data-testid^="pop-"]')].filter(e=>/^pop-(a|b|c|gpt|g1|g2|x1|x2)$/.test(e.dataset.testid)).map(e=>e.dataset.testid.slice(4)),
          loginButtons:[...panel.querySelectorAll('button')].filter(e=>e.textContent.trim()==='로그인').length};
      })()`);
      manifest.views[key] = geometry;
      if (!geometry) { errors.push({ kind: 'missing-popover', key }); continue; }
      await shot(path.join(dir, `w${size.width}-open.png`));
      await shot(path.join(dir, `w${size.width}-pop.png`), pad({ x: Math.min(geometry.x, geometry.chip.x), y: 0, width: Math.max(geometry.x + geometry.width, geometry.chip.right) - Math.min(geometry.x, geometry.chip.x), height: geometry.y + geometry.height }, 10, size));
      geometry.passed = !geometry.documentOverflow && geometry.panelInside && !geometry.panelHorizontalOverflow && geometry.stacked.length === 0 && geometry.rows.length === 8;
    }
  }
  manifest.passed = errors.length === 0 && Object.values(manifest.views).every((v) => v && (tag.includes('before') || v.passed));
  if (!manifest.passed) errors.push({ kind: 'brief22-check' });
  fs.mkdirSync(path.join(outDir, tag), { recursive: true });
  fs.writeFileSync(path.join(outDir, tag, 'inspection.json'), JSON.stringify(manifest, null, 2) + '\n');
}

// Badges end to end at 390x844: an exploration -> Ready reports the child's explicit actions -> the TAKY central
// badge server awards -> "새 배지" card -> 배지 도감 shows it earned. With TAKY_BADGE_API set, Ready talks to a real
// TAKY Mobile badge handler; otherwise a small in-test stand-in answers like it.
const { test, expect } = require('@playwright/test');
const BASE = process.env.RS_BASE || 'http://127.0.0.1:4173/';
const API = process.env.TAKY_BADGE_API || 'https://taky-central.test/';
const SHOTS = process.env.RS_SHOTS || '';

const PROFILE = { name: '김하늘', nickname: '별이', guide: 'dubi', guideNick: '', photo: '', avatar: '', character: 'A', hood: 'navy', item: 'compass',
  vibe: 'curious', vibes: ['curious', 'calm', 'bold'], theme: '항해', island: '반짝이는 섬', camp: '하늘빛 캠프', voice: false, recPrefix: '' };

function standIn() {
  const awards = new Map(); // slot -> Set(event_id)
  const art = new URL('assets/icon-192.png', BASE).href;
  const view = slot => ({ slot, badge_id: 'BDG-DRAFT-' + String(slot).padStart(3, '0'), title: '배지 ' + slot, detail: '테스트 배지', category: 'POCKET', nature: '스스로',
    app_id: 'READY_SET', art_url: art });
  return body => {
    if (body.action === 'LIST') {
      const badges = Array.from({ length: 60 }, (_, i) => { const n = (awards.get(i + 1) || new Set()).size; return Object.assign(view(i + 1), { earned: n > 0, count: n, tier: n ? 'GREEN' : null, stars: Math.max(0, n - 1) }); });
      return { ok: true, total: 60, earned: badges.filter(b => b.earned).length, badges };
    }
    return { ok: true, results: body.observations.map(o => {
      const slot = +o.event_id.split(':b')[1]; const set = awards.get(slot) || new Set(); const dup = set.has(o.event_id); set.add(o.event_id); awards.set(slot, set);
      return { event_id: o.event_id, ok: true, matched: [Object.assign(view(slot), { first: !dup && set.size === 1, duplicate: dup, count: set.size, tier: 'GREEN', stars: set.size - 1 })] };
    }) };
  };
}

test('an exploration earns badges and the codex shows them (390x844)', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  const sent = [];
  const fake = standIn();
  if (!process.env.TAKY_BADGE_API) {
    await page.route(API + 'api/family/badges', async route => {
      const body = JSON.parse(route.request().postData() || '{}'); if (body.action === 'OBSERVE') sent.push(...body.observations);
      await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(fake(body)) });
    });
  } else page.on('request', r => { if (r.url().endsWith('/api/family/badges') && r.method() === 'POST') { const b = JSON.parse(r.postData() || '{}'); if (b.action === 'OBSERVE') sent.push(...b.observations); } });
  await ctx.addInitScript(p => { try { localStorage.setItem('taky.familySignin.centralCheckedAt', String(Date.now()));
    if (!localStorage.getItem('rs2:state:v1')) localStorage.setItem('rs2:state:v1', JSON.stringify({ profile: p })); } catch {} }, PROFILE);
  await page.goto(BASE); await page.waitForTimeout(500);
  const join = () => page.evaluate(api => {
    const b64 = o => btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const tok = 'eyJhbGciOiJub25lIn0.' + b64({ exp: Math.floor(Date.now() / 1000) + 3600, sub: 'kid' }) + '.sig';
    window.TAKY_FAMILY_RUNTIME = { apiBaseUrl: api, getToken: async () => tok, getFamilyId: async () => 'fam1',
      currentSession: async () => ({ self_member_id: 'kid1', authorized_member_ids: ['kid1'] }) };
    window.dispatchEvent(new Event('taky-central-auth-ready'));
  }, API);
  const tap = async sel => { await page.locator(sel).first().click(); await page.waitForTimeout(150); };
  const shot = async name => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };

  // codex before joining asks to join; after joining it is empty 0/60
  await tap('[data-act=nav][data-to="settings"]'); await tap('[data-act=nav][data-to="badges"]');
  await expect(page.locator('.badges .empty b')).toContainText('가족 탐험대에 합류하면');
  await join();
  await expect(page.locator('.bdg')).toHaveCount(60);
  await expect(page.locator('.bdg.on')).toHaveCount(0);
  await expect(page.locator('.bdg-prog b')).toHaveText('0');
  await shot('01-codex-empty');

  // an exploration: one task with what exactly to do, 10 minutes, quiet music
  await tap('[data-act=goSetup]');
  await tap('[data-act=cat][data-cat="재능"]'); await tap('[data-act=opt][data-it="수학"]'); await tap('[data-act=sheetDone]');
  await page.fill('.task-item input', '익힘책 24~25쪽');
  await tap('[data-act=time][data-t="10"]'); await tap('[data-act=bgm][data-k="off"]');
  await tap('[data-act=toSetup2]'); await tap('[data-act=start]'); await page.waitForTimeout(800);
  await tap('[data-act=endAsk]'); await tap('[data-act=outcome][data-k="COMPLETED"]');
  // the end sheet offers "이번 탐험에서 해낸 것" chips; one task -> no 어려운/쉬운 것부터; the sheet fits the phone
  await expect(page.locator('.did-chips button')).toHaveCount(9);
  await expect(page.locator('.did-chips button.on')).toHaveCount(0);
  await tap('[data-act=did][data-k="REREAD"]'); await tap('[data-act=did][data-k="CHECK"]'); await tap('[data-act=did][data-k="RESIST"]'); await tap('[data-act=did][data-k="RESIST"]');
  await expect(page.locator('.did-chips button.on')).toHaveCount(2);
  const pop = await page.locator('.overlay .pop').boundingBox(); expect(pop.y).toBeGreaterThanOrEqual(0); expect(pop.y + pop.height).toBeLessThanOrEqual(844);
  await shot('01b-end-sheet');
  await tap('[data-act=finish]');
  for (let i = 0; i < 12 && await page.locator('[data-act=rvSkip], [data-act=rvClose]').count(); i++) { await page.locator('[data-act=rvSkip], [data-act=rvClose]').first().click(); await page.waitForTimeout(250); }

  // the server answered: new-badge cards, one after another, then the codex
  await expect(page.locator('.bdg-card.new')).toBeVisible();
  await expect(page.locator('.bdg-card small')).toHaveText('새 배지를 받았어요!');
  await page.waitForTimeout(900); await shot('02-new-badge');
  const box = await page.locator('.bdg-card').boundingBox(); expect(box.y).toBeGreaterThanOrEqual(0); expect(box.y + box.height).toBeLessThanOrEqual(844);
  expect(await page.evaluate(() => { const i = document.querySelector('.bdg-card img'); return i.complete && i.naturalWidth > 0; })).toBe(true);
  const slots = sent.map(o => +o.event_id.split(':b')[1]).sort((a, b) => a - b);
  expect(slots).toEqual([5, 13, 14, 19, 34, 48, 49]); // wrote the detail, one task, fast + checked, quiet, reread, nothing left, 10-minute mission
  for (let i = 0; i < 10 && await page.locator('.bdg-card').count(); i++) await tap('.bdg-card [data-act=badgeNext]');
  await expect(page.locator('.screen.badges')).toBeVisible();
  await expect(page.locator('.bdg.on')).toHaveCount(7);
  await expect(page.locator('.bdg-prog b')).toHaveText('7');
  await shot('03-codex-earned');
  // the codex fits the phone: no sideways overflow, grid scrolls inside the screen
  expect(await page.evaluate(() => document.scrollingElement.scrollWidth <= innerWidth && document.scrollingElement.scrollHeight <= innerHeight + 1)).toBe(true);
  await tap('[data-act=badgeOnly][data-k="EARNED"]'); await expect(page.locator('.bdg')).toHaveCount(7);
  await tap('.bdg.on'); await expect(page.locator('.bdg-card h3')).not.toHaveText('아직 숨겨진 배지'); await shot('04-badge-detail');
  await tap('.bdg-card [data-act=badgeNext]');
  await tap('[data-act=badgeOnly][data-k="LOCKED"]'); await expect(page.locator('.bdg')).toHaveCount(53);
  await tap('.bdg'); await expect(page.locator('.bdg-card h3')).toHaveText('아직 숨겨진 배지'); await expect(page.locator('.bdg-card .bdg-how')).toBeVisible();
  await shot('05-locked-detail'); await tap('.bdg-card [data-act=badgeNext]');

  // offline-first: a report made before joining waits and leaves once the family session is there, exactly once
  expect(await page.evaluate(() => RsBadges.pending())).toBe(0);
  expect(errors).toEqual([]);
  await ctx.close();
});

// 하나 더 + the child's own reports: two planned tasks done one after another, then an extra it picks itself,
// then 딴생각 알아채고 복귀 / 이해한 걸 한 줄로 / 어려운 것부터 on the end sheet.
test('하나 더 and the end-sheet reports reach the badge server (390x844)', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  const sent = []; const fake = standIn();
  if (!process.env.TAKY_BADGE_API) {
    await page.route(API + 'api/family/badges', async route => {
      const body = JSON.parse(route.request().postData() || '{}'); if (body.action === 'OBSERVE') sent.push(...body.observations);
      await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(fake(body)) });
    });
  } else page.on('request', r => { if (r.url().endsWith('/api/family/badges') && r.method() === 'POST') { const b = JSON.parse(r.postData() || '{}'); if (b.action === 'OBSERVE') sent.push(...b.observations); } });
  await ctx.addInitScript(p => { try { localStorage.setItem('taky.familySignin.centralCheckedAt', String(Date.now()));
    if (!localStorage.getItem('rs2:state:v1')) localStorage.setItem('rs2:state:v1', JSON.stringify({ profile: p })); } catch {} }, PROFILE);
  await page.goto(BASE); await page.waitForTimeout(500);
  await page.evaluate(api => {
    const b64 = o => btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const tok = 'eyJhbGciOiJub25lIn0.' + b64({ exp: Math.floor(Date.now() / 1000) + 3600, sub: 'kid' }) + '.sig';
    window.TAKY_FAMILY_RUNTIME = { apiBaseUrl: api, getToken: async () => tok, getFamilyId: async () => 'fam1',
      currentSession: async () => ({ self_member_id: 'kid1', authorized_member_ids: ['kid1'] }) };
    window.dispatchEvent(new Event('taky-central-auth-ready'));
  }, API);
  const tap = async sel => { await page.locator(sel).first().click(); await page.waitForTimeout(150); };
  const shot = async name => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };

  await tap('[data-act=goSetup]');
  await tap('[data-act=cat][data-cat="재능"]'); await tap('[data-act=opt][data-it="수학"]'); await tap('[data-act=opt][data-it="연산"]'); await tap('[data-act=sheetDone]');
  await tap('[data-act=time][data-t="15"]'); await tap('[data-act=bgm][data-k="nature"]'); await tap('[data-act=toSetup2]'); await tap('[data-act=start]'); await page.waitForTimeout(800);
  // 다 했어요 -> next, 다 했어요 -> the end sheet with everything answered
  await tap('[data-act=taskAsk]'); await tap('[data-act=taskDone]');
  await tap('[data-act=taskAsk]'); await tap('[data-act=taskDone]');
  await expect(page.locator('[data-act=extraAsk]')).toBeVisible();
  await tap('[data-act=extraAsk]'); await expect(page.locator('.extra-items button')).toHaveCount(6);
  await tap('[data-act=extraCat][data-c="영어"]'); await expect(page.locator('.extra-items button')).toHaveCount(4);
  await shot('06-extra-pick');
  await tap('[data-act=extraPick][data-it="단어 외우기"]');
  await expect(page.locator('.screen.focus .pill')).toContainText('단어 외우기'); // the timer keeps going on the extra
  await tap('[data-act=endAsk]');
  await tap('.o.ask [data-act=outcome][data-k="COMPLETED"]');
  await expect(page.locator('[data-act=did][data-k="HARD_FIRST"]')).toBeVisible(); // 2 planned tasks -> 어려운/쉬운 offered
  await tap('[data-act=did][data-k="NOTICE"]'); await tap('[data-act=did][data-k="HARD_FIRST"]'); await tap('[data-act=did][data-k="CONCEPT"]');
  await page.fill('.did-note', '세로셈은 일의 자리부터 더해요');
  await shot('07-end-reports');
  await tap('[data-act=finish]');
  await expect.poll(() => sent.length, { timeout: 8000 }).toBeGreaterThan(0);
  const slots = sent.map(o => +o.event_id.split(':b')[1]).sort((a, b) => a - b);
  for (const n of [8, 23, 32, 50]) expect(slots).toContain(n);
  expect(slots).not.toContain(51);
  // the record keeps the extra and still reads as a finished plan
  expect(await page.evaluate(() => { const r = JSON.parse(localStorage.getItem('rs2:state:v1')).records[0]; return [r.tasks.length, r.tasks.filter(t => t.extra).length, r.state]; }))
    .toEqual([3, 1, expect.stringMatching(/COMPLETE|FLOW/)]);
  expect(errors).toEqual([]);
  await ctx.close();
});

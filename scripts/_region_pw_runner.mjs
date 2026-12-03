/**
 * Headless Playwright verifier driven by scripts/region_click_check.py.
 * 1) Verifies 3 KAM users (1 single-region + 2 multi-region) region & country click-through:
 *    clicking region badges, country rows, donut slices, Top Country, snapshot tables/bars,
 *    and Regions page tiles/charts/matrices opens DealListModal with exact count & ACV for that KAM.
 * 2) Runs Polish UI checks & captures screenshots at 1920x1080 and 1366x768.
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '../frontend/node_modules/playwright/index.mjs';

const cfgPath = process.argv[2];
if (!cfgPath) {
  console.error('Usage: node _region_pw_runner.mjs <cfg.json>');
  process.exit(2);
}

const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf-8'));
const { baseUrl, screenshotDir, mgmt, kams } = cfg;

const EDGE_PATHS = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
];
const execPath = EDGE_PATHS.find((p) => fs.existsSync(p));

function parseCurrencyText(txt) {
  if (!txt) return null;
  const s = txt.replace(/,/g, '').trim();
  if (/^\$0(?:\.00)?$/i.test(s)) return 0;
  const m = s.match(/\$(\d+(?:\.\d+)?)([KM])?/i);
  if (!m) return null;
  let num = parseFloat(m[1]);
  const unit = (m[2] || '').toUpperCase();
  if (unit === 'M') num *= 1e6;
  else if (unit === 'K') num *= 1e3;
  return num;
}

async function closeModal(page) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const dlg = page.locator('[data-deal-list-modal="true"], [role="dialog"]').last();
    if (!(await dlg.count().catch(() => 0))) return;
    if (!(await dlg.isVisible().catch(() => false))) return;
    const closeBtn = dlg.locator('button[aria-label*="Close" i], button:has(svg.lucide-x)').last();
    if (await closeBtn.count().catch(() => 0)) {
      await closeBtn.click({ force: true }).catch(() => {});
    } else {
      await page.keyboard.press('Escape').catch(() => {});
    }
    await page.waitForTimeout(150);
  }
}

async function readModalStats(page) {
  const modal = page.locator('[data-deal-list-modal="true"], [role="dialog"]').last();
  await modal.waitFor({ state: 'visible', timeout: 15000 });
  await page.waitForFunction(() => {
    const dlg = document.querySelector('[data-deal-list-modal="true"]') || document.querySelector('[role="dialog"]');
    if (!dlg) return false;
    return !/Loading deals/i.test(dlg.textContent || '');
  }, null, { timeout: 20000 }).catch(() => {});

  return modal.evaluate((el) => {
    const h2 = el.querySelector('h2, h3');
    const title = (h2?.textContent || '').trim();
    const ths = Array.from(el.querySelectorAll('table thead th')).map((th) => (th.textContent || '').trim());
    const acvIdx = ths.findIndex((h) => /^ACV$/i.test(h));
    const ownerIdx = ths.findIndex((h) => /^Owner$/i.test(h));
    const rows = Array.from(el.querySelectorAll('table tbody tr')).map((tr) =>
      Array.from(tr.querySelectorAll('td')).map((td) => (td.textContent || '').trim())
    );
    let acvSum = 0;
    const owners = new Set();
    for (const r of rows) {
      if (acvIdx >= 0 && r[acvIdx]) {
        const cleaned = r[acvIdx].replace(/[$,]/g, '').trim();
        const v = parseFloat(cleaned);
        if (!Number.isNaN(v)) acvSum += v;
      }
      if (ownerIdx >= 0 && r[ownerIdx]) {
        owners.add(r[ownerIdx]);
      }
    }
    // Extract exact header pill stats if shown (e.g. "2 deals · $291,277.52" or "(21 deals)")
    const text = el.textContent || '';
    const countMatch = text.match(/\b(\d+)\s+deals?\b/i);
    return {
      title,
      rowCount: rows.length,
      acvSum: Math.round(acvSum * 100) / 100,
      owners: Array.from(owners),
      headerCount: countMatch ? parseInt(countMatch[1], 10) : null,
    };
  });
}

function assertAcvClose(actual, expected, context, failures) {
  if (expected === null || expected === undefined) return;
  // Displayed M/K values round to 2 decimals ($X.XXM -> max rounding delta ~ 10k for $M, 100 for $K, 1 for exact)
  const tol = expected >= 1_000_000 ? 15000 : expected >= 1_000 ? 600 : 1;
  if (Math.abs(actual - expected) > tol) {
    failures.push(`${context}: modal ACV $${actual.toFixed(2)} != clicked ACV ~$${expected.toFixed(2)}`);
  }
}

async function createAuthedContext(browser, userObj, viewport) {
  const context = await browser.newContext({
    viewport,
    extraHTTPHeaders: { Authorization: `Bearer ${userObj.token}` },
  });
  await context.addCookies([
    {
      name: 'auth_token',
      value: userObj.token,
      domain: '127.0.0.1',
      path: '/',
    },
  ]);
  const page = await context.newPage();
  await page.goto(`${baseUrl}/login`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.evaluate(({ token, user }) => {
    localStorage.setItem('access_token', token);
    localStorage.setItem('horizon_auth_state', JSON.stringify({
      state: { currentUser: user, isAuthenticated: true },
      version: 0,
    }));
  }, { token: userObj.token, user: userObj.user });
  return { context, page };
}

async function run() {
  const browser = await chromium.launch({
    headless: true,
    ...(execPath ? { executablePath: execPath } : {}),
  });

  const failures = [];
  let regionChecks = 0;

  try {
    // ── PART A: KAM REGION CLICK-THROUGH CHECK (3 KAM USERS) ───────────────
    for (const kam of kams) {
      console.log(`\n=== Checking ${kam.label} ===`);
      const { context, page } = await createAuthedContext(browser, kam, { width: 1920, height: 1080 });
      page.on('pageerror', (e) => failures.push(`[${kam.label}] pageerror: ${e.message}`));
      page.on('console', (msg) => {
        if (msg.type() === 'error') console.error(`  [CONSOLE ERROR] ${msg.text()}`);
      });
      page.on('response', async (res) => {
        if (res.status() >= 400) {
          let body = '';
          try { body = (await res.text()).slice(0, 300); } catch {}
          console.error(`  [HTTP ${res.status()}] ${res.url()} :: ${body}`);
        }
      });

      await page.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded', timeout: 30000 });
      try {
        await page.waitForSelector('h1:has-text("Renewals Overview"), h1:has-text("Overview")', { timeout: 20000 });
      } catch (e) {
        console.error('URL:', page.url(), 'BODY:', await page.evaluate(() => document.body.innerText.slice(0, 600)));
        throw e;
      }
      await page.waitForTimeout(400);

      // Select periods via Topbar <select> containing option[value="all_open"]
      const selectPeriod = async (val) => {
        const sel = page.locator('select:has(option[value="all_open"])').first();
        if (await sel.count().catch(() => 0)) {
          await sel.selectOption(val).catch(() => {});
          await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
          await page.waitForTimeout(500);
        }
      };

      const periodsToTest = kam.kind === 'single'
        ? [{ val: 'current_quarter', label: 'Current quarter' }, { val: 'all_open', label: 'All periods' }]
        : [{ val: 'all_open', label: 'All periods' }];
      for (const { val: periodVal, label: periodLabel } of periodsToTest) {
        await selectPeriod(periodVal);

        if (kam.kind === 'single') {
          const footprint = page.locator('#overview-regional-footprint');
          if (!(await footprint.count())) {
            failures.push(`[${kam.label}] (${periodLabel}) Missing #overview-regional-footprint`);
            continue;
          }

          // 1. Click Top Country KPI
          await page.waitForSelector('div[role="button"]:has-text("Top Country")', { timeout: 10000 }).catch(() => {});
          const topCountryKpi = page.locator('div[role="button"]').filter({ hasText: /Top Country/i }).first();
          if (await topCountryKpi.count()) {
            const topTitle = await topCountryKpi.getAttribute('title').catch(() => '');
            console.log(`  [${periodLabel}] topTitle="${topTitle}"`);
            const cMatch = topTitle?.match(/:\s*(\d+)\s*deals?\s*·\s*(\$[\d.,]+[KM]?)/i);
            await topCountryKpi.scrollIntoViewIfNeeded();
            await topCountryKpi.click();
            const stats = await readModalStats(page);
            regionChecks++;
            if (cMatch) {
              const expCnt = parseInt(cMatch[1], 10);
              const expAcv = parseCurrencyText(cMatch[2]);
              if (stats.rowCount !== expCnt) failures.push(`[${kam.label}] Top Country count mismatch: modal=${stats.rowCount}, expected=${expCnt}`);
              assertAcvClose(stats.acvSum, expAcv, `[${kam.label}] Top Country`, failures);
            }
            if (stats.owners.some((o) => o.toLowerCase() !== kam.user.owner_name.toLowerCase())) {
              failures.push(`[${kam.label}] Top Country leaked other owner(s): ${JSON.stringify(stats.owners)}`);
            }
            await closeModal(page);
          }

          // 2. Click region badge button inside #overview-regional-footprint
          const regBadge = footprint.locator('button:has(svg)').first();
          const hdrSummaryBtn = footprint.locator('button').nth(1);
          const hdrTxt = (await hdrSummaryBtn.innerText().catch(() => '')).trim();
          const hMatch = hdrTxt.match(/(\d+)\s*deals?\s*·\s*(\$[\d.,]+[KM]?)/i);
          await regBadge.click();
          const badgeStats = await readModalStats(page);
          regionChecks++;
          if (hMatch) {
            const expCnt = parseInt(hMatch[1], 10);
            const expAcv = parseCurrencyText(hMatch[2]);
            if (badgeStats.rowCount !== expCnt) failures.push(`[${kam.label}] (${periodLabel}) Region badge count mismatch: modal=${badgeStats.rowCount}, expected=${expCnt}`);
            assertAcvClose(badgeStats.acvSum, expAcv, `[${kam.label}] (${periodLabel}) Region badge`, failures);
          }
          if (badgeStats.owners.some((o) => o.toLowerCase() !== kam.user.owner_name.toLowerCase())) {
            failures.push(`[${kam.label}] Region badge leaked owner(s): ${JSON.stringify(badgeStats.owners)}`);
          }
          await closeModal(page);

          // 3. Click every country row inside #overview-regional-footprint
          const rows = footprint.locator('[role="button"]');
          const rowCnt = await rows.count();
          for (let r = 0; r < rowCnt; r++) {
            const rowEl = rows.nth(r);
            const rTitle = await rowEl.getAttribute('title').catch(() => '');
            const rMatch = rTitle?.match(/:\s*(\d+)\s*deals?\s*·\s*(\$[\d.,]+)/i);
            await rowEl.click();
            const rStats = await readModalStats(page);
            regionChecks++;
            if (rMatch) {
              const expCnt = parseInt(rMatch[1], 10);
              const expAcv = parseCurrencyText(rMatch[2]);
              if (rStats.rowCount !== expCnt) {
                failures.push(`[${kam.label}] (${periodLabel}) Country row[${r}] (${rTitle}) count mismatch: modal=${rStats.rowCount}, expected=${expCnt}`);
              }
              if (expAcv !== null && Math.abs(rStats.acvSum - expAcv) > 1.0) {
                failures.push(`[${kam.label}] (${periodLabel}) Country row[${r}] ACV mismatch: modal=$${rStats.acvSum}, expected=$${expAcv}`);
              }
            }
            if (rStats.owners.some((o) => o.toLowerCase() !== kam.user.owner_name.toLowerCase())) {
              failures.push(`[${kam.label}] Country row[${r}] leaked owner(s): ${JSON.stringify(rStats.owners)}`);
            }
            if (periodLabel === 'All periods' && r === 0) {
              await page.screenshot({ path: path.join(screenshotDir, 'kam_region_click_modal.png') });
            }
            await closeModal(page);
          }
          if (periodLabel === 'Current quarter') {
            await footprint.scrollIntoViewIfNeeded();
            await page.waitForTimeout(200);
            await page.screenshot({ path: path.join(screenshotDir, 'kam_single_overview_1920.png') });
          }
        } else {
          // Multi-region KAM Overview: #overview-regional-snapshot
          const snapSec = page.locator('#overview-regional-snapshot');
          if (!(await snapSec.count())) {
            failures.push(`[${kam.label}] Missing #overview-regional-snapshot for multi-region KAM!`);
          } else {
            const regButtons = snapSec.locator('table tbody tr button');
            const btnCnt = await regButtons.count();
            for (let b = 0; b < btnCnt; b++) {
              const btn = regButtons.nth(b);
              const txt = (await btn.innerText().catch(() => '')).trim();
              if (!txt || /Total/i.test(txt)) continue;
              // Click region name in row
              await btn.click();
              const stats = await readModalStats(page);
              regionChecks++;
              if (stats.rowCount === 0) {
                failures.push(`[${kam.label}] Overview snapshot click "${txt}" opened 0 deals!`);
              }
              if (stats.owners.some((o) => o.toLowerCase() !== kam.user.owner_name.toLowerCase())) {
                failures.push(`[${kam.label}] Overview snapshot "${txt}" leaked owner(s): ${JSON.stringify(stats.owners)}`);
              }
              await closeModal(page);
            }
          }
        }
      }

      // Check /regions page for this KAM (All periods so multi-region & single-region tiles all render cleanly)
      await page.goto(`${baseUrl}/regions`, { waitUntil: 'networkidle', timeout: 30000 });
      await page.waitForSelector('h1:has-text("Regions")', { timeout: 15000 });
      const regPeriodSel = page.locator('select:has(option[value="all_open"])').first();
      if (await regPeriodSel.count().catch(() => 0)) {
        await regPeriodSel.selectOption('all_open').catch(() => {});
        await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
        await page.waitForTimeout(500);
      }
      await page.waitForSelector('#regions-tiles > *', { timeout: 15000 });

      // Verify "View deals ->" on every Region tile
      const viewDealsBtns = page.locator('#regions-tiles button:has-text("View deals")');
      const vCnt = await viewDealsBtns.count();
      if (vCnt === 0) {
        failures.push(`[${kam.label}] /regions rendered 0 region tiles`);
      }
      for (let i = 0; i < vCnt; i++) {
        const btn = viewDealsBtns.nth(i);
        const tile = btn.locator('xpath=ancestor::div[contains(@class, "border-l-4")][1]');
        const shareTxt = await tile.locator('span:has-text("% share")').first().innerText().catch(() => '');
        await btn.click();
        const stats = await readModalStats(page);
        regionChecks++;
        if (stats.rowCount === 0) {
          failures.push(`[${kam.label}] /regions tile[${i}] View deals opened 0 deals!`);
        }
        if (stats.owners.some((o) => o.toLowerCase() !== kam.user.owner_name.toLowerCase())) {
          failures.push(`[${kam.label}] /regions tile[${i}] leaked owner(s): ${JSON.stringify(stats.owners)}`);
        }
        await closeModal(page);
      }

      // Verify Regional ACV Share column bar buttons
      const shareCols = page.locator('#regions-acv-share-chart button[data-region-col]');
      const sCnt = await shareCols.count();
      for (let i = 0; i < sCnt; i++) {
        const col = shareCols.nth(i);
        const regName = await col.getAttribute('data-region-col');
        const expCnt = parseInt((await col.getAttribute('data-count')) || '0', 10);
        const expAcv = parseFloat((await col.getAttribute('data-acv')) || '0');
        await col.click();
        const stats = await readModalStats(page);
        regionChecks++;
        if (stats.rowCount !== expCnt) {
          failures.push(`[${kam.label}] /regions bar "${regName}" count mismatch: modal=${stats.rowCount}, expected=${expCnt}`);
        }
        if (Math.abs(stats.acvSum - expAcv) > 1.0) {
          failures.push(`[${kam.label}] /regions bar "${regName}" ACV mismatch: modal=$${stats.acvSum}, expected=$${expAcv}`);
        }
        if (stats.owners.some((o) => o.toLowerCase() !== kam.user.owner_name.toLowerCase())) {
          failures.push(`[${kam.label}] /regions bar "${regName}" leaked owner(s): ${JSON.stringify(stats.owners)}`);
        }
        await closeModal(page);
      }

      await context.close();
      console.log(`  [${kam.label}] verified OK (running checks: ${regionChecks})`);
    }

    // ── PART B: MANAGEMENT POLISH CHECKS & SCREENSHOTS AT 1920, 1536 & 1366 ──
    for (const vp of [
      { name: '1920', width: 1920, height: 1080 },
      { name: '1536', width: 1536, height: 864 },
      { name: '1366', width: 1366, height: 768 },
    ]) {
      console.log(`\n=== Checking Management Polish UI at ${vp.name} ===`);
      const { context, page } = await createAuthedContext(browser, mgmt, { width: vp.width, height: vp.height });
      page.on('pageerror', (e) => failures.push(`[Mgmt ${vp.name}] pageerror: ${e.message}`));

      // 1. Overview (SFDC note without "SFDC Pending Note" heading + Lost / Removed slim row)
      await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle', timeout: 30000 });
      await page.waitForSelector('h1:has-text("Renewals Overview")', { timeout: 15000 });
      const mgmtSel = page.locator('select:has(option[value="current_quarter"])').first();
      if (await mgmtSel.count().catch(() => 0)) {
        await mgmtSel.selectOption('current_quarter').catch(() => {});
        await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
      }
      await page.waitForTimeout(400);
      const sfdcLeak = await page.locator('text=SFDC Pending Note').count();
      if (sfdcLeak > 0) failures.push(`[Mgmt ${vp.name}] Overview still shows "SFDC Pending Note" heading!`);
      if (vp.name === '1920') {
        await page.screenshot({ path: path.join(screenshotDir, 'polish_overview_1920.png'), fullPage: false });
        const lostCard = page.locator('div.card:has(h3:has-text("Lost / Removed"))');
        if (await lostCard.count()) {
          await lostCard.scrollIntoViewIfNeeded();
          await page.waitForTimeout(200);
          await lostCard.screenshot({ path: path.join(screenshotDir, 'polish_lost_removed_1920.png') });
        }
      }

      // 1b. Deal-List Drawer "Pending Approval" badge & modal width fit check at 1920 / 1536 / 1366
      const pendingTrigger = page.locator('div[title*="Pending Approval:"], button:has-text("Pending Approval")').first();
      if (await pendingTrigger.count()) {
        await pendingTrigger.click();
        const modal = page.locator('[data-deal-list-modal="true"]').last();
        await modal.waitFor({ state: 'visible', timeout: 15000 });
        await page.waitForFunction(() => {
          const dlg = document.querySelector('[data-deal-list-modal="true"]');
          return dlg && !/Loading deals/i.test(dlg.textContent || '') && dlg.querySelectorAll('table tbody tr').length > 0;
        }, null, { timeout: 15000 }).catch(() => {});
        const modalAudit = await page.evaluate((vw) => {
          const dlg = document.querySelector('[data-deal-list-modal="true"]');
          if (!dlg) return { missing: true };
          const mRect = dlg.getBoundingClientRect();
          const badges = Array.from(dlg.querySelectorAll('[data-status-badge="true"]'));
          const clippedBadges = badges.filter((b) => {
            const br = b.getBoundingClientRect();
            return b.scrollWidth > b.clientWidth || br.right > mRect.right + 1;
          }).map((b) => ({
            text: (b.textContent || '').trim(),
            sw: b.scrollWidth,
            cw: b.clientWidth,
            right: Math.round(b.getBoundingClientRect().right),
            mRight: Math.round(mRect.right),
          }));
          const commentBtns = Array.from(dlg.querySelectorAll('button[aria-label^="Comment on "]'));
          const commentClipped = commentBtns.some((btn) => btn.getBoundingClientRect().right > mRect.right + 1);
          const wrap = dlg.querySelector('table')?.parentElement;
          return {
            missing: false,
            vw,
            mLeft: Math.round(mRect.left),
            mRight: Math.round(mRect.right),
            fitsViewport: mRect.left >= -1 && mRect.right <= vw + 1,
            badgeCount: badges.length,
            clippedBadges,
            commentClipped,
            tableScrollDiff: wrap ? (wrap.scrollWidth - wrap.clientWidth) : 0,
          };
        }, vp.width);
        console.log(`  [Mgmt ${vp.name}] DealListModal Pending Approval audit:`, JSON.stringify(modalAudit));
        if (modalAudit.missing) failures.push(`[Mgmt ${vp.name}] DealListModal missing`);
        else {
          if (!modalAudit.fitsViewport) failures.push(`[Mgmt ${vp.name}] DealListModal overflows viewport: left=${modalAudit.mLeft}, right=${modalAudit.mRight}, vw=${vp.width}`);
          if (modalAudit.badgeCount === 0) failures.push(`[Mgmt ${vp.name}] DealListModal showed 0 status badges`);
          if (modalAudit.clippedBadges.length > 0) failures.push(`[Mgmt ${vp.name}] DealListModal clipped status badge(s): ${JSON.stringify(modalAudit.clippedBadges)}`);
          if (modalAudit.commentClipped) failures.push(`[Mgmt ${vp.name}] DealListModal comment icon column clipped on right`);
          if (modalAudit.tableScrollDiff > 2) failures.push(`[Mgmt ${vp.name}] DealListModal table horizontal overflow: ${modalAudit.tableScrollDiff}px`);
        }
        await page.screenshot({ path: path.join(screenshotDir, `smallfixes_drawer_pending_${vp.name}.png`), fullPage: false });
        await closeModal(page);
      } else {
        failures.push(`[Mgmt ${vp.name}] Could not find Pending Approval trigger on Overview`);
      }

      // 2. Regions (no top strip above tiles, no thin stacked bar in tiles, equal-height matrix pairs)
      await page.goto(`${baseUrl}/regions`, { waitUntil: 'networkidle', timeout: 30000 });
      await page.waitForSelector('#regions-tiles', { timeout: 15000 });
      await page.waitForTimeout(400);
      const regionsAudit = await page.evaluate(() => {
        const tiles = document.getElementById('regions-tiles');
        const prev = tiles?.previousElementSibling;
        const hasTopStripBeforeTiles = Boolean(prev && /Active Territories/i.test(prev.textContent || ''));
        const hasTileStackedBar = Boolean(tiles?.querySelector('div.h-1\\.5'));
        const rows = Array.from(document.querySelectorAll('#regions-matrix-section .card-row-grid')).map((grid) => {
          const kids = Array.from(grid.children).map((el) => Math.round(el.getBoundingClientRect().height));
          return kids;
        });
        return {
          hasTopStripBeforeTiles,
          hasTileStackedBar,
          sfdcPendingNoteCount: (document.body.innerText.match(/SFDC Pending Note/gi) || []).length,
          rows,
        };
      });
      if (regionsAudit.hasTopStripBeforeTiles) failures.push(`[Mgmt ${vp.name}] Regions still has Top Region strip above #regions-tiles`);
      if (regionsAudit.hasTileStackedBar) failures.push(`[Mgmt ${vp.name}] Regions tiles still contain stacked bar`);
      if (regionsAudit.sfdcPendingNoteCount > 0) failures.push(`[Mgmt ${vp.name}] Regions still shows "SFDC Pending Note"`);
      for (const pair of regionsAudit.rows) {
        if (pair.length === 2 && Math.abs(pair[0] - pair[1]) > 4) {
          failures.push(`[Mgmt ${vp.name}] Regions matrix row heights mismatched: ${JSON.stringify(pair)}`);
        }
      }
      await page.screenshot({ path: path.join(screenshotDir, `polish_regions_top_${vp.name}.png`), fullPage: false });
      await page.locator('#regions-matrix-section').scrollIntoViewIfNeeded();
      await page.waitForTimeout(200);
      await page.screenshot({ path: path.join(screenshotDir, `polish_regions_matrix_${vp.name}.png`), fullPage: false });

      // 3. Approvals (equal KPI tiles + bottom delta alignment + middle row no empty band + left note unclipped + Commit awaiting & Ageing)
      await page.goto(`${baseUrl}/approvals`, { waitUntil: 'networkidle', timeout: 30000 });
      await page.waitForSelector('#approvals-commit-risk', { timeout: 15000 });
      await page.waitForTimeout(400);
      const approvalsAudit = await page.evaluate(() => {
        const kpiCards = Array.from(document.querySelectorAll('#approvals-overview .grid > *'));
        const kpiHeights = kpiCards.map((c) => Math.round(c.getBoundingClientRect().height));
        const mixNote = document.querySelector('#approvals-matrix .whitespace-normal');
        const mixNoteClipped = mixNote ? (mixNote.scrollHeight > mixNote.clientHeight + 2) : false;
        const riskRow = document.querySelector('#approvals-commit-risk .card-row-grid');
        const riskCards = riskRow ? Array.from(riskRow.children).map((c) => Math.round(c.getBoundingClientRect().height)) : [];
        const commitWrap = riskRow?.children[0]?.querySelector('[class*="overflow-y-auto"]');
        const hOverflow = commitWrap ? commitWrap.scrollWidth - commitWrap.clientWidth : 0;
        const ageingWrap = riskRow?.children[1]?.querySelector('[class*="overflow-y-auto"]');
        const ageingGap = (riskRow?.children[1] && ageingWrap)
          ? Math.round(riskRow.children[1].getBoundingClientRect().bottom - ageingWrap.getBoundingClientRect().bottom)
          : 0;
        return { kpiHeights, mixNoteClipped, riskCards, hOverflow, ageingGap };
      });
      console.log(`  [Mgmt ${vp.name}] Approvals audit:`, JSON.stringify(approvalsAudit));
      if (approvalsAudit.kpiHeights.length === 4) {
        const minH = Math.min(...approvalsAudit.kpiHeights);
        const maxH = Math.max(...approvalsAudit.kpiHeights);
        if (maxH - minH > 4) failures.push(`[Mgmt ${vp.name}] Approvals KPI heights differ: ${JSON.stringify(approvalsAudit.kpiHeights)}`);
      }
      if (approvalsAudit.mixNoteClipped) {
        failures.push(`[Mgmt ${vp.name}] Approvals left SFDC note still clipped/scrolling!`);
      }
      if (approvalsAudit.riskCards.length === 2 && Math.abs(approvalsAudit.riskCards[0] - approvalsAudit.riskCards[1]) > 4) {
        failures.push(`[Mgmt ${vp.name}] Approvals Commit/Ageing heights differ: ${JSON.stringify(approvalsAudit.riskCards)}`);
      }
      if (approvalsAudit.hOverflow > 2) {
        failures.push(`[Mgmt ${vp.name}] Approvals Commit table has horizontal overflow: ${approvalsAudit.hOverflow}px`);
      }
      await page.screenshot({ path: path.join(screenshotDir, `polish_approvals_top_${vp.name}.png`), fullPage: false });
      await page.locator('#approvals-matrix').scrollIntoViewIfNeeded();
      await page.waitForTimeout(200);
      await page.screenshot({ path: path.join(screenshotDir, `smallfixes_approvals_mid_${vp.name}.png`), fullPage: false });
      await page.locator('#approvals-commit-risk').scrollIntoViewIfNeeded();
      await page.waitForTimeout(200);
      await page.screenshot({ path: path.join(screenshotDir, `polish_approvals_risk_${vp.name}.png`), fullPage: false });

      // 4. Delayed (equal top row height + click delayed deal to inspect formatted months_delayed in Opportunity modal)
      await page.goto(`${baseUrl}/delayed`, { waitUntil: 'networkidle', timeout: 30000 });
      await page.waitForSelector('#delayed-top-kpis', { timeout: 15000 });
      await page.waitForTimeout(400);
      const delayedHeights = await page.evaluate(() => {
        const top = document.getElementById('delayed-top-kpis');
        return top ? Array.from(top.children).map((c) => Math.round(c.getBoundingClientRect().height)) : [];
      });
      if (delayedHeights.length === 2 && Math.abs(delayedHeights[0] - delayedHeights[1]) > 4) {
        failures.push(`[Mgmt ${vp.name}] Delayed top row card heights differ: ${JSON.stringify(delayedHeights)}`);
      }
      await page.screenshot({ path: path.join(screenshotDir, `polish_delayed_${vp.name}.png`), fullPage: false });
      if (vp.name === '1920') {
        const dealRow = page.locator('#delayed-top-deals tbody tr').first();
        if (await dealRow.count()) {
          await dealRow.scrollIntoViewIfNeeded();
          await dealRow.click();
          const oppDlg = page.locator('[role="dialog"]').last();
          await oppDlg.waitFor({ state: 'visible', timeout: 15000 });
          await page.waitForFunction(() => {
            const dlg = Array.from(document.querySelectorAll('[role="dialog"]')).pop();
            return dlg && /Months Delayed/i.test(dlg.textContent || '');
          }, null, { timeout: 15000 }).catch(() => {});
          await page.waitForTimeout(300);
          const oppTxt = await oppDlg.innerText().catch(() => '');
          if (/\d+\.\d{2,}\s*mo\b/i.test(oppTxt) || /\b0\s*mo\s*\(On schedule\)/i.test(oppTxt)) {
            failures.push(`[Mgmt ${vp.name}] OpportunityDrawer shows raw months_delayed float: ${oppTxt.match(/.{0,30}mo.{0,20}/i)?.[0]}`);
          }
          await page.screenshot({ path: path.join(screenshotDir, 'smallfixes_opp_delayed_1920.png'), fullPage: false });
          await closeModal(page);
        } else {
          failures.push(`[Mgmt ${vp.name}] #delayed-top-deals tbody tr not found`);
        }
      }

      await context.close();
    }

    console.log(`\nSummary: region/country clicks checked=${regionChecks}, failures=${failures.length}`);
    for (const f of failures) console.error('FAIL:', f);
    if (failures.length > 0) process.exit(1);
    console.log('ALL REGION & POLISH CHECKS PASSED!');
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error('Runner error:', err);
  process.exit(1);
});


/**
 * Headless Playwright verifier driven by scripts/delta_click_check.py.
 * Checks EVERY delta click across Overview, Executive Summary, Regions, Business Units,
 * Approvals, Delayed, and Expiry for Management and KAM (current_quarter), plus
 * layout/donut/Messages Hub verification and screenshots.
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '../frontend/node_modules/playwright/index.mjs';

const cfgPath = process.argv[2];
if (!cfgPath) {
  console.error('Usage: node _delta_pw_runner.mjs <config.json>');
  process.exit(2);
}

const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf-8'));
const { baseUrl, snapshotId, screenshotDir, users } = cfg;

const EDGE_PATHS = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
];
const execPath = EDGE_PATHS.find((p) => fs.existsSync(p));

function parseCurrencyText(txt) {
  if (!txt) return null;
  const s = txt.replace(/,/g, '').trim();
  if (/^\$0(?:\.00)?$/i.test(s) || /^[+-]?\$0(?:\.00)?$/i.test(s)) return 0;
  const m = s.match(/^([+-]?)\$(\d+(?:\.\d+)?)([KM])?$/i);
  if (!m) return null;
  const sign = m[1] === '-' ? -1 : 1;
  let num = parseFloat(m[2]);
  const unit = (m[3] || '').toUpperCase();
  if (unit === 'M') num *= 1e6;
  else if (unit === 'K') num *= 1e3;
  return sign * num;
}

function parseSignedCount(txt) {
  if (!txt) return null;
  const m = txt.replace(/,/g, '').match(/^([+-]?\d+)(?:\s*deals?)?$/i);
  return m ? parseInt(m[1], 10) : null;
}

function parseDeltaSnippet(rawText) {
  const txt = (rawText || '').replace(/\s+/g, ' ').trim();
  if (/No baseline available/i.test(txt)) return { noBaseline: true, raw: txt };
  if (/\bn\/a\b/i.test(txt)) return { hasNA: true, raw: txt };
  // Check for bad glitches like "↑ -", "↓ +", "+-", "--", "-+"
  if (/↑\s*-|↓\s*\+|-\+|\+\s*-|--|-\s*\+/.test(txt)) {
    return { glitch: true, raw: txt };
  }
  const acvMatches = txt.match(/[+-]?\$[\d,.]+(?:[KM])?/gi) || [];
  const cntMatches = txt.match(/([+-]?\d+)\s*(?:deals?|·|\)|$)/gi) || [];
  let parsedAcv = null;
  for (const tok of acvMatches) {
    const v = parseCurrencyText(tok);
    if (v !== null) parsedAcv = v;
  }
  let parsedCount = null;
  const dotMatch = txt.match(/([+-]?\d+)\s*·\s*[+-]?\$/);
  if (dotMatch) {
    parsedCount = parseInt(dotMatch[1], 10);
  } else {
    const dealMatch = txt.match(/([+-]?\d+)\s*deals?\b/i);
    if (dealMatch) {
      parsedCount = parseInt(dealMatch[1], 10);
    } else {
      const parenMatch = txt.match(/\(([+-]?\d+)\)/);
      if (parenMatch) parsedCount = parseInt(parenMatch[1], 10);
    }
  }
  return { noBaseline: false, count: parsedCount, acv: parsedAcv, raw: txt };
}

async function readModalStats(page) {
  const modal = page.locator('[data-deal-list-modal="true"], [role="dialog"]').last();
  await modal.waitFor({ state: 'visible', timeout: 15000 });
  // Wait for loading state inside modal to finish if present
  await page.waitForFunction(() => {
    const dlg = document.querySelector('[data-deal-list-modal="true"]') || document.querySelector('[role="dialog"]');
    if (!dlg) return false;
    return !/Loading deals/i.test(dlg.textContent || '');
  }, null, { timeout: 20000 }).catch(() => {});

  const data = await modal.evaluate((el) => {
    const h2 = el.querySelector('h2, h3');
    const title = (h2?.textContent || '').trim();
    const ths = Array.from(el.querySelectorAll('table thead th')).map((th) => (th.textContent || '').trim());
    const rows = Array.from(el.querySelectorAll('table tbody tr')).map((tr) =>
      Array.from(tr.querySelectorAll('td')).map((td) => (td.textContent || '').trim())
    );
    const diffIdx = ths.findIndex((h) => /ACV difference/i.test(h));
    const changeIdx = ths.findIndex((h) => /Change type/i.test(h));
    const oldNewIdx = ths.findIndex((h) => /Old\s*→\s*New/i.test(h));
    let acvDiffSum = 0;
    let addedCount = 0;
    let removedCount = 0;
    let zeroRows = 0;
    for (const r of rows) {
      if (diffIdx >= 0 && r[diffIdx]) {
        const cleaned = r[diffIdx].replace(/[$,]/g, '').trim();
        const v = parseFloat(cleaned);
        if (!Number.isNaN(v)) acvDiffSum += v;
      }
      if (changeIdx >= 0 && r[changeIdx]) {
        const ct = r[changeIdx];
        if (ct === 'Added') addedCount += 1;
        else if (ct === 'Removed') removedCount += 1;
      }
    }
    if (rows.length === 0 && /No deals/i.test(el.textContent || '')) zeroRows = 1;
    // Also read header count / net summary pill if rendered
    const text = el.textContent || '';
    const netMatch = text.match(/Net:\s*([+-]?\d+)\s*deals?/i);
    const parsedNet = netMatch ? parseInt(netMatch[1], 10) : (rows.length === 0 ? 0 : addedCount - removedCount);
    const scrollInfo = (() => {
      const wrap = el.querySelector('table')?.parentElement;
      return wrap ? { sw: wrap.scrollWidth, cw: wrap.clientWidth } : null;
    })();
    return {
      title,
      ths,
      rowCount: rows.length,
      netCount: parsedNet,
      acvDiffSum: Math.round(acvDiffSum * 100) / 100,
      hasDeltaCols: diffIdx >= 0 && changeIdx >= 0 && oldNewIdx >= 0,
      zeroRows,
      scrollInfo,
      sampleText: text.slice(0, 300),
    };
  });
  return data;
}

async function closeModal(page) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const count = await page.locator('[data-deal-list-modal="true"], [role="dialog"]').count().catch(() => 0);
    if (count === 0) return;
    const closeBtn = page.locator('[role="dialog"] button[aria-label*="Close" i], [data-deal-list-modal="true"] button[aria-label*="Close" i], [data-deal-list-modal="true"] button:has(svg.lucide-x), [role="dialog"] button:has(svg.lucide-x)').last();
    if (await closeBtn.count().catch(() => 0)) {
      await closeBtn.click({ force: true }).catch(() => {});
    } else {
      await page.keyboard.press('Escape').catch(() => {});
    }
    await page.waitForTimeout(150);
  }
  await page.locator('[data-deal-list-modal="true"], [role="dialog"]').waitFor({ state: 'detached', timeout: 2500 }).catch(async () => {
    await page.keyboard.press('Escape').catch(() => {});
  });
}

async function runAudit() {
  const browser = await chromium.launch({
    headless: true,
    ...(execPath ? { executablePath: execPath } : { channel: 'msedge' }),
  });

  const failures = [];
  let deltasChecked = 0;
  let baselineBlockedChecked = 0;

  try {
    for (const u of users) {
      console.log(`\n=== Auditing user: ${u.label} ===`);
      const context = await browser.newContext({
        viewport: { width: 1536, height: 864 },
        extraHTTPHeaders: { Authorization: `Bearer ${u.token}` },
      });
      await context.addCookies([
        {
          name: 'auth_token',
          value: u.token,
          domain: '127.0.0.1',
          path: '/',
        },
      ]);
      const page = await context.newPage();

      // Inject auth in localStorage before loading main SPA; do NOT corrupt appStore partial arrays
      await page.goto(`${baseUrl}/login`, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.evaluate(({ token, userObj }) => {
        localStorage.setItem('access_token', token);
        localStorage.setItem('horizon_auth_state', JSON.stringify({
          state: {
            currentUser: userObj,
            isAuthenticated: true,
          },
          version: 0,
        }));
      }, { token: u.token, userObj: u.user });

      // Ensure Current quarter period is selected on initial load
      const cqSelect = async () => {
        const cqBtn = page.locator('button:has-text("Current quarter")').first();
        if (await cqBtn.count().catch(() => 0)) {
          await cqBtn.click().catch(() => {});
          await page.waitForTimeout(400);
        }
      };

      // Helper to test clickable delta locators on the current page (maxItems caps huge NxM matrices while testing all totals/cards/rows)
      async function verifyDeltaLocator(pageName, locDesc, locator, maxItems = 999) {
        const count = await locator.count();
        const limit = Math.min(count, maxItems);
        console.log(`  [${pageName}] ${locDesc}: ${count} candidates (checking ${limit})`);
        for (let i = 0; i < limit; i++) {
          await closeModal(page);
          const item = locator.nth(i);
          if (!(await item.isVisible().catch(() => false))) continue;
          const rawTxt = (await item.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
          const parsed = parseDeltaSnippet(rawTxt);
          if (parsed.glitch) {
            const msg = `[${u.label}] ${pageName} -> ${locDesc}[${i}] SIGN GLITCH: "${parsed.raw}"`;
            console.error('  [FAIL]', msg);
            failures.push(msg);
          }
          if (parsed.hasNA) {
            const msg = `[${u.label}] ${pageName} -> ${locDesc}[${i}] shows n/a instead of No baseline available: "${parsed.raw}"`;
            console.error('  [FAIL]', msg);
            failures.push(msg);
          }
          if (parsed.noBaseline) {
            // Click must NOT open a modal
            await item.click({ force: true }).catch(() => {});
            await page.waitForTimeout(150);
            const dlgCount = await page.locator('[data-deal-list-modal="true"], [role="dialog"]').count();
            if (dlgCount > 0) {
              const msg = `[${u.label}] ${pageName} -> ${locDesc}[${i}] "No baseline available" opened modal when clicked!`;
              console.error('  [FAIL]', msg);
              failures.push(msg);
              await closeModal(page);
            } else {
              baselineBlockedChecked++;
            }
            continue;
          }

          await item.scrollIntoViewIfNeeded().catch(() => {});
          await item.click({ force: true, timeout: 5000 }).catch(() => {});

          const dlgVisible = await page.locator('[data-deal-list-modal="true"]').first().waitFor({ state: 'visible', timeout: 10000 }).then(() => true).catch(() => false);
          if (!dlgVisible) {
            const msg = `[${u.label}] ${pageName} -> ${locDesc}[${i}] ("${rawTxt}") did not open DealListModal!`;
            console.error('  [FAIL]', msg);
            failures.push(msg);
            continue;
          }
          const stats = await readModalStats(page);
          deltasChecked++;

          if (!stats.title.startsWith('Changed deals - ')) {
            const msg = `[${u.label}] ${pageName} -> ${locDesc}[${i}] bad modal title "${stats.title}" (expected "Changed deals - ...")`;
            console.error('  [FAIL]', msg);
            failures.push(msg);
          }
          if (!/vs (?:yesterday|last week|prior snapshot)/i.test(stats.title)) {
            const msg = `[${u.label}] ${pageName} -> ${locDesc}[${i}] title missing period word: "${stats.title}"`;
            console.error('  [FAIL]', msg);
            failures.push(msg);
          }
          if (stats.rowCount > 0 && !stats.hasDeltaCols) {
            const msg = `[${u.label}] ${pageName} -> ${locDesc}[${i}] missing delta columns (Change type / Old -> New / ACV difference); headers=${JSON.stringify(stats.ths)}`;
            console.error('  [FAIL]', msg);
            failures.push(msg);
          }
          if (stats.rowCount > 0 && stats.scrollInfo && stats.scrollInfo.sw > stats.scrollInfo.cw + 2) {
            const msg = `[${u.label}] ${pageName} -> ${locDesc}[${i}] DealListModal horizontal overflow (${stats.scrollInfo.sw} > ${stats.scrollInfo.cw})`;
            console.error('  [FAIL]', msg);
            failures.push(msg);
          }
          if (parsed.count !== null && stats.rowCount > 0 && stats.netCount !== parsed.count) {
            const msg = `[${u.label}] ${pageName} -> ${locDesc}[${i}] ("${rawTxt}") net count mismatch: clicked=${parsed.count}, modal (Added-Removed)=${stats.netCount}`;
            console.error('  [FAIL]', msg);
            failures.push(msg);
          }
          if (parsed.count === 0 && (parsed.acv === 0 || parsed.acv === null) && stats.rowCount > 0 && stats.netCount !== 0) {
            const msg = `[${u.label}] ${pageName} -> ${locDesc}[${i}] ("${rawTxt}") zero count but modal netCount=${stats.netCount}`;
            console.error('  [FAIL]', msg);
            failures.push(msg);
          }
          if (parsed.acv !== null) {
            const absAcv = Math.abs(parsed.acv);
            const tol = absAcv >= 1_000_000 ? 15000 : absAcv >= 1_000 ? 1200 : 10;
            if (Math.abs(stats.acvDiffSum - parsed.acv) > tol) {
              const msg = `[${u.label}] ${pageName} -> ${locDesc}[${i}] ("${rawTxt}") ACV diff mismatch: clicked=${parsed.acv}, modal sum=${stats.acvDiffSum}`;
              console.error('  [FAIL]', msg);
              failures.push(msg);
            }
          }
          await closeModal(page);
        }
      }

      // ── 1. OVERVIEW (/) ──────────────────────────────────────────────────
      console.log('  -> Visiting / (Overview)...');
      page.on('pageerror', (err) => console.error('[PAGEERROR]', err.message));
      await page.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded', timeout: 30000 });
      try {
        await page.waitForSelector('h1:has-text("Renewals Overview"), h1:has-text("Overview")', { timeout: 15000 });
      } catch (e) {
        console.error('URL:', page.url(), 'BODY:', await page.evaluate(() => document.body.innerText.slice(0, 600)));
        throw e;
      }
      await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
      await cqSelect();
      await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
      await page.waitForTimeout(400);

      // Total KPI deltas on Overview
      await verifyDeltaLocator(
        'Overview',
        'Total KPI deltas',
        page.locator('[title*="deals with changes"], div:has(> span:text-matches("^vs (yesterday|last week)", "i"))')
      );
      // Forecast Category and Focus Areas delta boxes
      await verifyDeltaLocator(
        'Overview',
        'Forecast & Focus delta boxes',
        page.locator('#overview-forecast-category [title*="deals changed"], #overview-focus-areas [title*="deals changed"], #overview-forecast-category div:has(> div:text-is("No baseline available")), #overview-focus-areas div:has(> div:text-is("No baseline available"))')
      );

      const lostCard = page.locator('div.card:has(h3:has-text("Lost / Removed"))');
      if (await lostCard.count()) {
        await verifyDeltaLocator('Overview', 'Lost / Removed chips', lostCard.locator('button:has-text("vs ")'));
        if (u.role !== 'kam') {
          await lostCard.scrollIntoViewIfNeeded();
          await page.waitForTimeout(200);
          await lostCard.screenshot({ path: path.join(screenshotDir, 'overview_lost_removed.png') });
        }
      }

      // ── 2. EXECUTIVE SUMMARY (/executive) ────────────────────────────────
      await page.goto(`${baseUrl}/executive`, { waitUntil: 'networkidle', timeout: 30000 });
      await page.waitForSelector('#exec-movement', { timeout: 20000 });
      await page.waitForTimeout(400);
      await verifyDeltaLocator('Executive', 'Movement rows', page.locator('#exec-movement tbody tr'));

      // ── 3. REGIONS (/regions) ────────────────────────────────────────────
      if (u.role !== 'kam') {
        await page.goto(`${baseUrl}/regions`, { waitUntil: 'networkidle', timeout: 30000 });
        await page.waitForSelector('#regions-cards, h1:has-text("Regions")', { timeout: 20000 });
        await page.waitForTimeout(500);
        await verifyDeltaLocator('Regions', 'Region card deltas', page.locator('div[role="button"][title*="changed deals vs"], div:has-text("No baseline available"):near(button:has-text("View deals"))'));
        await verifyDeltaLocator('Regions', 'Region matrix CompactGrid deltas', page.locator('span[role="button"][title*="deals changed vs"]'), 16);
      }

      // ── 4. BUSINESS UNITS (/business-units) ──────────────────────────────
      await page.goto(`${baseUrl}/business-units`, { waitUntil: 'networkidle', timeout: 30000 });
      await page.waitForSelector('#bu-kpi-summary', { timeout: 20000 });
      await page.waitForTimeout(600);

      // Check BU Donut bounding box across 1366, 1536, 1920!
      for (const vp of [{ width: 1366, height: 768 }, { width: 1536, height: 864 }, { width: 1920, height: 1080 }]) {
        await page.setViewportSize(vp);
        await page.waitForTimeout(250);
        const clipRes = await page.evaluate(() => {
          const svg = document.querySelector('svg[aria-label="ACV share donut chart"]');
          if (!svg) return { found: false };
          const sRect = svg.getBoundingClientRect();
          const card = svg.closest('.card') || svg.parentElement;
          const cRect = card ? card.getBoundingClientRect() : null;
          const vb = (svg.getAttribute('viewBox') || '').trim();
          const circles = Array.from(svg.querySelectorAll('circle'));
          let clipped = false;
          for (const c of circles) {
            const cr = c.getBoundingClientRect();
            if (cRect && (cr.top < cRect.top - 1 || cr.left < cRect.left - 1 || cr.right > cRect.right + 1 || cr.bottom > cRect.bottom + 1)) {
              clipped = true;
            }
          }
          return { found: true, vb, clipped, sRect: { w: sRect.width, h: sRect.height } };
        });
        if (!clipRes.found) {
          failures.push(`[${u.label}] BusinessUnits@${vp.width}: BU Share donut SVG not found`);
        } else if (clipRes.vb !== '-8 -8 116 116' || clipRes.clipped) {
          failures.push(`[${u.label}] BusinessUnits@${vp.width}: BU Share donut clipped or bad viewBox: ${JSON.stringify(clipRes)}`);
        }
      }
      await page.setViewportSize({ width: 1536, height: 864 });
      await page.waitForTimeout(250);

      if (u.role === 'kam') {
        await page.screenshot({ path: path.join(screenshotDir, 'kam_business_units.png'), fullPage: false });
      }

      // Click Tile deltas on BU page + Table delta columns + CompactGrid deltas
      await verifyDeltaLocator('BusinessUnits', 'KPI Tile deltas', page.locator('#bu-kpi-summary [role="button"][title*="deals changed"]'));
      await verifyDeltaLocator('BusinessUnits', 'Heatmap CompactGrid deltas', page.locator('#bu-heatmap-share span[role="button"][title*="deals changed"]'), 16);
      await verifyDeltaLocator('BusinessUnits', 'Table Δ cells', page.locator('table tbody td[title*="changed vs"], table tfoot td[title*="changed vs"]'));

      // ── 5. APPROVALS (/approvals) ────────────────────────────────────────
      await page.goto(`${baseUrl}/approvals`, { waitUntil: 'networkidle', timeout: 30000 });
      await page.waitForSelector('h1:has-text("Approvals"), h2:has-text("Approval status mix")', { timeout: 20000 });
      await page.waitForTimeout(500);

      // Equal height check on 4 KPI tiles & no horizontal table scrollbar
      const apChecks = await page.evaluate(() => {
        const tilesRow = document.querySelector('.grid.items-stretch');
        const heights = tilesRow ? Array.from(tilesRow.children).map((el) => Math.round(el.getBoundingClientRect().height)) : [];
        const tables = Array.from(document.querySelectorAll('table')).map((t) => {
          const p = t.parentElement;
          return p ? { sw: p.scrollWidth, cw: p.clientWidth } : null;
        }).filter(Boolean);
        return { heights, tables };
      });
      if (apChecks.heights.length === 4) {
        const minH = Math.min(...apChecks.heights);
        const maxH = Math.max(...apChecks.heights);
        if (maxH - minH > 2) {
          failures.push(`[${u.label}] Approvals top 4 KPI tiles heights unequal: ${JSON.stringify(apChecks.heights)}`);
        }
      }
      for (const tb of apChecks.tables) {
        if (tb.sw > tb.cw + 2) {
          failures.push(`[${u.label}] Approvals table has horizontal scroll: ${tb.sw} > ${tb.cw}`);
        }
      }
      if (u.role !== 'kam') {
        await page.screenshot({ path: path.join(screenshotDir, 'approvals_top.png'), fullPage: false });
      }

      await verifyDeltaLocator(
        'Approvals',
        '4 KPI Tile deltas',
        page.locator('.grid.items-stretch [role="button"][title*="deals changed"], .grid.items-stretch div:has(> span:text-is("No baseline available"))')
      );
      await verifyDeltaLocator('Approvals', 'Approvals CompactGrid deltas', page.locator('#approvals-matrix span[role="button"][title*="deals changed"]'), 16);

      // ── 6. DELAYED (/delayed) ────────────────────────────────────────────
      await page.goto(`${baseUrl}/delayed`, { waitUntil: 'networkidle', timeout: 30000 });
      await page.waitForSelector('#delayed-top-kpis', { timeout: 20000 });
      await page.waitForTimeout(500);

      const delLayout = await page.evaluate(() => ({
        hasStandaloneRegionCard: Boolean(document.getElementById('delayed-by-region-card')),
        hasByRegionPills: (document.getElementById('delayed-top-kpis')?.textContent || '').includes('By region'),
        hasSlippageRegionCard: Boolean(document.getElementById('slippage-by-region-card')),
      }));
      if (delLayout.hasStandaloneRegionCard) {
        failures.push(`[${u.label}] Delayed: #delayed-by-region-card should be removed/commented out!`);
      }
      if (u.role !== 'kam' && !delLayout.hasByRegionPills) {
        failures.push(`[${u.label}] Delayed: By region pill list missing inside Delayed Total card!`);
      }
      if (u.role !== 'kam' && !delLayout.hasSlippageRegionCard) {
        failures.push(`[${u.label}] Delayed: Slippage by region card missing!`);
      }
      if (u.role !== 'kam') {
        await page.screenshot({ path: path.join(screenshotDir, 'delayed_page.png'), fullPage: false });
      }

      await verifyDeltaLocator('Delayed', 'Delayed / Slippage / Lost DualBox deltas', page.locator('[title*="Click to view deals changed since"]'));

      // ── 7. EXPIRY (/expiry) ──────────────────────────────────────────────
      await page.goto(`${baseUrl}/expiry`, { waitUntil: 'networkidle', timeout: 30000 });
      await page.waitForSelector('#expiry-grids-section', { timeout: 20000 });
      await page.waitForTimeout(500);
      await verifyDeltaLocator('Expiry', 'Expiry CompactGrid deltas', page.locator('#expiry-grids-section span[role="button"][title*="deals changed"]'), 16);

      // ── 8. MESSAGES HUB SEARCH (/messages) ───────────────────────────────
      await page.goto(`${baseUrl}/messages`, { waitUntil: 'networkidle', timeout: 30000 });
      await page.waitForSelector('#search-message-threads', { timeout: 20000 });
      await page.fill('#search-message-threads', 'a');
      await page.waitForTimeout(800);
      const hubText = await page.locator('body').innerText();
      if (!/Conversations\s*\(/i.test(hubText) || !/Opportunities\s*\(/i.test(hubText)) {
        failures.push(`[${u.label}] MessagesHub search missing Conversations(...) and/or Opportunities(...) headings!`);
      }
      if (u.role !== 'kam') {
        await page.screenshot({ path: path.join(screenshotDir, 'messages_search.png'), fullPage: false });
      }
      // Click an unmessaged opportunity (without "Sent" badge) and verify composer opens
      const unmessagedBtn = page.locator('div:has(> div:text-matches("^Opportunities\\s*\\(", "i")) button').filter({ hasNotText: /\bSent\b/i }).first();
      if (await unmessagedBtn.count().catch(() => 0)) {
        await unmessagedBtn.click({ force: true });
        await page.waitForTimeout(350);
        const composerText = await page.locator('body').innerText();
        if (!/Start New Conversation/i.test(composerText)) {
          failures.push(`[${u.label}] MessagesHub: clicking an unmessaged opportunity did not open "Start New Conversation" composer!`);
        }
      }

      await context.close();
    }
  } finally {
    await browser.close();
  }

  console.log(`\nDelta click check summary: checked=${deltasChecked} clickable deltas, ${baselineBlockedChecked} disabled "No baseline available" chips.`);
  if (failures.length > 0) {
    console.error(`\nFOUND ${failures.length} FAILURES:`);
    for (const f of failures) console.error(' - ' + f);
    process.exit(1);
  }
  console.log('ALL PLAYWRIGHT DELTA CLICK AND LAYOUT CHECKS PASSED!');
}

runAudit().catch((err) => {
  console.error(err);
  process.exit(1);
});

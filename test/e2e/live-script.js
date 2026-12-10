// Orchard, live on a Mac with a signed-in Copilot: every feature, with captions for the video.
// Runs inside Orchard's page (see live-mac.sh). LIVE_DIR and LIVE_EMPTY are filled in by the runner.
(async () => {
  const DIR = window.LIVE_DIR;
  const EMPTY = window.LIVE_EMPTY;
  const O = window.__orchard;
  const S = O.S;
  const W = window.orchard;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (fn, ms = 30000) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await fn()) return true; } catch {} await wait(300); } return false; };
  const text = (p) => { const b = p.term.buffer.active; const out = []; for (let i = 0; i < b.length; i++) out.push(b.getLine(i).translateToString(true)); return out.join('\n'); };
  const $ = (s) => document.querySelector(s);
  const cap = document.createElement('div');
  cap.style.cssText = 'position:fixed;left:16px;bottom:16px;z-index:999;max-width:46%;padding:10px 14px;border-radius:10px;background:#0A66C2;color:#fff;font:600 14px -apple-system,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.4);pointer-events:none';
  document.body.append(cap);
  const say = async (t, ms = 1200) => { cap.textContent = t; await wait(ms); };
  const shot = async (name) => { window.__orchardShot = name; await wait(900); };
  const res = { openRequestsHandledByOrchard: 0 };
  W.artifacts.onOpen(() => res.openRequestsHandledByOrchard++);
  const step = async (name, fn) => { try { await fn(); } catch (e) { res[`${name}Error`] = String(e && e.message || e); } };
  const replyOf = async (p) => ((await W.copilot.session(p.id)) || {}).reply || '';
  const idleAfterWork = async (p, ms = 150000) => { await until(() => p.agent === 'working', 20000); return until(() => p.agent !== 'working', ms); };

  await step('welcome', async () => {
    await say('1. Orchard opens on the welcome screen', 1500);
    res.welcome = !$('#welcome').classList.contains('hidden');
    await shot('01-welcome');
    res.oaReady = await until(() => S.oa.state === 'ready', 90000);
  });

  let p;
  await step('newTabCommand', async () => {
    await say('2. Settings: run Copilot in every new tab');
    O.showSettings(); await wait(800);
    res.settingsHasNewTabs = /Run this command when a new tab opens/.test($('#modal-root').textContent);
    await shot('02-settings');
    await W.settings.set('newTabCommand', 'copilot --allow-tool open-artifacts --allow-tool write --deny-tool shell');
    await wait(400);
    O.run('shortcuts'); O.run('shortcuts'); // closes the sheet
    $('#modal-root').replaceChildren();
    await say('3. New tab in the project folder: the command runs by itself');
    const tab = O.newTab({ cwd: DIR });
    p = S.panes.get(tab.focus);
    // Copilot's full-screen view may clear the typed command at once: Copilot starting in that tab counts too.
    res.newTabRanCommand = await until(() => /copilot --allow-tool/.test(text(p)) || p.proc === 'copilot', 30000);
    await W.settings.set('newTabCommand', '');
    res.copilotProcess = await until(() => p.proc === 'copilot', 30000);
    await wait(7000);
    res.copilotMouseMode = p.term.modes.mouseTrackingMode;
    await shot('03-copilot-started');
  });

  await step('reply', async () => {
    await say('4. Send Copilot a light prompt');
    O.sendToCopilot(p, 'Reply with exactly the word PONG and nothing else.');
    res.workingDot = await until(() => !!$('#tabbar .dot.working'), 20000);
    await shot('04-working');
    res.sessionMapped = await until(() => !!p.sessionId, 60000);
    res.turnEnded = await until(() => p.agent !== 'working', 150000);
    await until(async () => (res.reply = await replyOf(p)), 10000);
    res.tabChip = ($('#tabbar .tab.active .chip.copilot') || {}).textContent || '';
    res.title = $('#window-title').textContent;
    await say(`Copilot replied: ${res.reply || '(nothing read)'}`, 1500);
    await shot('05-reply');
  });

  await step('memory', async () => {
    await say('5. Save to memory with nothing selected: Copilot’s last reply is filled in');
    O.run('saveToMemory');
    await until(() => !!$('#modal-root textarea'), 8000);
    const ta = $('#modal-root textarea');
    res.memoryPrefilled = !!ta && /PONG/.test(ta.value);
    $('#modal-root input[aria-label="Title"]').value = 'Orchard live test: Copilot said PONG';
    await shot('06-save-memory');
    [...document.querySelectorAll('#modal-root button')].find((b) => b.textContent === 'Save').click();
    res.memorySaved = await until(() => /Saved to memory/.test($('#toasts').textContent), 15000);
    await shot('07-saved');
    await say('6. Memory drawer: what Copilot gets here, and search');
    O.toggleDrawer(true); await wait(1500);
    const ds = $('#drawer .dsearch input');
    ds.value = 'PONG'; ds.dispatchEvent(new Event('input')); await wait(2000);
    res.drawerFindsNote = /Orchard live test/.test($('#drawer').textContent);
    await shot('08-memory-drawer');
    O.toggleDrawer(false); await wait(500);
  });

  let p2;
  await step('second', async () => {
    await say('7. A second Copilot beside the first (toolbar: ✦ Copilot)');
    O.focusPaneId(p.id);
    O.run('newCopilot');
    await wait(500);
    p2 = S.panes.get(S.tabs[S.active].focus);
    res.secondCopilotProcess = await until(() => p2.proc === 'copilot', 30000);
    await wait(7000);
    await shot('09-two-copilots');
  });

  await step('connect', async () => {
    // Before any connection, the end of a turn reads no transcript at all (no freezes).
    res.transcriptReadsWhileNotConnected = S.replyReads || 0;
    await say('8. Connect: each Copilot writes a summary of its session for the other');
    O.focusPaneId(p.id);
    await O.connectSession(p);
    await until(() => /Connect session/.test($('#modal-root').textContent), 5000);
    res.connectDefaults = ['summary', 'stay'].every((v) => $(`#modal-root input[value="${v}"]`).checked);
    await shot('10-connect-sheet');
    [...document.querySelectorAll('#modal-root button')].find((b) => b.textContent === 'Connect').click();
    res.summaryAsked = await until(() => /Write a short summary of this session/.test(text(p)), 15000);
    res.linkPill = !!p.el.querySelector('.linkpill');
    res.summaryReachedSecond = await until(() => /Its summary:/.test(text(p2)), 180000);
    res.summaryCameBack = await until(() => /Its summary:/.test(text(p)), 180000);
    await idleAfterWork(p, 120000);
    await shot('11-summaries-exchanged');
    await say('9. The second Copilot asks the first with @ask: Orchard carries the question and the answer');
    O.sendToCopilot(p2, 'Use the @ask protocol now: ask the other session which single word it replied with first. Your whole reply must be just the @ask line.');
    res.questionReachedFirst = await until(() => /\[Question from/.test(text(p)), 120000);
    res.answerCameBack = await until(() => /\[Answer from/.test(text(p2)), 120000);
    res.answerHasPong = /\[Answer from[\s\S]*PONG/.test(text(p2));
    await idleAfterWork(p2, 120000);
    res.messagesAcross = S.links[0] && S.links[0].count;
    await shot('12-ask-and-answer');
    O.run('disconnect'); await wait(600);
    res.disconnected = S.links.length === 0;
  });

  let pv;
  await step('artifact', async () => {
    const before = await W.artifacts.openInOrchard();
    res.openInOrchardBefore = before.ok ? before.on : before.error;
    await say('10. Settings: show pages Copilot opens in Orchard, not the browser');
    O.showSettings(); await wait(1200);
    await W.settings.set('openPagesInOrchard', true); // on by default; set here in case it was turned off
    await wait(1500);
    res.openInOrchardOn = (await W.artifacts.openInOrchard()).on;
    await shot('13a-open-in-orchard-setting');
    $('#modal-root').replaceChildren();
    await say('11. Ask Copilot for an artifact: it opens beside that Copilot');
    O.focusPaneId(p.id);
    O.sendToCopilot(p, 'Using the open-artifacts Artifact tool, publish a page artifact titled "Orchard live test" in this workspace. Then write its index.html file (with the write tool, at the root path the tool gives you): a dark page that shows "Hello from Copilot" in large white text. Then open it. Do not ask me anything.');
    res.artifactOpened = await until(() => !!(pv = [...S.panes.values()].find((q) => q.kind === 'preview' && q.tabId === p.tabId)), 240000);
    res.artifactReady = await until(() => pv && pv.state === 'ready', 60000);
    await idleAfterWork(p, 120000);
    await wait(3000);
    res.artifactTitle = pv && pv.titleEl.textContent;
    res.artifactOwnedBySession = S.artifacts.some((a) => a.owner === `copilot:${p.sessionId}`);
    await say('The artifact page, made by Copilot, beside it', 2000);
    await shot('13-artifact');

    await say('Collapse the artifact to a strip (⌥⌘P or ⇥); click the strip to bring it back');
    O.run('togglePreview'); await wait(1200);
    res.collapsedToStrip = pv.collapsed && Math.round(pv.el.getBoundingClientRect().width) <= 40;
    await shot('13b-collapsed');
    pv.el.querySelector('.pstrip').click(); await wait(2500);
    res.broughtBack = !pv.collapsed && pv.state === 'ready';
  });

  await step('states', async () => {
    if (!pv) return;
    await say('12. Artifact library (toolbar: ▦ Artifacts › library)');
    O.setPreviewTarget(pv, { home: true });
    await until(() => pv.state === 'ready', 20000); await wait(2500);
    res.libraryReady = pv.state === 'ready';
    await shot('14-library');
    await say('13. An artifact that was deleted');
    O.setPreviewTarget(pv, { artifactId: 'art_gone_for_test' });
    res.removedState = await until(() => pv.state === 'removed' || pv.state === 'error', 15000) && pv.state;
    await shot('15-removed');
    await say('14. A folder with no artifacts yet');
    const t = O.newTab({ cwd: EMPTY, command: '' });
    await wait(1200);
    O.togglePreview(); await wait(1500);
    const pe = [...S.panes.values()].find((q) => q.kind === 'preview' && q.tabId === t.id);
    res.emptyState = pe && pe.state;
    await shot('16-empty');
  });

  await step('palette', async () => {
    await say('15. ⌘K finds panes, artifacts, memory and commands');
    O.run('palette'); await wait(500);
    const input = $('#modal-root .palette input');
    input.value = 'live'; input.dispatchEvent(new Event('input')); await wait(2000);
    res.paletteFindsArtifact = /Orchard live test/.test($('#modal-root').textContent);
    await shot('17-palette');
    O.run('palette'); await wait(400);
    await say('16. ? in the toolbar: every shortcut');
    O.run('shortcuts'); await wait(700);
    await shot('18-shortcuts');
    O.run('shortcuts'); await wait(400);
  });

  await step('welcomeAgain', async () => {
    await say('17. Close every tab: back to the welcome screen, with recent folders');
    for (const t of S.tabs.slice()) await O.closeTab(t, false);
    await wait(2000);
    res.welcomeAgain = !$('#welcome').classList.contains('hidden');
    res.recentShowsProject = $('#welcome').textContent.includes('live-test');
    await shot('19-welcome-recent');
    await say('Done', 800);
  });
  return res;
})();

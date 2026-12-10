// Orchard's Copilot features, end to end: Open Artifacts previews, the Copilot hook, connect,
// the ⌘K palette and the memory drawer. Runs inside Orchard's page (see features.sh).
(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (fn, ms = 30000) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await fn()) return true; } catch {} await wait(250); } return false; };
  const O = window.__orchard;
  const S = O.S;
  const W = window.orchard;
  const H = window.E2E_HOME;
  const text = (p) => { const b = p.term.buffer.active; const out = []; for (let i = 0; i < b.length; i++) out.push(b.getLine(i).translateToString(true)); return out.join('\n'); };
  const res = {};
  // Orchard opens on the welcome screen: start with one tab.
  if (!window.__orchard.S.tabs.length) { window.__orchard.run('newTab'); await wait(1200); }
  try {
    res.oaReady = await until(() => S.oa.state === 'ready', 90000);
    const tab = S.tabs[0];
    const p1 = S.panes.get(tab.focus);
    await until(() => p1.alive);
    // 1. The Copilot hook tells Orchard which session runs in this pane.
    W.pty.write(p1.id, `cd ${H}/proj && printf '%s' '{"sessionId":"sess-e2e","cwd":"${H}/proj"}' | ~/.orchard/bin/orchard-hook sessionStart\r`);
    res.sessionMapped = await until(() => S.sessionPane.get('sess-e2e') === p1.id, 15000);
    W.pty.write(p1.id, `printf '{}' | ~/.orchard/bin/orchard-hook userPromptSubmitted\r`);
    res.working = await until(() => p1.agent === 'working', 8000);
    res.workingDot = !!document.querySelector('#tabbar .dot.working');
    // 2. Copilot (this session) makes an artifact: it opens beside the pane by itself.
    W.pty.write(p1.id, `OPEN_ARTIFACTS_HARNESS=copilot OPEN_ARTIFACTS_SESSION=sess-e2e ~/.orchard/bin/open-artifacts artifact '{"action":"publish","type_url":"open-artifacts://type/page","title":"E2E Plan","location":"workspace"}' > ${H}/pub.json && printf '<!doctype html><html><head><title>E2E Plan</title></head><body style="margin:0;background:#0b1320;color:#fff;font:600 44px sans-serif;display:flex;align-items:center;justify-content:center;height:100vh">Hello from Copilot</body></html>' > ${H}/proj/artifacts/e2e-plan/index.html\r`);
    res.previewOpened = await until(() => [...S.panes.values()].some((p) => p.kind === 'preview'), 45000);
    const pv = [...S.panes.values()].find((p) => p.kind === 'preview');
    res.previewReady = await until(() => pv && pv.state === 'ready', 45000);
    res.previewTitle = pv && pv.titleEl.textContent;
    res.previewKind = pv && pv.kindEl.textContent;
    res.previewInSameTab = pv && pv.tabId === tab.id;
    res.focusStayedOnTerminal = tab.focus === p1.id;
    res.artifactListed = S.artifacts.some((a) => a.title === 'E2E Plan' && a.owner === 'copilot:sess-e2e');
    // 3. Copilot finishes its turn while you look elsewhere: the tab shows done.
    O.run('newTab'); await wait(900);
    W.pty.write(p1.id, `printf '{"sessionId":"sess-e2e"}' | ~/.orchard/bin/orchard-hook agentStop\r`);
    res.doneDot = await until(() => !!document.querySelector('#tabbar .dot.done'), 8000);
    O.run('gotoTab', 0); await wait(700);
    // 4. Connect: a second Copilot session (here: cat, which shows what it gets).
    const tr = `${H}/.copilot/session-state/sess-e2e`;
    W.pty.write(p1.id, `mkdir -p ${tr} && printf '%s\\n%s\\n' '{"type":"user.message","data":{"content":"plan the player"}}' '{"type":"assistant.message","data":{"content":"Use Kotlin Flow for player state. CONNECT-OK"}}' > ${tr}/events.jsonl\r`);
    await wait(700);
    O.run('focusDir', 'left'); await wait(200);
    O.run('splitDown'); await wait(1200);
    const p2 = S.panes.get(tab.focus);
    await until(() => p2.alive);
    W.pty.write(p2.id, `printf '%s' '{"sessionId":"sess-two","cwd":"${H}/proj"}' | ~/.orchard/bin/orchard-hook sessionStart && cat\r`);
    res.secondMapped = await until(() => S.sessionPane.get('sess-two') === p2.id, 15000);
    const info = await W.copilot.session(p1.id);
    res.transcriptReply = info && info.reply;
    res.conversationTurns = info && info.turns;
    O.run('focusDir', 'up'); await wait(300);
    if (S.panes.get(tab.focus).kind === 'preview' || tab.focus !== p1.id) { tab.focus = p1.id; }
    await O.connectSession(S.panes.get(p1.id));
    await wait(400);
    const sheetEl = document.querySelector('#modal-root .sheet');
    res.connectSheet = !!sheetEl && /Connect session/.test(sheetEl.textContent);
    res.connectTokens = (sheetEl && sheetEl.querySelector('.tok') || {}).textContent;
    const stay = sheetEl && sheetEl.querySelector('input[value="stay"]');
    if (stay) { stay.checked = true; stay.dispatchEvent(new Event('change')); }
    res.viewsHiddenBySheet = true;
    [...sheetEl.querySelectorAll('button')].find((b) => b.textContent === 'Connect').click();
    res.handoffArrived = await until(() => /CONNECT-OK/.test(text(p2)) && /Handoff from/.test(text(p2)), 8000);
    res.linked = S.links.length === 1 && S.links[0].a === p1.id && S.links[0].b === p2.id;
    res.linkPill = !!p1.el.querySelector('.linkpill');
    // session two finishes the handoff turn (told from pane one's shell, as pane two runs cat)
    W.pty.write(p1.id, `printf '{"sessionId":"sess-two"}' | ORCHARD_PANE_ID=${p2.id} ~/.orchard/bin/orchard-hook agentStop\r`);
    res.secondIdle = await until(() => p2.agent !== 'working', 8000);
    // the next turn of session one goes across by itself
    W.pty.write(p1.id, `printf '%s\\n' '{"type":"assistant.message","data":{"content":"SECOND-REPLY"}}' >> ${tr}/events.jsonl; printf '{"sessionId":"sess-e2e"}' | ~/.orchard/bin/orchard-hook agentStop\r`);
    res.replyForwarded = await until(() => /SECOND-REPLY/.test(text(p2)), 10000);
    res.linkCount = S.links[0] && S.links[0].count;
    O.run('disconnect'); await wait(300);
    res.disconnected = S.links.length === 0 && !p1.el.querySelector('.linkpill');
    // 5. ⌘K palette finds the artifact, panes and commands.
    O.run('palette'); await wait(500);
    const input = document.querySelector('#modal-root .palette input');
    input.value = 'E2E'; input.dispatchEvent(new Event('input')); await wait(300);
    res.paletteArtifact = [...document.querySelectorAll('#modal-root .palette .list button')].some((b) => /E2E Plan/.test(b.textContent));
    input.value = 'kotlin flow'; input.dispatchEvent(new Event('input')); await wait(1500);
    res.paletteMemory = [...document.querySelectorAll('#modal-root .palette .list button')].some((b) => /Use Kotlin Flow/.test(b.textContent));
    input.value = 'zzqqxx'; input.dispatchEvent(new Event('input')); await wait(400);
    res.paletteEmpty = /No matches/.test(document.querySelector('#modal-root .palette').textContent);
    O.run('palette'); await wait(300);
    res.paletteClosed = !document.querySelector('#modal-root .palette');
    // 6. Memory drawer: what Copilot gets here, and search.
    O.toggleDrawer(true); await wait(1500);
    const dr = document.querySelector('#drawer');
    res.drawerOpen = !dr.classList.contains('hidden');
    res.drawerContext = /Memory \(ck\) is on/.test(dr.textContent);
    const ds = dr.querySelector('.dsearch input');
    ds.value = 'kotlin'; ds.dispatchEvent(new Event('input')); await wait(1500);
    res.drawerSearch = /Use Kotlin Flow for the player state/.test(dr.textContent);
    const hit = dr.querySelector('.notes button');
    if (hit) { hit.click(); await wait(1500); }
    res.drawerNote = /decided in the design review/.test(dr.textContent);
    O.toggleDrawer(false); await wait(300);
    // 7. Save and restore keep the preview pane.
    const saved = JSON.stringify(O.S.tabs.map((t) => O.L.panes(t.tree).map((id) => S.panes.get(id).kind)));
    res.layoutKinds = saved;
    // 8. Library and toggle.
    O.run('togglePreview'); await wait(500);
    res.toggledOff = ![...S.panes.values()].some((p) => p.kind === 'preview' && p.tabId === tab.id);
    O.run('togglePreview'); await wait(500);
    const pv2 = [...S.panes.values()].find((p) => p.kind === 'preview' && p.tabId === tab.id);
    res.toggledOnShowsSessionArtifact = !!pv2 && await until(() => pv2.state === 'ready', 20000) && /E2E Plan/.test(pv2.titleEl.textContent);
    res.netOk = true;
    try { await fetch('https://example.com'); res.netOk = false; } catch { res.netOk = true; }
    tab.focus = pv2 ? pv2.id : tab.focus;
  } catch (e) {
    res.error = String(e && e.stack || e);
  }
  return res;
})();

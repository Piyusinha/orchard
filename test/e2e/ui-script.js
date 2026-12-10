(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const O = window.__orchard;
  const text = (p) => { const b = p.term.buffer.active; const out = []; for (let i = 0; i < b.length; i++) out.push(b.getLine(i).translateToString(true)); return out.join('\n'); };
  const res = {}; const log = (s) => console.log("E2E " + s);
  // Orchard opens on the welcome screen: start with one tab.
  if (!window.__orchard.S.tabs.length) { window.__orchard.run('newTab'); await wait(1200); }
  const first = O.S.panes.get(O.S.tabs[0].focus);
  window.orchard.pty.write(first.id, 'echo ready-$TERM_PROGRAM\r');
  await wait(800); log("step1");
  res.firstPane = /ready-Orchard/.test(text(first));
  res.fileClip = await window.orchard.clipboard.readForPaste();
  O.run('splitRight'); await wait(900); log("step2");
  O.run('splitDown'); await wait(900); log("step3");
  const tab = O.S.tabs[0];
  res.panesInTab = O.L.panes(tab.tree).length;
  res.focusIsNewest = tab.focus === O.L.panes(tab.tree)[2];
  // arrow navigation
  O.run('focusDir', 'left'); await wait(200); log("step4");
  res.leftIsFirst = tab.focus === first.id;
  // paste plain text via the clipboard
  await window.orchard.clipboard.writeText('echo pasted-text-ok');
  res.clipAfterWrite = await window.orchard.clipboard.readForPaste();
  O.run('paste'); await wait(300); log("step5");
  window.orchard.pty.write(first.id, '\r'); await wait(700); log("step6");
  res.pasteText = /pasted-text-ok/.test(text(first));
  // send selection to another pane
  first.term.selectAll();
  const sel = first.term.getSelection();
  res.hasSelection = sel.length > 0;
  const target = O.S.panes.get(O.L.panes(tab.tree)[1]);
  target.term.paste('echo sent-to-second');
  window.orchard.pty.write(target.id, '\r'); await wait(700); log("step7");
  res.sentShows = /sent-to-second/.test(text(target));
  // zoom and restore
  O.run('zoomPane'); await wait(300); log("step8");
  res.zoomed = tab.zoom === tab.focus;
  O.run('zoomPane'); await wait(300); log("step9");
  res.unzoomed = tab.zoom === null;
  // new tab, switch tabs
  O.run('newTab'); await wait(900); log("step10");
  res.tabs = O.S.tabs.length;
  O.run('gotoTab', 0); await wait(400); log("step11");
  res.activeTab = O.S.active;
  // find
  O.run('find'); await wait(200); log("step12");
  res.findOpen = !!document.querySelector('.findbar');
  const fi = document.querySelector('.findbar input'); fi.value = 'ready'; fi.dispatchEvent(new Event('input')); await wait(300); log("step13");
  res.findCount = document.querySelector('.findbar .count').textContent;
  fi.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); await wait(100); log("step14");
  // exit code and restart
  const third = O.S.panes.get(O.L.panes(tab.tree)[2]);
  window.orchard.pty.write(third.id, 'exit 2\r'); await wait(900); log("step15");
  res.exitShown = /exit code 2/.test(text(third));
  res.tabError = tab.error === true;
  O.run('shortcuts'); await wait(200); log("step16");
  res.shortcutsSheet = !!document.querySelector('.sheet .shortcuts');
  O.run('shortcuts'); await wait(100); log("step17");
  // close a pane
  O.run('closePane'); await wait(500); log("step18");
  res.afterClose = O.L.panes(tab.tree).length;
  // leave a nice screen for the screenshot
  window.orchard.pty.write(first.id, 'clear; printf "\\033[1;32mOrchard\\033[0m is running.\\n"; ls -la /tmp | head -5\r');
  O.run('splitDown'); await wait(900); log("step19");
  // the window itself must not be able to reach the internet
  try { await fetch('https://example.com/'); res.fetchBlocked = false; } catch { res.fetchBlocked = true; }
  return res;
})();

'use strict';
// The only bridge between Orchard's page and the rest of the Mac. The page gets these
// functions and nothing else: no Node, no file system, no network.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const listen = (channel) => (cb) => {
  const fn = (_e, ...args) => cb(...args);
  ipcRenderer.on(channel, fn);
  return () => ipcRenderer.removeListener(channel, fn);
};

contextBridge.exposeInMainWorld('orchard', {
  pty: {
    spawn: (id, opts) => ipcRenderer.invoke('pty:spawn', id, opts),
    write: (id, data) => ipcRenderer.send('pty:write', id, data),
    resize: (id, cols, rows) => ipcRenderer.send('pty:resize', id, cols, rows),
    kill: (id) => ipcRenderer.invoke('pty:kill', id),
    info: (id) => ipcRenderer.invoke('pty:info', id),
    onData: listen('pty:data'),
    onExit: listen('pty:exit'),
  },
  clipboard: {
    readForPaste: () => ipcRenderer.invoke('clip:read'),
    writeText: (t) => ipcRenderer.invoke('clip:writeText', t),
    paste: () => ipcRenderer.invoke('edit:paste'),
  },
  files: {
    pathFor: (file) => {
      try {
        return webUtils.getPathForFile(file) || '';
      } catch {
        return '';
      }
    },
    saveImage: (bytes, ext) => ipcRenderer.invoke('paste:saveImage', bytes, ext),
  },
  memory: {
    status: () => ipcRenderer.invoke('mem:status'),
    save: (note) => ipcRenderer.invoke('mem:save', note),
    context: (cwd) => ipcRenderer.invoke('mem:context', cwd),
    search: (q, cwd) => ipcRenderer.invoke('mem:search', q, cwd),
    open: (title, cwd) => ipcRenderer.invoke('mem:open', title, cwd),
    proposals: () => ipcRenderer.invoke('mem:proposals'),
    decide: (action, n) => ipcRenderer.invoke('mem:decide', action, n),
  },
  artifacts: {
    status: () => ipcRenderer.invoke('oa:status'),
    list: () => ipcRenderer.invoke('oa:list'),
    view: (id) => ipcRenderer.invoke('oa:view', id),
    home: () => ipcRenderer.invoke('oa:home'),
    restart: () => ipcRenderer.invoke('oa:restart'),
    openInOrchard: (on) => ipcRenderer.invoke('oa:openInOrchard', on),
    onState: listen('oa:state'),
    onChanged: listen('oa:changed'),
    onWake: listen('oa:wake'),
    onView: listen('oa:view'),
    onOpen: listen('oa:open'),
    sync: (list) => ipcRenderer.send('views:sync', list),
    command: (id, name) => ipcRenderer.invoke('views:cmd', id, name),
    currentUrl: (id) => ipcRenderer.invoke('views:url', id),
  },
  copilot: {
    session: (paneId) => ipcRenderer.invoke('copilot:session', paneId),
    reply: (paneId) => ipcRenderer.invoke('copilot:reply', paneId),
    sessions: () => ipcRenderer.invoke('copilot:sessions'),
    forget: (paneId) => ipcRenderer.invoke('copilot:forget', paneId),
    onEvent: listen('copilot:event'),
  },
  showFile: (p) => ipcRenderer.invoke('show:file', p),
  pickFolder: (title) => ipcRenderer.invoke('pick:folder', title),
  recent: {
    list: () => ipcRenderer.invoke('recent:list'),
    add: (p) => ipcRenderer.invoke('recent:add', p),
  },
  layout: {
    load: () => ipcRenderer.invoke('layout:load'),
    save: (l) => ipcRenderer.invoke('layout:save', l),
  },
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    set: (k, v) => ipcRenderer.invoke('settings:set', k, v),
    onChange: listen('settings'),
  },
  menu: { context: (spec) => ipcRenderer.invoke('menu:context', spec) },
  notify: (n) => ipcRenderer.invoke('notify', n),
  openExternal: (url) => ipcRenderer.invoke('open:external', url),
  confirm: (o) => ipcRenderer.invoke('confirm', o),
  info: () => ipcRenderer.invoke('app:info'),
  onCommand: listen('cmd'),
  onWindowFocus: listen('windowFocus'),
});

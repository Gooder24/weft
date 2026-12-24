// Gives the app page (and only it: main.js checks the origin and the frame) the login and call window API, and a way
// to come to the front.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  collect: (spec) => ipcRenderer.invoke('collect', spec),
  cancelCollect: () => ipcRenderer.invoke('cancel-collect'),
  googleSignIn: (url) => ipcRenderer.invoke('google-signin', url),
  cancelGoogleSignIn: () => ipcRenderer.invoke('cancel-google-signin'),
  focus: () => ipcRenderer.invoke('focus'),
  // Call windows (main.js): the networks they can open, one chat each; forgetCalls signs them all out.
  callNetworks: ipcRenderer.sendSync('call-networks'),
  call: (spec) => ipcRenderer.invoke('call', spec),
  forgetCalls: () => ipcRenderer.invoke('call-forget'),
  // The follow window (main.js): a profile on Instagram or Facebook with only its follow / add-friend button.
  followNetworks: ipcRenderer.sendSync('follow-networks'),
  follow: (spec) => ipcRenderer.invoke('follow', spec),
  // The link window (main.js openOutside): a link this computer blocks opens in it, through asus. Settings ask only
  // whether this shell has it; the choice is the page's localStorage ep_browser.
  linkWindow: true,
  // Feed's YouTube (youtube.js): 'status', 'start', 'pause', 'seen' of the one hour a day this computer counts.
  youtube: (what) => ipcRenderer.invoke('youtube', what),
  // „Prejsť z Beeperu“ (main.js): a copy of Beeper Desktop's index.db and the cached files asked for, read in pieces;
  // beeperDone deletes the copy.
  beeperFind: () => ipcRenderer.invoke('beeper-find'),
  beeperPiece: (name, offset, length) => ipcRenderer.invoke('beeper-piece', name, offset, length),
  beeperMedia: (ids) => ipcRenderer.invoke('beeper-media', ids),
  beeperDone: () => ipcRenderer.invoke('beeper-done'),
  // „Kopírovať“ on a message's file (main.js copy-file): its bytes, put on the clipboard as a file.
  copyFile: ({ name, bytes }) => ipcRenderer.invoke('copy-file', { name, bytes }),
  // The board (main.js, localsend.js). A file goes by the path of the File the page holds (dropped or picked), so the
  // page cannot name another; a File without one (a pasted picture) goes as its bytes.
  board: {
    call: (op, ...args) => ipcRenderer.invoke('board', op, ...args),
    send: async ({ files = [], text, to } = {}) => ipcRenderer.invoke('board-send', {
      text, to,
      files: await Promise.all(Array.from(files, async (f) => {
        const path = webUtils.getPathForFile(f);
        return path ? { path } : { name: f.name, type: f.type, bytes: new Uint8Array(await f.arrayBuffer()) };
      })),
    }),
    on: (fn) => { const h = (_e, ev) => fn(ev); ipcRenderer.on('board', h); return () => ipcRenderer.off('board', h); },
  },
});

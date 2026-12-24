// The one hour of YouTube a day this computer counts (KarchiOS: /usr/lib/karchi/youtube, karchi-youtube.service).
// The service keeps the only count and closes YouTube in the kernel; Weft asks it, starts and pauses it, and says when a
// video is on the screen here (/seen), so Feed spends the same hour as the browser. Nothing here opens anything by itself.
const fs = require('node:fs');
const http = require('node:http');

// Read at each question: the self-test changes them.
const socketPath = () => process.env.SPRAVY_YOUTUBE_SOCKET || '/run/karchi-youtube/socket';
const service = () => process.env.SPRAVY_YOUTUBE_SERVICE || '/usr/lib/karchi/youtube';
const ASKS = new Set(['status', 'start', 'pause', 'seen']);

/** Whether this computer counts YouTube at all; one that does not has no hour and no lock. */
const counted = () => fs.existsSync(service()) || fs.existsSync(socketPath());

/** One question to the service: { left, limit, running, active, broken, error? }, seconds; null when it does not answer. */
const ask = (what) => new Promise((resolve) => {
  const req = http.request({ socketPath: socketPath(), path: `/${what}`, method: 'POST', timeout: 15000 }, (res) => {
    let text = '';
    res.setEncoding('utf8');
    res.on('data', (d) => { text += d; });
    res.on('error', () => resolve(null));
    res.on('end', () => { try { resolve(JSON.parse(text)); } catch { resolve(null); } });
  });
  req.on('timeout', () => req.destroy());
  req.on('error', () => resolve(null));
  req.end();
});

/** What Feed shows: `open` says whether a video may play now. Without an answer from a computer that counts it is
 *  closed; on one that does not count, YouTube is open unless the browser's policy blocks it (`blocked`). */
async function youtube(what, blocked) {
  if (!ASKS.has(what)) throw new Error('Not allowed');
  if (!counted()) return { counted: false, open: !blocked() };
  const now = await ask(what);
  if (!now) return { counted: true, open: false, left: 0, broken: true };
  return { counted: true, open: !!now.running, left: now.left, broken: !!now.broken, error: now.error };
}

/** An address of YouTube itself, whatever its country or player. */
const isYoutube = (url) => {
  try { return /(^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com)$/.test(new URL(url).hostname.toLowerCase().replace(/\.$/, '')); } catch { return false; }
};

module.exports = { youtube, isYoutube, counted };

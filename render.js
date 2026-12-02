// Renders index.html + scene.json to out/video.mp4 frame by frame.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { chromium } = require('playwright');

const ROOT = __dirname;
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'scene.json'), 'utf8'));
const FRAMES = path.join(ROOT, 'frames');
const OUT = path.join(ROOT, 'out');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json' };

fs.rmSync(FRAMES, { recursive: true, force: true });
fs.mkdirSync(FRAMES, { recursive: true });
fs.mkdirSync(OUT, { recursive: true });

const server = http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  const file = path.join(ROOT, url === '/' ? 'index.html' : url);
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404); return res.end();
  }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});

(async () => {
  await new Promise(r => server.listen(0, r));
  const port = server.address().port;

  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || undefined,
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']
  });
  const page = await browser.newPage({ viewport: { width: cfg.width, height: cfg.height } });
  page.on('console', m => console.log('[browser]', m.text()));
  page.on('pageerror', e => console.error('[page error]', e.message));

  await page.goto(`http://localhost:${port}/`);
  await page.waitForFunction('window.__ready === true', null, { timeout: 60000 });

  const total = Math.round(cfg.fps * cfg.duration);
  console.log(`Rendering ${total} frames at ${cfg.width}x${cfg.height}...`);
  for (let i = 0; i < total; i++) {
    await page.evaluate(t => window.renderFrame(t), i / cfg.fps);
    const name = String(i).padStart(5, '0') + '.png';
    await page.screenshot({ path: path.join(FRAMES, name) });
    if (i % 24 === 0) console.log(`  frame ${i}/${total}`);
  }
  await browser.close();
  server.close();

  console.log('Encoding with ffmpeg...');
  execFileSync('ffmpeg', [
    '-y', '-framerate', String(cfg.fps),
    '-i', path.join(FRAMES, '%05d.png'),
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '20', '-preset', 'veryfast',
    path.join(OUT, 'video.mp4')
  ], { stdio: 'inherit' });
  console.log('Done: out/video.mp4');
})().catch(e => { console.error(e); process.exit(1); });

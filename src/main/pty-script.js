'use strict';
// TEST ONLY (Linux CI without Electron headers): a pseudo-terminal through util-linux
// `script`, with the same surface Orchard uses from node-pty. Never used in the app:
// pty.js loads it only when ORCHARD_TEST_PTY=script, a variable the app never sets.
const { spawn: cpSpawn } = require('child_process');

function spawn(file, args, opts) {
  const cmd = [file, ...args].map((a) => `'${String(a).replace(/'/g, "'\\''")}'`).join(' ');
  const env = { ...opts.env, COLUMNS: String(opts.cols), LINES: String(opts.rows) };
  const child = cpSpawn('script', ['-qfec', `stty cols ${opts.cols} rows ${opts.rows} 2>/dev/null; exec ${cmd}`, '/dev/null'], { cwd: opts.cwd, env });
  const dataCbs = [];
  const exitCbs = [];
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (d) => dataCbs.forEach((cb) => cb(d)));
  child.stderr.on('data', (d) => dataCbs.forEach((cb) => cb(String(d))));
  child.on('exit', (code, signal) => exitCbs.forEach((cb) => cb({ exitCode: code ?? 0, signal })));
  return {
    pid: child.pid,
    process: file,
    onData: (cb) => dataCbs.push(cb),
    onExit: (cb) => exitCbs.push(cb),
    write: (d) => child.stdin.write(d),
    resize: () => {},
    kill: () => child.kill('SIGHUP'),
  };
}

module.exports = { spawn };

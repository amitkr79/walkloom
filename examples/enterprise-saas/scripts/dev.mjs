// Runs the API server and the Vite dev server together; Ctrl+C stops both.
import { spawn } from 'node:child_process';

const run = (script) =>
  spawn('pnpm', ['run', script], { stdio: 'inherit', shell: process.platform === 'win32' });

const children = [run('dev:server'), run('dev:web')];
const stop = () => children.forEach((c) => c.kill());
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
children.forEach((c) => c.on('exit', (code) => code && stop()));

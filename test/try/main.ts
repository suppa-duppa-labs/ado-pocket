import { refusal } from './refusal';

const refused = refusal(process.env);
if (refused) {
  console.error(refused);
  process.exit(1);
}

if (process.argv[2] === 'serve') await (await import('./serve')).serve();
else await (await import('./supervise')).supervise();

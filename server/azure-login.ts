import { adoToken, forgetToken } from './ado/client';

type Prompt = { url: string; code: string };
let current: { prompt: Promise<Prompt>; process: Bun.Subprocess } | null = null;

async function tenant(): Promise<string | null> {
  const proc = Bun.spawn(['az', 'account', 'show', '--query', 'tenantId', '-o', 'tsv'], {
    stdout: 'pipe',
    stderr: 'ignore',
  });
  const id = (await new Response(proc.stdout).text()).trim();
  return (await proc.exited) === 0 && id ? id : null;
}

async function readPrompt(stream: ReadableStream<Uint8Array>): Promise<Prompt> {
  const decoder = new TextDecoder();
  let text = '';
  for await (const chunk of stream) {
    text += decoder.decode(chunk, { stream: true });
    const match = /(https:\/\/\S+).*?code\s+([A-Z0-9]{6,})/s.exec(text);
    if (match?.[1] && match[2]) return { url: match[1], code: match[2] };
  }
  throw new Error('Azure did not offer a sign-in code');
}

export async function startAzureLogin(onDone: () => void): Promise<Prompt> {
  if (current) return current.prompt;
  const id = await tenant();
  const args = ['az', 'login', '--use-device-code', '--allow-no-subscriptions', '-o', 'none'];
  const process = Bun.spawn(id ? [...args, '--tenant', id] : args, {
    stdin: 'ignore',
    stdout: 'ignore',
    stderr: 'pipe',
    timeout: 15 * 60_000,
  });
  const prompt = readPrompt(process.stderr);
  current = { prompt, process };
  prompt.catch(() => {});
  process.exited.then(async () => {
    current = null;
    forgetToken();
    await adoToken().catch(() => {});
    onDone();
  });
  return prompt;
}

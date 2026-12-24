import { AdoError, adoAuthorization, forgetToken } from './ado/client';
import { currentTenant, signInWithBrowser } from './azure-cli';
import { config } from './config';

type Prompt = { url: string; code: string };
const waiting = new Map<boolean, Promise<Prompt>>();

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

async function withCode(tenant: string | null): Promise<{ prompt: Promise<Prompt>; done: Promise<unknown> }> {
  const args = ['az', 'login', '--use-device-code', '--allow-no-subscriptions', '-o', 'none'];
  const login = Bun.spawn(tenant ? [...args, '--tenant', tenant] : args, {
    env: process.env,
    stdin: 'ignore',
    stdout: 'ignore',
    stderr: 'pipe',
    timeout: 15 * 60_000,
  });
  return { prompt: readPrompt(login.stderr), done: login.exited };
}

/** `here` signs in with the browser of this computer; otherwise the answer is a code to enter on another device. */
export async function signInAgain(here: boolean, onDone: () => void): Promise<Prompt> {
  if (config.adoPat) throw new AdoError('Azure DevOps no longer accepts the access token', 409);
  const underway = waiting.get(here);
  if (underway) return underway;
  const tenant = config.tenant ?? (await currentTenant());
  const { prompt, done } = here
    ? { prompt: Promise.resolve({ url: '', code: '' }), done: signInWithBrowser(tenant).catch(() => {}) }
    : await withCode(tenant);
  waiting.set(here, prompt);
  prompt.catch(() => {});
  done.then(async () => {
    waiting.delete(here);
    forgetToken();
    await adoAuthorization().catch(() => {});
    onDone();
  });
  return prompt;
}

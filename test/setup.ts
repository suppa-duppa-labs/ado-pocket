import { afterAll } from 'bun:test';
import { rmSync } from 'node:fs';
import { root } from './env';

afterAll(() => rmSync(root, { recursive: true, force: true }));

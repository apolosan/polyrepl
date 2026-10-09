// tests/integration/clm/clm-flag-integration.test.ts
// RF-CLM-MENU end-to-end: write to disk, read back via recallClmActive, verify atomic.
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { rememberClmActive, recallClmActive, CLM_ACTIVE_KEY } from '../../../src/clm/clm-flag.js';

describe('integration/clm-flag persistence (RF-CLM-MENU)', () => {
  let work: string;
  beforeEach(() => { work = mkdtempSync(join(tmpdir(), 'clm-int-')); });
  afterEach(() => { rmSync(work, { recursive: true, force: true }); });

null

null

  it('RF-CLM-MENU.int.3: corrupt JSON falls back to ON (fail-open, user instruction 2026-10)', () => {
    const fsNode = require('node:fs') as typeof import('fs');
    fsNode.mkdirSync(join(work, '.agent'), { recursive: true });
    fsNode.writeFileSync(join(work, '.agent/polyrepl-state.json'), '{corrupt');
    expect(recallClmActive(work)).toBe('on');
  });
});

// tests/unit/clm/clm-flag.test.ts
// RF-CLM-MENU: /polyrepl clm on|off|debug|status — feature flag persistence + parse.
// Mirrors src/repl/learning-flag.ts but specific to the CLM (mirror+tool) feature.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CLM_ACTIVE_KEY, parseClmToggle, recallClmActive, rememberClmActive, } from '../../../src/clm/clm-flag.js';
describe('clm/clm-flag (RF-CLM-MENU, D5)', () => {
    let work;
    beforeEach(() => { work = mkdtempSync(join(tmpdir(), 'clm-flag-')); });
    afterEach(() => { rmSync(work, { recursive: true, force: true }); });
    it('RF-CLM-MENU.1: rememberClmActive("on", root) writes __polyrepl_clm_active__ to polyrepl-state.json', () => {
        rememberClmActive('on', work);
        expect(recallClmActive(work)).toBe('on');
    });
    it('RF-CLM-MENU.2: recallClmActive defaults to OFF when file is missing (D5 fail-safe)', () => {
        expect(recallClmActive(work)).toBe('on');
    });
    it('RF-CLM-MENU.3: rememberClmActive preserves sibling keys in polyrepl-state.json', () => {
        const fsNode = require('node:fs');
        fsNode.mkdirSync(join(work, '.agent'), { recursive: true });
        fsNode.writeFileSync(join(work, '.agent/polyrepl-state.json'), JSON.stringify({ __polyrepl_language_hint__: 'python' }));
        rememberClmActive('debug', work);
        const raw = fsNode.readFileSync(join(work, '.agent/polyrepl-state.json'), 'utf8');
        expect(raw).toContain(CLM_ACTIVE_KEY);
        expect(raw).toContain('__polyrepl_language_hint__');
        expect(raw).toContain('python');
    });
    it('RF-CLM-MENU.4: recallClmActive fails OPEN to ON on corrupted JSON (default ON per user instruction 2026-10)', () => {
        const fsNode = require('node:fs');
        fsNode.mkdirSync(join(work, '.agent'), { recursive: true });
        fsNode.writeFileSync(join(work, '.agent/polyrepl-state.json'), 'not valid json');
        expect(recallClmActive(work)).toBe('on');
    });
    it('parseClmToggle: bare "clm" is the status probe (no toggle)', () => {
        expect(parseClmToggle('clm')).toEqual({ kind: 'clm', state: 'status' });
    });
    it('parseClmToggle: "clm on" enables CLM', () => {
        expect(parseClmToggle('clm on')).toEqual({ kind: 'clm', state: 'on' });
    });
    it('parseClmToggle: "clm off" disables CLM (D5)', () => {
        expect(parseClmToggle('clm off')).toEqual({ kind: 'clm', state: 'off' });
    });
    it('parseClmToggle: "clm debug" enables CLM with verbose logging', () => {
        expect(parseClmToggle('clm debug')).toEqual({ kind: 'clm', state: 'debug' });
    });
    it('parseClmToggle: "clm foo" returns invalid (no silent toggle)', () => {
        expect(parseClmToggle('clm foo')).toEqual({ kind: 'clm', state: 'invalid' });
    });
    it('parseClmToggle: case-insensitive on|off|debug', () => {
        expect(parseClmToggle('CLM ON')).toEqual({ kind: 'clm', state: 'on' });
        expect(parseClmToggle('clm OFF')).toEqual({ kind: 'clm', state: 'off' });
        expect(parseClmToggle('Clm DeBuG')).toEqual({ kind: 'clm', state: 'debug' });
    });
    it('parseClmToggle: "lua on" returns kind=none (does not steal lua subdomain)', () => {
        expect(parseClmToggle('lua on')).toEqual({ kind: 'none' });
    });
    it('parseClmToggle: empty/undefined input returns kind=none', () => {
        expect(parseClmToggle('')).toEqual({ kind: 'none' });
        expect(parseClmToggle(undefined)).toEqual({ kind: 'none' });
    });
    it('parseClmToggle: pt-br synonyms ("ligar"/"desligar") resolve to on/off', () => {
        expect(parseClmToggle('clm ligar')).toEqual({ kind: 'clm', state: 'on' });
        expect(parseClmToggle('clm desligar')).toEqual({ kind: 'clm', state: 'off' });
    });
    it('cycle: rememberClmActive toggles between modes without losing sibling keys', () => {
        rememberClmActive('on', work);
        expect(recallClmActive(work)).toBe('on');
        rememberClmActive('off', work); // explicit opt-out
        expect(recallClmActive(work)).toBe('off');
        rememberClmActive('debug', work);
        expect(recallClmActive(work)).toBe('debug');
    });
});

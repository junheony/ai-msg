import { describe, expect, it } from 'vitest';
import { CODEX_CLI_MODEL, CODEX_MODELS, MODEL_INFO, DEFAULT_CODEX_MODEL, DEFAULT_SANDBOX, MODEL_LABEL, SANDBOX_LABEL, defaultGeminiSandbox, isCodexModel, modelLabelOf } from './models';

describe('sandbox defaults (D2, 다 붙여)', () => {
  it('GPT: workspace-write with network is the default and says so; Gemini keeps plan unless 자동 승인', () => {
    expect(DEFAULT_SANDBOX).toBe('workspace-write');
    expect(SANDBOX_LABEL['workspace-write']).toBe('작업폴더 쓰기 · 네트워크');
    expect(defaultGeminiSandbox(false)).toBe('read-only');
    expect(defaultGeminiSandbox(true)).toBe('workspace-write');
  });
});

describe('codex models (D1)', () => {
  it('only sol and astra; sol is the default; luna/terra/5.5/gpt-5.6-sol are not models', () => {
    expect(CODEX_MODELS).toEqual(['gpt-6-sol', 'gpt-6-astra']);
    expect(DEFAULT_CODEX_MODEL).toBe('gpt-6-sol');
    for (const bad of ['gpt-6-luna', 'gpt-5.6-sol', 'gpt-5.6-luna', 'gpt-5.6-terra', 'gpt-5.5', 'haiku']) expect(isCodexModel(bad)).toBe(false);
    expect(isCodexModel('gpt-6-astra')).toBe(true);
    expect(MODEL_LABEL['gpt-6-sol']).toBe('GPT Sol');
    expect(MODEL_LABEL.opus).toBe('Opus');
    expect(SANDBOX_LABEL['read-only']).toBe('읽기 전용');
  });

  it('Sol goes to the CLI as gpt-6.1-sol; the deck id stays gpt-6-sol', () => {
    expect(CODEX_CLI_MODEL).toEqual({ 'gpt-6-sol': 'gpt-6.1-sol', 'gpt-6-astra': 'gpt-6-astra' });
    expect(MODEL_INFO['gpt-6-sol'].name).toBe('GPT-6.1-Sol');
    expect(isCodexModel('gpt-6.1-sol')).toBe(false);
  });
});

describe('modelLabelOf (턴별 모델)', () => {
  it('deck aliases and Codex CLI slugs by MODEL_LABEL, Claude ids as family + version, others as they are', () => {
    expect(modelLabelOf('opus')).toBe('Opus');
    expect(modelLabelOf('gpt-6-sol')).toBe('GPT Sol');
    expect(modelLabelOf('gpt-6.1-sol')).toBe('GPT Sol');
    expect(modelLabelOf('claude-opus-5-5')).toBe('Opus 5.5');
    expect(modelLabelOf('claude-sonnet-4-5-20250929')).toBe('Sonnet 4.5');
    expect(modelLabelOf('claude-3-5-sonnet-20241022')).toBe('Sonnet');
    expect(modelLabelOf('claude-fable-1')).toBe('Fable 1');
    expect(modelLabelOf('some-model')).toBe('some-model');
  });
});

describe('Grok models', () => {
  it('four models, 4.7 by default; the CLI ids are the same names; 4.5 has no xhigh; 256k context; Grok accounts are x1 only', async () => {
    const m = await import('./models');
    const a = await import('./accounts');
    expect(m.GROK_MODELS).toEqual(['grok-4.7', 'grok-4.7-build-fast', 'grok-4.6', 'grok-4.5']);
    expect(m.DEFAULT_GROK_MODEL).toBe('grok-4.7');
    expect(m.GROK_CLI_ALIAS).toEqual({ 'grok-4.7': 'grok-4.7', 'grok-4.7-build-fast': 'grok-4.7-build-fast', 'grok-4.6': 'grok-4.6', 'grok-4.5': 'grok-4.5' });
    expect(m.MODEL_LABEL['grok-4.7']).toBe('Grok 4.7');
    expect(m.MODEL_LABEL['grok-4.7-build-fast']).toBe('Grok 4.7 Fast');
    expect(m.MODEL_INFO['grok-4.7-build-fast'].description).toContain('2배 가격');
    for (const id of ['grok-4.7', 'grok-4.7-build-fast', 'grok-4.6'] as const) expect(m.MODEL_EFFORTS[id]).toEqual(['low', 'medium', 'high', 'xhigh']);
    expect(m.MODEL_LABEL['grok-4.6']).toBe('Grok 4.6');
    expect(m.MODEL_LABEL['grok-4.5']).toBe('Grok 4.5');
    expect(m.MODEL_EFFORTS['grok-4.5']).toEqual(['low', 'medium', 'high']);
    expect(m.DEFAULT_EFFORT.grok).toBe('high');
    expect(m.isGrokModel('grok-4.6')).toBe(true);
    expect(m.isGrokModel('grok')).toBe(false);
    expect(m.contextWindowOf('grok-4.5')).toBe(256_000);
    expect(m.contextWindowOf('grok-4.7')).toBe(256_000);
    expect(a.GROK_ACCOUNTS).toEqual(['x1', 'x2']);
    expect(a.isGrokAccount('x1')).toBe(true);
    expect(a.isGrokAccount('x2')).toBe(true);
    expect(a.isGrokAccount('x3')).toBe(false);
    expect(a.isGrokAccount('g2')).toBe(false);
    expect(a.GROK_LABEL.x1).toBe('X1');
    expect(a.GROK_LABEL.x2).toBe('X2');
    expect(a.grokSeatHome('x1', '/home/u')).toBe('/home/u/.grok');
    expect(a.grokSeatHome('x2', '/home/u/')).toBe('/home/u/.grok-x2');
  });
});

describe('gemini models (agy 1.5.22)', () => {
  it('Neon is selectable and the default; CLI slug is gemini-4-neon; Neon allows xhigh; Argon/Flash do not', async () => {
    const m = await import('./models');
    expect(m.GEMINI_MODELS).toEqual(['gemini-neon', 'gemini-pro', 'gemini-flash']);
    expect(m.DEFAULT_GEMINI_MODEL).toBe('gemini-neon');
    expect(m.GEMINI_CLI_ALIAS).toEqual({ 'gemini-neon': 'gemini-4-neon', 'gemini-pro': 'gemini-4-argon', 'gemini-flash': 'gemini-3.8-flash' });
    expect(m.MODEL_LABEL['gemini-neon']).toBe('Gemini 4 Neon');
    expect(m.MODEL_INFO['gemini-neon'].name).toBe('Gemini 4 Neon');
    expect(m.isGeminiModel('gemini-neon')).toBe(true);
    expect(m.isGeminiModel('gemini-pro')).toBe(true);
    expect(m.isGeminiModel('gemini-4-neon')).toBe(false);
    expect(m.MODEL_EFFORTS['gemini-neon']).toEqual(['low', 'medium', 'high', 'xhigh']);
    expect(m.effortFor('gemini-neon', 'xhigh')).toBe('xhigh');
    expect(m.MODEL_EFFORTS['gemini-pro']).toEqual(['low', 'medium', 'high']);
    expect(m.MODEL_EFFORTS['gemini-flash']).toEqual(['low', 'medium', 'high']);
    expect(m.effortFor('gemini-pro', 'xhigh')).toBeNull();
    expect(m.effortFor('gemini-flash', 'high')).toBe('high');
    expect(m.contextWindowOf('gemini-neon')).toBe(512_000);
    expect(m.contextWindowOf('gemini-4-neon')).toBe(512_000);
  });
});

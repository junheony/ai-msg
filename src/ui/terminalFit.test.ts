import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(__dirname, 'styles.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const rule = (selector: string): string => css.split('}').map((r) => r.split('{')).find(([sel]) => sel?.trim() === selector)?.[1] ?? '';

describe('terminal fit for long text', () => {
  it('keeps the thinking summary inside its column', () => {
    expect(rule('.thinking > summary')).toMatch(/max-width:\s*100%/);
  });

  it('keeps tool input and output text clear of the copy button', () => {
    expect(rule('.tool-pre > pre')).toMatch(/padding-right:\s*40px/);
  });
});

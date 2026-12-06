import { describe, expect, test } from 'bun:test';
import { instructionsFor, toolsFor } from '@marklayer/agent-tools';
import { publicToolName, publicToolText } from './tool-names';

describe('public tool names', () => {
  test('every tool served over HTTP is published under markup_', () => {
    for (const tool of toolsFor('http')) {
      expect(publicToolName(tool.name)).toMatch(/^markup_/);
      // A description pointing an agent at a name it cannot call is a silent dead end.
      expect(publicToolText(tool.description)).not.toContain('marklayer_');
    }
  });

  test('the server instructions name the published tools', () => {
    for (const readOnly of [null, 'link', 'session'] as const) {
      expect(publicToolText(instructionsFor({ transport: 'http', readOnly }))).not.toContain('marklayer_');
    }
  });
});

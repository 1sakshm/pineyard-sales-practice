import { describe, expect, it } from 'vitest';
import { curlCommand, exampleBody } from '@/lib/lead-intake/example';
import type { LeadMapping } from '@/lib/types';

/**
 * The command the secret URL dialog offers: a lead shaped the way this
 * campaign reads leads, holding placeholders only — never a real person from
 * the stored sample — so it can be pasted and run as it stands.
 */

const mapping = (over: Partial<LeadMapping> = {}): LeadMapping => ({
  listPath: null,
  fields: { phone: ['contact.mobile'], name: [], email: [], tags: [] },
  variables: {},
  skipIf: [],
  ...over,
});

describe('exampleBody', () => {
  it('is the standard format when the campaign has no mapping', () => {
    expect(exampleBody(null)).toEqual({ leads: [{ phone: '9876543210', name: 'Test Lead' }] });
  });

  it('writes a placeholder at the first path of each slot, inside the list path', () => {
    const body = exampleBody(
      mapping({
        listPath: 'data.leads',
        fields: {
          phone: ['contact.mobile', 'contact.phone'],
          name: ['contact.full_name'],
          email: ['contact.email'],
          tags: ['tags'],
        },
        variables: { city: ['city'], budget: ['budget_inr'] },
      }),
    );
    expect(body).toEqual({
      data: {
        leads: [
          {
            contact: { mobile: '9876543210', full_name: 'Test Lead', email: 'test@example.com' },
            tags: ['test'],
            city: 'example',
            budget_inr: 'example',
          },
        ],
      },
    });
  });

  it('makes an array where a path segment is a number', () => {
    expect(exampleBody(mapping({ fields: { phone: ['phones.0'], name: [], email: [], tags: [] } }))).toEqual({
      phones: ['9876543210'],
    });
  });
});

describe('curlCommand', () => {
  it('posts the body as JSON to the URL', () => {
    const command = curlCommand('https://api.example.test/api/v1/hooks/pineyard_hook_x', { a: 1 });
    expect(command).toContain("curl -X POST 'https://api.example.test/api/v1/hooks/pineyard_hook_x'");
    expect(command).toContain("-H 'Content-Type: application/json'");
    expect(command).toContain(`-d '{"a":1}'`);
  });

  it('escapes a single quote in the URL the same way', () => {
    expect(curlCommand("https://x.test/a'b", { a: 1 })).toContain(`curl -X POST 'https://x.test/a'\\''b'`);
  });

  it('escapes a single quote inside the body for the shell', () => {
    expect(curlCommand('https://x.test', { name: "O'Brien" })).toContain(`-d '{"name":"O'\\''Brien"}'`);
  });
});

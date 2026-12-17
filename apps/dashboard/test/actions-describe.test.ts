import { describe, expect, it } from 'vitest';
import { describeInput } from '@/lib/actions/describe';

/**
 * An owned action's configuration, as a line somebody can read at a glance.
 *
 * The list is the answer to "what does this agent actually do around a call",
 * and the field that answers it is different per source: for a sheet it is
 * which sheet, for an email it is who it goes to. A generic dump of the input
 * object answers it for none of them, and a summary that names no field at
 * all — which is what the row showed before — answers it for none either.
 */

describe('a Google Sheets lookup', () => {
  it('names the sheet and the tab it reads', () => {
    const fields = describeInput('google_sheets', 'lookup_row', {
      spreadsheet_id: 'sheet-abc',
      sheet_name: 'Leads',
      match_column: 'Phone',
      match_value: '{{callee_phone}}',
      columns: [{ header: 'Business', variable: 'business_name' }],
    });

    expect(fields).toContainEqual({ label: 'Spreadsheet', value: 'sheet-abc' });
    expect(fields).toContainEqual({ label: 'Sheet', value: 'Leads' });
  });

  it('says which column it matches on, and against what', () => {
    const fields = describeInput('google_sheets', 'lookup_row', {
      spreadsheet_id: 'sheet-abc',
      sheet_name: 'Leads',
      match_column: 'Phone',
      match_value: '{{callee_phone}}',
    });

    expect(fields).toContainEqual({ label: 'Match', value: 'Phone = {{callee_phone}}' });
  });
});

describe('an email', () => {
  it('names the recipient and the subject, which is what distinguishes two of them', () => {
    const fields = describeInput('gmail', 'send_email', {
      to: '{{extraction.email}}',
      subject: 'Thanks for your time',
      body: 'A long body nobody needs to read from a list row',
    });

    expect(fields).toContainEqual({ label: 'To', value: '{{extraction.email}}' });
    expect(fields).toContainEqual({ label: 'Subject', value: 'Thanks for your time' });
    // The body is the one field that cannot be summarised in a row, and
    // truncating prose to 40 characters reads as a bug rather than a summary.
    expect(fields.some((field) => field.label === 'Body')).toBe(false);
  });
});

describe('a calendar event', () => {
  it('names what is booked and when', () => {
    const fields = describeInput('google_calendar', 'create_event', {
      summary: 'Callback with {{contact_name}}',
      start: '{{extraction.callback_at}}',
      duration_minutes: 30,
    });

    expect(fields).toContainEqual({ label: 'Event', value: 'Callback with {{contact_name}}' });
    expect(fields).toContainEqual({ label: 'Starts', value: '{{extraction.callback_at}}' });
  });
});

describe('a source this build does not know', () => {
  it('falls back to the input’s own scalar fields rather than showing nothing', () => {
    // A hook source the platform added after this app shipped. Rendering
    // nothing would say "configured with nothing", which is false and is the
    // exact failure the tab exists to fix.
    const fields = describeInput('hubspot', 'create_deal', {
      pipeline: 'sales',
      amount: 4200,
    });

    expect(fields).toContainEqual({ label: 'pipeline', value: 'sales' });
    expect(fields).toContainEqual({ label: 'amount', value: '4200' });
  });

  it('leaves out nested structures, which do not fit on a row', () => {
    const fields = describeInput('hubspot', 'create_deal', {
      pipeline: 'sales',
      line_items: [{ sku: 'a' }, { sku: 'b' }],
    });

    expect(fields.some((field) => field.label === 'line_items')).toBe(false);
  });

  it('stops at four fields, so one action cannot crowd out the rest of the list', () => {
    const fields = describeInput('hubspot', 'create_deal', {
      a: '1',
      b: '2',
      c: '3',
      d: '4',
      e: '5',
      f: '6',
    });

    expect(fields).toHaveLength(4);
  });
});

describe('a function hook', () => {
  it('has no shape of its own, so its input keys are the summary', () => {
    const fields = describeInput(null, null, { contact_id: '{{pineyard_contact_id}}' });

    expect(fields).toContainEqual({ label: 'contact_id', value: '{{pineyard_contact_id}}' });
  });

  it('says nothing when there is nothing configured', () => {
    expect(describeInput(null, null, {})).toEqual([]);
    expect(describeInput(null, null, undefined)).toEqual([]);
  });
});

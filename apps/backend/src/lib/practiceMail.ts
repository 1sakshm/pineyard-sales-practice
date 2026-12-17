import { env } from './env.js';
import { isTestAuthEnabled } from '../middleware/auth.js';

/**
 * Branded Sales Practice email (invites, nudges, digests), through Resend's
 * REST API with plain `fetch` — no SDK, no new dependency.
 *
 * Configured by `RESEND_API_KEY` + `PRACTICE_EMAIL_FROM`; with either unset
 * nothing is sent and the answer is `NOT_SENT`, so callers can fall back
 * (invites use Clerk's own email). Never throws.
 *
 * **Logs never include the address**, and a failure is reported as the
 * provider's error CODE only (S9): a provider message can echo the recipient.
 * Copy never says "Vocobase" — every sender of this module writes Pineyard copy.
 */

export interface PracticeEmail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface PracticeEmailResult {
  status: 'SENT' | 'NOT_SENT' | 'FAILED';
  errorCode?: string;
}

const RESEND_URL = 'https://api.resend.com/emails';
const TIMEOUT_MS = 10_000;

/** Test seam: replaces the transport (vitest). */
let transport: ((email: PracticeEmail) => Promise<PracticeEmailResult>) | null = null;

/** True when branded mail can be sent on this deployment (or a test transport is installed). */
export function practiceMailConfigured(): boolean {
  if (transport) return true;
  return Boolean(env.resendApiKey && env.practiceEmailFrom) && !isTestAuthEnabled();
}
export function setPracticeMailTransport(fn: ((email: PracticeEmail) => Promise<PracticeEmailResult>) | null): void {
  transport = fn;
}

/** A short, safe code from a provider error body: never its message. */
function errorCodeOf(status: number, body: unknown): string {
  if (body && typeof body === 'object') {
    const rec = body as Record<string, unknown>;
    const name = typeof rec.name === 'string' ? rec.name : typeof rec.code === 'string' ? rec.code : null;
    if (name && /^[a-z0-9_.-]{1,64}$/i.test(name)) return name;
  }
  return `HTTP_${status}`;
}

export async function sendPracticeEmail(email: PracticeEmail): Promise<PracticeEmailResult> {
  if (transport) return transport(email);
  if (!practiceMailConfigured()) return { status: 'NOT_SENT' };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(RESEND_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.resendApiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: env.practiceEmailFrom, to: [email.to], subject: email.subject, text: email.text, html: email.html }),
      signal: controller.signal,
    });
    if (res.ok) return { status: 'SENT' };
    const body = await res.json().catch(() => null);
    const errorCode = errorCodeOf(res.status, body);
    console.warn(`[practice-mail] send refused: ${errorCode}`);
    return { status: 'FAILED', errorCode };
  } catch (err) {
    const errorCode = err instanceof Error && err.name === 'AbortError' ? 'TIMEOUT' : 'NETWORK_ERROR';
    console.warn(`[practice-mail] send failed: ${errorCode}`);
    return { status: 'FAILED', errorCode };
  } finally {
    clearTimeout(timer);
  }
}

/** Escapes text for the HTML body. */
export function escapeHtml(raw: string): string {
  return raw.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

/** The one Pineyard email layout: a heading, paragraphs, one button. */
export function practiceEmailHtml(input: {
  heading: string;
  paragraphs: string[];
  cta?: { label: string; url: string };
  /** Why the reader got this; defaults to the agent-facing sentence. */
  footer?: string;
}): string {
  const footer = input.footer ?? 'You received this because your manager added you to Pineyard Sales Practice.';
  const p = input.paragraphs.map((t) => `<p style="margin:0 0 14px;font-size:15px;line-height:22px;color:#1f2937">${escapeHtml(t)}</p>`).join('');
  const button = input.cta
    ? `<p style="margin:22px 0"><a href="${escapeHtml(input.cta.url)}" style="display:inline-block;background:#111827;color:#ffffff;text-decoration:none;padding:11px 20px;border-radius:8px;font-size:15px;font-weight:600">${escapeHtml(input.cta.label)}</a></p>`
    : '';
  return (
    `<!doctype html><html><body style="margin:0;padding:24px;background:#f3f4f6;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif">` +
    `<div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px;padding:28px">` +
    `<p style="margin:0 0 18px;font-size:13px;font-weight:700;letter-spacing:.08em;color:#6b7280">Pineyard SALES PRACTICE</p>` +
    `<h1 style="margin:0 0 16px;font-size:20px;line-height:28px;color:#111827">${escapeHtml(input.heading)}</h1>` +
    p +
    button +
    `<p style="margin:18px 0 0;font-size:12px;line-height:18px;color:#9ca3af">${escapeHtml(footer)}</p>` +
    `</div></body></html>`
  );
}

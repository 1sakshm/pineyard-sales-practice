import Link from 'next/link';
import { CopyButton } from '@/components/calls/copy-button';

/**
 * How to use a key once it exists: one request, copied from here and run.
 *
 * The address is the backend's public one (`publicApiUrl` on the key list),
 * not the dashboard's own API base: in production that base is a proxy path,
 * and a command built on it does nothing pasted into a terminal. With none
 * configured the address stays a placeholder and the page says so, rather
 * than offering a command that cannot work. The key is a placeholder
 * deliberately — the real one is shown once, in its own dialog, and never
 * written into anything else on the page.
 */
export function pushLeadsExample(apiUrl: string | null): string {
  return `curl -X POST ${apiUrl ?? '<API_URL>'}/api/v1/campaigns/<CAMPAIGN_ID>/leads \\
  -H "Authorization: Bearer <YOUR_API_KEY>" \\
  -H "Content-Type: application/json" \\
  -d '{
    "leads": [
      {
        "phone": "9876543210",
        "name": "Ravi",
        "email": "ravi@example.com",
        "tags": ["website"],
        "metadata": { "city": "Pune" }
      }
    ]
  }'`;
}

function Code({ children }: { children: React.ReactNode }) {
  return <code className="font-mono text-[12.5px] text-[var(--text)]">{children}</code>;
}

export function PushLeadsHelp({ apiUrl }: { apiUrl: string | null }) {
  const example = pushLeadsExample(apiUrl);
  return (
    <section
      aria-labelledby="push-leads-title"
      className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-4"
    >
      <h2 id="push-leads-title" className="text-[13.5px] font-medium">
        Push leads
      </h2>
      <p className="mt-1 max-w-[68ch] text-[13px] text-[var(--text-muted)]">
        Send up to 1,000 leads per request into a campaign. Numbers without a country
        code are read in the campaign’s default country (India unless it was set). Each
        lead may also carry a <Code>name</Code>, an <Code>email</Code> and a list of{' '}
        <Code>tags</Code>. Keys under <Code>metadata</Code> reach the agent as variables
        through the campaign’s column mapping.
      </p>

      <div className="relative mt-3">
        <pre className="overflow-x-auto rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] px-3.5 py-3 pr-12 font-mono text-[12px] leading-[1.6] text-[var(--text)]">
          {example}
        </pre>
        <CopyButton value={example} label="Copy command" className="absolute top-2 right-2" />
      </div>
      {apiUrl ? null : (
        <p className="mt-2 max-w-[68ch] text-[12.5px] text-[var(--text-muted)]">
          This deployment’s public API address is not configured, so{' '}
          <Code>&lt;API_URL&gt;</Code> stands in for it. Ask whoever runs it for the address.
        </p>
      )}

      <ul className="mt-3 max-w-[68ch] list-disc space-y-1.5 pl-5 text-[13px] text-[var(--text-muted)]">
        <li>
          To find a campaign’s id, call <Code>GET /api/v1/campaigns</Code> with the same key.
        </li>
        <li>
          The response counts the leads <Code>added</Code> and the <Code>duplicates</Code>{' '}
          already on the campaign, and lists each <Code>invalid</Code> lead by its position
          with the reason it was refused.
        </li>
        <li>
          A campaign that had finished starts dialing again when new leads arrive. If it
          cannot, it stays paused and the response says why. A campaign that was stopped,
          or one that only answers calls, takes no leads at all: the request is refused
          with a 409 and nothing is added.
        </li>
      </ul>
    </section>
  );
}

/**
 * The other way in. A CRM's webhook or a no-code tool can rarely set an
 * Authorization header, and a key pasted into one acts for the whole
 * workspace. A campaign's secret URL needs neither and names one campaign, so
 * the page that hands out keys says where that is.
 */
export function SecretUrlPointer() {
  return (
    <section
      aria-labelledby="secret-url-pointer-title"
      className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-4"
    >
      <h2 id="secret-url-pointer-title" className="text-[13.5px] font-medium">
        Sending from a CRM’s webhook?
      </h2>
      <p className="mt-1 max-w-[68ch] text-[13px] text-[var(--text-muted)]">
        Use a campaign’s secret URL instead: no key or header needed, and it reads your
        CRM’s own payload. Make one on the campaign’s Lead intake tab.{' '}
        <Link href="/campaigns" className="text-[var(--accent)] hover:underline">
          Open campaigns
        </Link>
      </p>
    </section>
  );
}

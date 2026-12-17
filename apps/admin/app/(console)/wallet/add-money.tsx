'use client';

import { useState } from 'react';
import type { TopupConfig, TopupRow } from '@/lib/types';
import { TopupForm } from './topup-form';
import { TopupWatch } from './topup-watch';

/** The form until a link exists, then the link until it settles. Starts on
 *  the newest open link so a reload mid-payment lands back on it. */
export function AddMoney({ config, openLinks }: { config: TopupConfig; openLinks: TopupRow[] }) {
  const [current, setCurrent] = useState<TopupRow | null>(openLinks[0] ?? null);

  if (current) {
    return (
      <TopupWatch
        key={current.payment_order_id}
        initial={current}
        onReset={() => setCurrent(null)}
      />
    );
  }
  return <TopupForm config={config} openLinks={openLinks} onCreated={setCurrent} />;
}

'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useRef, useState, type FormEvent } from 'react';
import { Button, Input } from '@/components/ui/primitives';

/**
 * A search box that puts its term in the URL.
 *
 * Submitted rather than typed-through: a filtered listing is a page staff
 * paste to each other, and a request per keystroke would spend a shared rate
 * limit on a half-typed address.
 */
export function SearchField({
  basePath,
  placeholder,
  param = 'search',
  keep = ['filter'],
  maxLength,
}: {
  basePath: string;
  placeholder: string;
  /** The query key the term is submitted under. Listings take `search`; the
   *  activity log's API spells it `q`, and the URL says what the API says. */
  param?: string;
  /** Params a search narrows within rather than resetting — a filter tab, or
   *  the id a page arrived scoped to. */
  keep?: readonly string[];
  /** The API's own cap on the term, when it has one. Passed only by a call
   *  site whose endpoint refuses a longer one: the browser stopping a paste at
   *  the limit is cheaper than a round trip that comes back a 400. It is a
   *  courtesy rather than the guard — a hand-edited URL never meets it — so the
   *  page still has to answer for the refusal. */
  maxLength?: number;
}) {
  const router = useRouter();
  const params = useSearchParams();

  // The URL owns the term. When it changes underneath us — Clear filters,
  // back/forward — the box follows it; when some *other* param changes (a
  // filter tab mid-typing), what is being typed survives.
  const searchParam = params.get(param) ?? '';
  const [value, setValue] = useState(searchParam);
  const synced = useRef(searchParam);
  if (searchParam !== synced.current) {
    synced.current = searchParam;
    setValue(searchParam);
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();

    const query = new URLSearchParams();
    // The active filters are kept: searching narrows the view, it does not
    // silently reset it — the same symmetry the filter tabs keep with `search`.
    for (const key of keep) {
      const current = params.get(key);
      if (current) query.set(key, current);
    }
    if (value.trim()) query.set(param, value.trim());
    // Deliberately drops `page`: page 4 of the old result set says nothing
    // about the new one.
    const suffix = query.toString();

    router.push(suffix ? `${basePath}?${suffix}` : basePath);
  }

  return (
    <form onSubmit={onSubmit} className="flex items-center gap-2">
      {/* The width lives on the wrapper, not on the field: `Input` is `w-full`
          and two width utilities on one element resolve by stylesheet order
          rather than by the order they are written, which is how a 300px box
          renders at 240px and clips its own placeholder. */}
      <div className="w-[300px] max-w-full">
        <Input
          type="search"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder={placeholder}
          aria-label={placeholder}
          maxLength={maxLength}
        />
      </div>
      <Button type="submit">Search</Button>
    </form>
  );
}

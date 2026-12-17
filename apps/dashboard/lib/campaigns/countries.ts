/**
 * The countries an uploaded number with no country code may be read as.
 *
 * A short list rather than every ISO code: these are the markets this product
 * dials, and a select of two hundred entries is a search box nobody asked for.
 * The API takes any ISO-3166 alpha-2 code, so nothing here narrows what a
 * campaign can be configured with — only what this form offers.
 *
 * (The Overview form still carries its own copy of this list. It is the form
 * the status-shaped Settings tab replaces, and the copy goes with it.)
 */
export const DEFAULT_COUNTRIES = [
  { code: 'IN', label: 'India (+91)' },
  { code: 'US', label: 'United States (+1)' },
  { code: 'GB', label: 'United Kingdom (+44)' },
  { code: 'AE', label: 'United Arab Emirates (+971)' },
  { code: 'SG', label: 'Singapore (+65)' },
  { code: 'AU', label: 'Australia (+61)' },
] as const;

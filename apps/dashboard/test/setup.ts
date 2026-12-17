// jsdom does not implement these, and Clerk's and Next's client code touch
// them on mount. Stubbed rather than mocked away, so a component that starts
// depending on real behaviour fails loudly instead of silently.
if (!globalThis.matchMedia) {
  globalThis.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
    onchange: null,
  })) as unknown as typeof globalThis.matchMedia;
}

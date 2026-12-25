// Testing Library gives up on findBy*/waitFor after 1 second. A busy CI runner
// can need longer, and one failed test holds up a Google Play release. Waits
// return as soon as they succeed, so passing tests are not slower.
// Only the jsdom (screen) tests need it.
if (typeof document !== "undefined") {
  const { configure } = await import("@testing-library/react");
  configure({ asyncUtilTimeout: 5_000 });
}

export {};

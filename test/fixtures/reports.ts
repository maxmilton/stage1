import { type Mock, onTestFinished, spyOn } from "bun:test";

/** Keep the spy through the microtasks queued by a synchronous test. */
export const captureReports = (): Mock<typeof reportError> => {
  const spy = spyOn(globalThis, "reportError").mockImplementation(() => {});
  onTestFinished(() => {
    spy.mockRestore();
  });
  return spy;
};

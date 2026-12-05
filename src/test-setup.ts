import '@testing-library/jest-dom';
import { vi } from 'vitest';

// @testing-library/react 14 and @testing-library/dom 9 only recognise Jest's
// fake timers: they look for a global `jest` and call
// `jest.advanceTimersByTime()` to fire the setTimeout(0) they wait on (RTL's
// asyncWrapper, DTL's waitFor). Under Vitest's fake timers that timeout would
// never fire, so any user-event call hangs. Expose the one method they use.
// With real timers nothing changes: their check also needs `setTimeout.clock`,
// which only fake timers install.
(globalThis as unknown as { jest: { advanceTimersByTime: (ms: number) => void } }).jest = {
  advanceTimersByTime: (ms: number) => {
    vi.advanceTimersByTime(ms);
  },
};

// A fixed, non-UTC zone for every test: date-times arrive as UTC instants and
// are shown in the browser's zone, so a run in UTC would hide a missing
// conversion. Node re-reads TZ when it is assigned.
process.env.TZ = 'America/Los_Angeles';

import "@testing-library/jest-dom/vitest";

import { cleanup, configure } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";

/**
 * `findBy…` and `waitFor` give up after 3 seconds, not Testing Library's 1.
 * The first render in a file can take over a second when the machine is
 * busy, for example with the functions tests running alongside, and those
 * timeouts were noise, not failures.
 */
configure({ asyncUtilTimeout: 3000 });

/**
 * Deterministic browser stand-ins. jsdom implements neither media queries nor
 * the layout APIs the React Aria overlays and the message scroller read, and a
 * missing one throws rather than degrading, so every test file gets them.
 */
beforeEach(() => {
  setViewportWidth(PHONE_WIDTH);
  // A matchMedia that answers honestly for the two forms the app uses, so a
  // test can choose a viewport width instead of every test rendering desktop.
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: (query: string) => {
      const min = /min-width:\s*(\d+)px/.exec(query);
      const max = /max-width:\s*(\d+)px/.exec(query);
      const width = window.innerWidth;
      const matches = min
        ? width >= Number(min[1])
        : max
          ? width <= Number(max[1])
          : false;

      return {
        matches,
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      };
    },
  });

  if (!window.ResizeObserver) {
    window.ResizeObserver = class {
      observe() {}
      disconnect() {}
      unobserve() {}
    } as unknown as typeof ResizeObserver;
  }

  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = () => {};
  }

  // BoardUI's toast runs its countdown bar as a Web Animation; jsdom has none.
  if (!Element.prototype.animate) {
    Element.prototype.animate = inertAnimation;
  }

  if (!Element.prototype.hasPointerCapture) {
    Element.prototype.hasPointerCapture = () => false;
    Element.prototype.setPointerCapture = () => {};
    Element.prototype.releasePointerCapture = () => {};
  }
});

function inertAnimation(): Animation {
  return {
    cancel() {},
    pause() {},
    play() {},
    finish() {},
  } as unknown as Animation;
}

export const PHONE_WIDTH = 393;
export const DESKTOP_WIDTH = 1280;

export function setViewportWidth(width: number): void {
  Object.defineProperty(window, "innerWidth", {
    writable: true,
    configurable: true,
    value: width,
  });
}

afterEach(() => {
  cleanup();
  setViewportWidth(PHONE_WIDTH);
  vi.useRealTimers();
});

/**
 * jsdom implements no layout, so `window.scrollTo` logs "Not implemented" on
 * every route change once `AppShell` started resetting scroll. The behaviour it
 * stands for is real and belongs in the app; the console noise does not belong
 * in the suite.
 */
window.scrollTo = () => {};

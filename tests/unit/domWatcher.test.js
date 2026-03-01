/**
 * domWatcher.test.js
 *
 * Tests for src/content-src/domWatcher.js.
 *
 * MutationObserver fires as a microtask in jsdom. We use:
 *   - `await Promise.resolve()` to flush the MutationObserver microtask queue
 *   - `vi.useFakeTimers()` to control the 300 ms debounce without waiting
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { startWatcher, stopWatcher } from "../../src/content-src/domWatcher.js";

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = "";
});

afterEach(() => {
  stopWatcher();
  vi.useRealTimers();
  document.body.innerHTML = "";
});

// ── Helper ────────────────────────────────────────────────────────────────────

/**
 * Appends an element, flushes the MO microtask, then advances fake timers
 * past the 300 ms debounce window.
 */
async function addElementAndFlush(el) {
  document.body.appendChild(el);
  // Flush the MutationObserver microtask
  await Promise.resolve();
  // Advance fake timers past the debounce delay
  vi.advanceTimersByTime(300);
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe("startWatcher / stopWatcher", () => {
  it("calls onNewFields when a new <input> is appended", async () => {
    const cb = vi.fn();
    startWatcher(cb);
    await addElementAndFlush(document.createElement("input"));
    expect(cb).toHaveBeenCalledOnce();
  });

  it("calls onNewFields when a new <select> is appended", async () => {
    const cb = vi.fn();
    startWatcher(cb);
    await addElementAndFlush(document.createElement("select"));
    expect(cb).toHaveBeenCalledOnce();
  });

  it("calls onNewFields when a new <textarea> is appended", async () => {
    const cb = vi.fn();
    startWatcher(cb);
    await addElementAndFlush(document.createElement("textarea"));
    expect(cb).toHaveBeenCalledOnce();
  });

  it("does NOT call onNewFields when only a <div> is appended", async () => {
    const cb = vi.fn();
    startWatcher(cb);
    await addElementAndFlush(document.createElement("div"));
    expect(cb).not.toHaveBeenCalled();
  });

  it("does NOT call onNewFields when an element is REMOVED", async () => {
    const cb = vi.fn();
    const input = document.createElement("input");
    document.body.appendChild(input);

    startWatcher(cb);

    // Remove the input — should not trigger the callback
    document.body.removeChild(input);
    await Promise.resolve();
    vi.advanceTimersByTime(300);

    expect(cb).not.toHaveBeenCalled();
  });

  it("debounces rapid DOM mutations into a single callback call", async () => {
    const cb = vi.fn();
    startWatcher(cb);

    // Add three inputs in quick succession (before debounce fires)
    document.body.appendChild(document.createElement("input"));
    document.body.appendChild(document.createElement("input"));
    document.body.appendChild(document.createElement("input"));

    await Promise.resolve();
    // Only advance past debounce once — all mutations should be batched
    vi.advanceTimersByTime(300);

    expect(cb).toHaveBeenCalledOnce();
  });

  it("detects inputs nested inside an appended container", async () => {
    const cb = vi.fn();
    startWatcher(cb);

    const div = document.createElement("div");
    const input = document.createElement("input");
    div.appendChild(input);

    await addElementAndFlush(div);
    expect(cb).toHaveBeenCalledOnce();
    // The callback should receive the nested input
    const receivedFields = cb.mock.calls[0][0];
    expect(receivedFields).toContain(input);
  });

  it("stopWatcher prevents further callbacks", async () => {
    const cb = vi.fn();
    startWatcher(cb);
    stopWatcher();

    await addElementAndFlush(document.createElement("input"));
    expect(cb).not.toHaveBeenCalled();
  });

  it("calling startWatcher twice replaces the previous observer", async () => {
    const cb1 = vi.fn();
    const cb2 = vi.fn();

    startWatcher(cb1);
    startWatcher(cb2); // replaces cb1's observer

    await addElementAndFlush(document.createElement("input"));

    expect(cb2).toHaveBeenCalledOnce();
    expect(cb1).not.toHaveBeenCalled();
  });

  it("does not fire before the 300 ms debounce window closes", async () => {
    const cb = vi.fn();
    startWatcher(cb);

    document.body.appendChild(document.createElement("input"));
    await Promise.resolve();

    // Advance only 299 ms — debounce should not have fired yet
    vi.advanceTimersByTime(299);
    expect(cb).not.toHaveBeenCalled();

    // Now the remaining 1 ms crosses the threshold
    vi.advanceTimersByTime(1);
    expect(cb).toHaveBeenCalledOnce();
  });
});

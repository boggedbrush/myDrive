import { Ref, RefCallback } from "react";

/** Combines several refs (object or callback) into one callback ref. */
export const mergeRefs =
  <T>(...refs: (Ref<T> | undefined | null)[]): RefCallback<T> =>
  (value) => {
    refs.forEach((ref) => {
      if (typeof ref === "function") ref(value);
      else if (ref) (ref as { current: T | null }).current = value;
    });
  };

let idCounter = 0;
/** Non-hook id for portal elements created outside render. */
export const nextId = (prefix = "ui") => `${prefix}-${++idCounter}`;

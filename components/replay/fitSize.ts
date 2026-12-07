/**
 * Which type size a line of the Replay gets for how long it is: every word
 * shows (no ellipsis anywhere in the story, Grant 2026-12-07: "Words need to
 * show"), and a long name steps down a size instead of running into the
 * picture under it. A character of a language written without spaces is
 * about two letters wide, so it counts twice.
 */
export function widthUnits(text: string): number {
  let n = 0;
  for (const ch of text) n += /[⺀-鿿가-힯豈-﫿＀-￯]/.test(ch) ? 2 : 1;
  return n;
}

/** 0 for the full size, 1 past `medium` units, 2 past `small`. */
export function sizeStep(text: string, medium: number, small: number): 0 | 1 | 2 {
  const n = widthUnits(text);
  return n > small ? 2 : n > medium ? 1 : 0;
}

export type KeyboardRimeState = {
  preedit: string;
  preeditCursor: number;
  candidates: Rime.Candidate[];
  highlightedIdx: number;
  pageNo: number;
  rimePageSize: number;
  ascii: boolean;
  currentSchemaId: string | null;
};

export const EMPTY_KEYBOARD_RIME_STATE: KeyboardRimeState = {
  preedit: "",
  preeditCursor: 0,
  candidates: [],
  highlightedIdx: 0,
  pageNo: 0,
  rimePageSize: 5,
  ascii: false,
  currentSchemaId: null,
};

// Rime counts UTF-8 bytes; setMarkedText and JS string slices use UTF-16.
export function rimeMarkedTextLocation(preedit: string, byteOffset?: number | null) {
  if (byteOffset == null) return preedit.length;
  let location = 0;
  while (location < preedit.length && byteOffset > 0) {
    const point = preedit.codePointAt(location)!;
    const bytes = point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4;
    if (byteOffset < bytes) break;
    byteOffset -= bytes;
    location += point < 0x10000 ? 1 : 2;
  }
  return location;
}

export function displayedPreeditCursor(preedit: string, cursor: number) {
  const tipStart = preedit.indexOf("〔");
  if (tipStart > 0 && preedit.indexOf("〕", tipStart + 1) > tipStart) {
    return Math.min(cursor, tipStart);
  }
  return cursor;
}

export function withT9VisualDelimiters(
  text: string,
  cursor: number,
  positions: number[],
) {
  if (!text || positions.length === 0) return { text, cursor };
  let inserted = 0;
  const sorted = [...new Set(positions)]
    .filter((position) => position > 0)
    .sort((a, b) => a - b);
  for (const position of sorted) {
    const index = Math.min(text.length, position + inserted);
    if (text[index - 1] === "'" || text[index] === "'") continue;
    text = `${text.slice(0, index)}'${text.slice(index)}`;
    if (index <= cursor) cursor += 1;
    inserted += 1;
  }
  return { text, cursor };
}

export class RimeViewStateController {
  private state: KeyboardRimeState;
  private listeners = new Set<(state: KeyboardRimeState) => void>();

  constructor(initialState: KeyboardRimeState = EMPTY_KEYBOARD_RIME_STATE) {
    this.state = initialState;
  }

  getSnapshot() {
    return this.state;
  }

  publish(state: KeyboardRimeState, notifyListeners = true) {
    if (this.state === state) return;
    this.state = state;
    if (!notifyListeners) return;
    for (const listener of this.listeners) listener(state);
  }

  subscribe(listener: (state: KeyboardRimeState) => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  dispose() {
    this.listeners.clear();
  }
}

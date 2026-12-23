export type StackListener = () => void;

export interface DialogStackEntry {
  id: symbol;
  depth: number;
  seq: number;
}

// React runs child effects before parent effects, so registering on effect order
// alone puts a parent above a child when both commit in the same pass.
// Nesting depth guarantees a nested dialog always outranks its enclosing dialog;
// registration sequence breaks ties between sibling dialogs at the same depth.
export function createDialogStack() {
  const entries: DialogStackEntry[] = [];
  const listeners = new Set<StackListener>();
  let nextSeq = 0;

  const notify = () => {
    for (const listener of listeners) listener();
  };

  const push = (id: symbol, depth: number) => {
    const existing = entries.find((entry) => entry.id === id);
    if (!existing) {
      entries.push({ id, depth, seq: ++nextSeq });
      notify();
    } else if (existing.depth !== depth) {
      existing.depth = depth;
      notify();
    }
  };

  const pop = (id: symbol) => {
    const idx = entries.findIndex((entry) => entry.id === id);
    if (idx !== -1) {
      entries.splice(idx, 1);
      notify();
    }
  };

  const subscribe = (listener: StackListener) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  const getTopId = (): symbol | undefined => {
    let top: DialogStackEntry | undefined;
    for (const entry of entries) {
      if (!top || entry.depth > top.depth || (entry.depth === top.depth && entry.seq > top.seq)) {
        top = entry;
      }
    }
    return top?.id;
  };

  return { push, pop, subscribe, getTopId };
}

export const appDialogStack = createDialogStack();

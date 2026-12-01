import * as Y from 'yjs';

export const YJS_LOCAL_ORIGIN = 'local-editor';
export const YJS_REMOTE_ORIGIN = 'remote-realtime';
export const YJS_DB_ORIGIN = 'db-sync';

/**
 * Encode a Uint8Array to base64 safely in both browser and Node environments.
 */
export function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

/**
 * Decode a base64 string to Uint8Array safely in both browser and Node environments.
 */
export function base64ToUint8(base64: string): Uint8Array {
  if (!base64) return new Uint8Array(0);
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Create a Y.Doc for a note.
 * If `yjsStateBase64` is provided, decodes and applies it.
 * Otherwise seeds title and content deterministically using a fixed seed clientID (1)
 * so multiple collaborators opening an un-seeded shared note converge without duplicating text.
 */
export function createCollaborativeYDoc(
  title: string,
  content: string,
  yjsStateBase64?: string | null
): Y.Doc {
  const doc = new Y.Doc();

  if (yjsStateBase64 && yjsStateBase64.trim().length > 0) {
    try {
      const stateBytes = base64ToUint8(yjsStateBase64);
      if (stateBytes.byteLength > 0) {
        Y.applyUpdate(doc, stateBytes, YJS_DB_ORIGIN);
        return doc;
      }
    } catch (err) {
      console.warn('[collaborativeNoteYjs] Failed to decode stored yjs_state, falling back to text seed:', err);
    }
  }

  const seedDoc = new Y.Doc();
  seedDoc.clientID = 1;
  if (title) {
    seedDoc.getText('title').insert(0, title);
  }
  if (content) {
    seedDoc.getText('content').insert(0, content);
  }
  const seedUpdate = Y.encodeStateAsUpdate(seedDoc);
  seedDoc.destroy();

  Y.applyUpdate(doc, seedUpdate, YJS_DB_ORIGIN);
  return doc;
}

/**
 * Apply a minimal common-prefix / common-suffix text diff to a Y.Text field.
 * Preserves concurrent edits from other peers in different parts of the document.
 */
export function applyMinimalTextDiff(
  doc: Y.Doc,
  yText: Y.Text,
  nextValue: string,
  origin: unknown = YJS_LOCAL_ORIGIN
): boolean {
  const prevValue = yText.toString();
  if (prevValue === nextValue) return false;

  const prevLen = prevValue.length;
  const nextLen = nextValue.length;

  let prefixLen = 0;
  const minLen = Math.min(prevLen, nextLen);
  while (prefixLen < minLen && prevValue.charCodeAt(prefixLen) === nextValue.charCodeAt(prefixLen)) {
    prefixLen++;
  }

  let suffixLen = 0;
  while (
    suffixLen < minLen - prefixLen &&
    prevValue.charCodeAt(prevLen - 1 - suffixLen) === nextValue.charCodeAt(nextLen - 1 - suffixLen)
  ) {
    suffixLen++;
  }

  const deleteLen = prevLen - prefixLen - suffixLen;
  const insertText = nextValue.slice(prefixLen, nextLen - suffixLen);

  doc.transact(() => {
    if (deleteLen > 0) {
      yText.delete(prefixLen, deleteLen);
    }
    if (insertText.length > 0) {
      yText.insert(prefixLen, insertText);
    }
  }, origin);

  return true;
}

export function encodeYDocState(doc: Y.Doc): string {
  return uint8ToBase64(Y.encodeStateAsUpdate(doc));
}

export function encodeYDocStateVector(doc: Y.Doc): string {
  return uint8ToBase64(Y.encodeStateVector(doc));
}

export function encodeYDocDiff(doc: Y.Doc, remoteStateVectorBase64: string): string {
  const remoteSv = base64ToUint8(remoteStateVectorBase64);
  const diff = Y.encodeStateAsUpdate(doc, remoteSv);
  return uint8ToBase64(diff);
}

export function applyRemoteYDocUpdate(
  doc: Y.Doc,
  updateBase64: string,
  origin: unknown = YJS_REMOTE_ORIGIN
): void {
  const bytes = base64ToUint8(updateBase64);
  if (bytes.byteLength === 0) return;
  Y.applyUpdate(doc, bytes, origin);
}

export function readYDocFields(doc: Y.Doc): { title: string; content: string } {
  return {
    title: doc.getText('title').toString(),
    content: doc.getText('content').toString(),
  };
}

export interface RelativeSelection {
  start: Y.RelativePosition | null;
  end: Y.RelativePosition | null;
}

export function captureRelativeSelection(
  yText: Y.Text,
  selectionStart: number | null,
  selectionEnd: number | null
): RelativeSelection {
  if (selectionStart === null || selectionEnd === null) {
    return { start: null, end: null };
  }
  const len = yText.length;
  const clampedStart = Math.max(0, Math.min(selectionStart, len));
  const clampedEnd = Math.max(clampedStart, Math.min(selectionEnd, len));
  return {
    start: Y.createRelativePositionFromTypeIndex(yText, clampedStart),
    end: Y.createRelativePositionFromTypeIndex(yText, clampedEnd),
  };
}

export function restoreRelativeSelection(
  doc: Y.Doc,
  selection: RelativeSelection
): { start: number; end: number } | null {
  if (!selection.start || !selection.end) return null;
  const absStart = Y.createAbsolutePositionFromRelativePosition(selection.start, doc);
  const absEnd = Y.createAbsolutePositionFromRelativePosition(selection.end, doc);
  if (!absStart || !absEnd) return null;
  return {
    start: absStart.index,
    end: Math.max(absStart.index, absEnd.index),
  };
}

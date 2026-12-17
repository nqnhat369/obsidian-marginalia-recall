import { requestUrl } from "obsidian";
import { buildAnkiCard, buildAnkiTags, computeAnkiSyncTag, type AnkiCardPayloadInput } from "./core";

interface AnkiConnectResponse<T> {
  result: T;
  error: string | null;
}

const DEFAULT_ANKI_TIMEOUT_MS = 12000;

async function invokeAnki<T>(
  url: string,
  action: string,
  params: Record<string, unknown> = {},
  timeoutMs = DEFAULT_ANKI_TIMEOUT_MS
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error("AnkiConnect request timed out")), timeoutMs);
  });

  try {
    const res = await Promise.race([
      requestUrl({
        url,
        method: "POST",
        contentType: "application/json",
        body: JSON.stringify({ action, version: 6, params })
      }),
      timeoutPromise
    ]);

    const data = res.json as AnkiConnectResponse<T>;
    if (data.error) throw new Error(data.error);
    return data.result;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function pingAnkiConnect(url: string): Promise<number> {
  return invokeAnki<number>(url, "version");
}

export async function ensureDeck(
  url: string,
  deckName: string,
  ensuredDecks: Set<string> = new Set()
): Promise<void> {
  if (ensuredDecks.has(deckName)) return;
  await invokeAnki(url, "createDeck", { deck: deckName });
  ensuredDecks.add(deckName);
}

export async function syncCardToAnki(
  url: string,
  input: AnkiCardPayloadInput,
  ensuredDecks: Set<string> = new Set()
): Promise<{ ankiId: number; created: boolean }> {
  const card = buildAnkiCard(input);
  await ensureDeck(url, card.deckName, ensuredDecks);

  const fields: Record<string, string> = {
    [input.frontField]: card.frontHtml,
    [input.backField]: card.backHtml
  };
  const tags = buildAnkiTags(input.notePath, input.block);
  const syncTag = computeAnkiSyncTag(input.notePath, input.block);

  const updateExistingNote = async (noteId: number, cards?: number[]) => {
    await invokeAnki(url, "updateNoteFields", {
      note: { id: noteId, fields }
    });
    if (cards && cards.length > 0) {
      await invokeAnki(url, "changeDeck", {
        cards,
        deck: card.deckName
      });
    }
    try {
      await invokeAnki(url, "addTags", {
        notes: [noteId],
        tags: tags.join(" ")
      });
    } catch {
      // Best-effort tag sync; field and deck updates already succeeded
    }
  };

  if (card.ankiId) {
    const info = await invokeAnki<Array<{ noteId?: number; cards?: number[] }>>(url, "notesInfo", {
      notes: [card.ankiId]
    });
    if (info?.[0]?.noteId) {
      await updateExistingNote(card.ankiId, info[0].cards);
      return { ankiId: card.ankiId, created: false };
    }
  }

  // Idempotency guard: avoid creating a duplicate card if a previous sync timed out before writing %%anki:<id>%%
  try {
    const existingIds = await invokeAnki<number[]>(url, "findNotes", {
      query: `tag:${syncTag}`
    });
    if (existingIds.length === 1) {
      const info = await invokeAnki<Array<{ noteId?: number; cards?: number[] }>>(url, "notesInfo", {
        notes: [existingIds[0]]
      });
      await updateExistingNote(existingIds[0], info?.[0]?.cards);
      return { ankiId: existingIds[0], created: false };
    }
  } catch {
    // Fall back to addNote if findNotes query fails on a custom AnkiConnect build
  }

  const newId = await invokeAnki<number>(url, "addNote", {
    note: {
      deckName: card.deckName,
      modelName: card.modelName,
      fields,
      options: { allowDuplicate: true },
      tags
    }
  });

  return { ankiId: newId, created: true };
}

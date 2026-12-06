import { requestUrl } from "obsidian";
import { buildAnkiCard, type AnkiCardPayloadInput } from "./core";

interface AnkiConnectResponse<T> {
  result: T;
  error: string | null;
}

const DEFAULT_ANKI_TIMEOUT_MS = 5000;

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

  if (card.ankiId) {
    const info = await invokeAnki<Array<{ noteId?: number }>>(url, "notesInfo", {
      notes: [card.ankiId]
    });
    if (info?.[0]?.noteId) {
      await invokeAnki(url, "updateNoteFields", {
        note: { id: card.ankiId, fields }
      });
      return { ankiId: card.ankiId, created: false };
    }
  }

  const newId = await invokeAnki<number>(url, "addNote", {
    note: {
      deckName: card.deckName,
      modelName: card.modelName,
      fields,
      options: { allowDuplicate: true },
      tags: ["obsidian", "marginalia-recall"]
    }
  });

  return { ankiId: newId, created: true };
}

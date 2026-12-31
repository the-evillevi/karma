import { createRxDatabase, RxError } from "rxdb";
import type { RxCollection, RxJsonSchema, RxStorage } from "rxdb";
import type { CommandBatch } from "../domain/journal.ts";
import type { JournalStorage } from "./pos-store.ts";

export type RxdbJournalStorage = JournalStorage & { close(): Promise<void> };

type BatchDocument = {
  commandId: string;
  seq: number;
  at: string;
  batch: CommandBatch;
};

const queues = new Map<string, Promise<void>>();

async function exclusive<T>(name: string, task: () => Promise<T>): Promise<T> {
  if (typeof navigator !== "undefined" && navigator.locks) {
    return await navigator.locks.request(`karma-journal:${name}`, task);
  }
  const result = (queues.get(name) ?? Promise.resolve()).then(task);
  const settled = result.then(
    () => {},
    () => {},
  );
  queues.set(name, settled);
  void settled.then(() => {
    if (queues.get(name) === settled) queues.delete(name);
  });
  return result;
}

const sendingHere = new Set<string>();

async function inTurn(name: string, task: () => Promise<void>): Promise<void> {
  if (typeof navigator !== "undefined" && navigator.locks) {
    await navigator.locks.request(
      `karma-backup:${name}`,
      { ifAvailable: true },
      async (lock) => {
        if (lock) await task();
      },
    );
    return;
  }
  if (sendingHere.has(name)) return;
  sendingHere.add(name);
  try {
    await task();
  } finally {
    sendingHere.delete(name);
  }
}

async function insertOnce(insert: () => Promise<unknown>): Promise<void> {
  try {
    await insert();
  } catch (error) {
    if (!(error instanceof RxError && error.code === "CONFLICT")) throw error;
  }
}

type AcknowledgementDocument = { commandId: string };

const acknowledgementsSchema: RxJsonSchema<AcknowledgementDocument> = {
  version: 0,
  primaryKey: "commandId",
  type: "object",
  properties: { commandId: { type: "string", maxLength: 100 } },
  required: ["commandId"],
};

export const batchesSchema: RxJsonSchema<BatchDocument> = {
  version: 0,
  primaryKey: "commandId",
  type: "object",
  properties: {
    commandId: { type: "string", maxLength: 100 },
    seq: {
      type: "integer",
      minimum: 0,
      maximum: Number.MAX_SAFE_INTEGER,
      multipleOf: 1,
    },
    at: { type: "string" },
    batch: { type: "object", additionalProperties: true },
  },
  required: ["commandId", "seq", "at", "batch"],
  indexes: ["seq"],
};

export async function createRxdbStorage(options: {
  name: string;
  storage: RxStorage<unknown, unknown>;
  ignoreDuplicate?: boolean;
}): Promise<RxdbJournalStorage> {
  const database = await createRxDatabase<
    {
      command_batches: RxCollection<BatchDocument>;
      acknowledgements: RxCollection<AcknowledgementDocument>;
    },
    unknown,
    unknown
  >({ ...options, multiInstance: true });
  try {
    await database.addCollections({
      command_batches: { schema: batchesSchema },
      acknowledgements: { schema: acknowledgementsSchema },
    });
  } catch (error) {
    await database.close();
    throw error;
  }
  const collection = database.command_batches;
  const { acknowledgements } = database;
  const stored = collection.storageInstance;
  const everyBatchInOrder = collection
    .find({ selector: {}, sort: [{ seq: "asc" }] })
    .getPreparedQuery();
  const everyBatch = collection.count().getPreparedQuery();
  const countStored = async () => (await stored.count(everyBatch)).count;
  return {
    acknowledge: (commandId) =>
      insertOnce(() => acknowledgements.insert({ commandId })),
    acknowledgedAmong: async (commandIds) => {
      const found = await acknowledgements.storageInstance.findDocumentsById(
        [...commandIds],
        false,
      );
      return found.map(({ commandId }) => commandId);
    },
    sendInTurn: (task) => inTurn(options.name, task),
    storeReceived: async () => {
      throw new Error("not implemented");
    },
    receiptsAfter: async () => [],
    lastReceived: async () => 0,
    subscribeToReceived: () => () => {},
    exclusive: (task) => exclusive(options.name, task),
    load: async () => {
      const { documents } = await stored.query(everyBatchInOrder);
      return documents.map((document) => structuredClone(document.batch));
    },
    count: countStored,
    append: async (batch) => {
      const snapshot = structuredClone(batch);
      if (await collection.findOne(snapshot.commandId).exec()) return;
      const seq = await countStored();
      await insertOnce(() =>
        collection.insert({
          commandId: snapshot.commandId,
          seq,
          at: snapshot.at,
          batch: snapshot,
        }),
      );
    },
    subscribe: (listener) => {
      const subscription = collection.$.subscribe((event) => {
        if (event.operation === "INSERT")
          listener(
            structuredClone(event.documentData.batch),
            event.documentData.seq,
          );
      });
      return () => subscription.unsubscribe();
    },
    close: async () => {
      await database.close();
    },
  };
}

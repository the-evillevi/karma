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
    { command_batches: RxCollection<BatchDocument> },
    unknown,
    unknown
  >({ ...options, multiInstance: true });
  try {
    await database.addCollections({
      command_batches: { schema: batchesSchema },
    });
  } catch (error) {
    await database.close();
    throw error;
  }
  const collection = database.command_batches;
  const stored = collection.storageInstance;
  const everyBatchInOrder = collection
    .find({ selector: {}, sort: [{ seq: "asc" }] })
    .getPreparedQuery();
  const everyBatch = collection.count().getPreparedQuery();
  const countStored = async () => (await stored.count(everyBatch)).count;
  return {
    acknowledge: async () => {
      throw new Error("not implemented");
    },
    acknowledgedAmong: async () => {
      throw new Error("not implemented");
    },
    sendInTurn: async () => {
      throw new Error("not implemented");
    },
    exclusive: (task) => exclusive(options.name, task),
    load: async () => {
      const { documents } = await stored.query(everyBatchInOrder);
      return documents.map((document) => structuredClone(document.batch));
    },
    count: countStored,
    append: async (batch) => {
      const snapshot = structuredClone(batch);
      if (await collection.findOne(snapshot.commandId).exec()) return;
      try {
        await collection.insert({
          commandId: snapshot.commandId,
          seq: await countStored(),
          at: snapshot.at,
          batch: snapshot,
        });
      } catch (error) {
        if (!(error instanceof RxError && error.code === "CONFLICT"))
          throw error;
      }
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

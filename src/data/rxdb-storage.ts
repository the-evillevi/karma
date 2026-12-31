import { createRxDatabase, RxError } from "rxdb";
import type { RxCollection, RxJsonSchema, RxStorage } from "rxdb";
import type { CommandBatch } from "../domain/journal.ts";
import { receiptsOf } from "./pos-store.ts";
import type { JournalStorage, Receipt } from "./pos-store.ts";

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

const ALREADY_STORED = 409;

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

type ReceivedDocument = Omit<Receipt, "batch"> & {
  place: string;
  batch?: CommandBatch;
};

const PLACE_LENGTH = String(Number.MAX_SAFE_INTEGER).length;

function placeOf(serverSeq: number): string {
  return String(serverSeq).padStart(PLACE_LENGTH, "0");
}

const receivedSchema: RxJsonSchema<ReceivedDocument> = {
  version: 0,
  primaryKey: "place",
  type: "object",
  properties: {
    place: { type: "string", maxLength: PLACE_LENGTH },
    serverSeq: { type: "integer" },
    commandId: { type: "string" },
    batch: { type: "object", additionalProperties: true },
  },
  required: ["place", "serverSeq", "commandId"],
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
      received_batches: RxCollection<ReceivedDocument>;
    },
    unknown,
    unknown
  >({ ...options, multiInstance: true });
  try {
    await database.addCollections({
      command_batches: { schema: batchesSchema },
      acknowledgements: { schema: acknowledgementsSchema },
      received_batches: { schema: receivedSchema },
    });
  } catch (error) {
    await database.close();
    throw error;
  }
  const collection = database.command_batches;
  const { acknowledgements, received_batches: receivedBatches } = database;
  const lastReceipt = receivedBatches
    .find({ selector: {}, sort: [{ place: "desc" }], limit: 1 })
    .getPreparedQuery();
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
    storeReceived: async (received) => {
      const own = await stored.findDocumentsById(
        received.map(({ batch }) => batch.commandId),
        false,
      );
      const ownIds = new Set(own.map(({ commandId }) => commandId));
      const { error } = await receivedBatches.bulkInsert(
        receiptsOf(received, ownIds).map(({ batch, ...receipt }) => ({
          ...receipt,
          place: placeOf(receipt.serverSeq),
          ...(batch ? { batch: structuredClone(batch) } : {}),
        })),
      );
      const failed = error.find(({ status }) => status !== ALREADY_STORED);
      if (failed) throw new Error(`Could not store ${failed.documentId}`);
    },
    receiptsAfter: async (serverSeq) => {
      const { documents } = await receivedBatches.storageInstance.query(
        receivedBatches
          .find({
            selector: { place: { $gt: placeOf(serverSeq) } },
            sort: [{ place: "asc" }],
          })
          .getPreparedQuery(),
      );
      return documents.map((document) => ({
        serverSeq: document.serverSeq,
        commandId: document.commandId,
        batch: structuredClone(document.batch ?? null),
      }));
    },
    lastReceived: async () => {
      const { documents } =
        await receivedBatches.storageInstance.query(lastReceipt);
      return documents.at(0)?.serverSeq ?? 0;
    },
    subscribeToReceived: (listener) => {
      const subscription = receivedBatches.eventBulks$.subscribe(() =>
        listener(),
      );
      return () => subscription.unsubscribe();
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

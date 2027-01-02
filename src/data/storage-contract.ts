import { describe, expect, it, vi } from "vitest";
import { saveOrder } from "../domain/commands.ts";
import { applyBatch, emptyState, replay } from "../domain/journal.ts";
import type { CommandBatch } from "../domain/journal.ts";
import {
  createModifierGroup,
  menuFor,
  setProductGroups,
} from "../domain/menu.ts";
import {
  admin,
  americano,
  brownie,
  catalog,
  linesOf,
  luis,
  mesa,
  meta,
  mostrador,
  sofi,
  withoutGroup,
} from "../domain/testing.ts";
import type { JournalStorage } from "./pos-store.ts";

export type StorageUnderTest = {
  storage: JournalStorage;
  reopen: () => Promise<JournalStorage>;
  secondTab: () => Promise<JournalStorage>;
  cleanup: () => Promise<void>;
};

function batchOf(commandId: string, time: string): CommandBatch {
  return saveOrder(emptyState(), meta(commandId, luis, time), {
    orderId: `order-${commandId}`,
    header: mesa(3),
    lines: linesOf([americano, 2], [brownie]),
  });
}

async function eventually(check: () => void): Promise<void> {
  await vi.waitFor(check, { timeout: 2000, interval: 10 });
}

export function describeJournalStorage(
  name: string,
  make: () => Promise<StorageUnderTest>,
): void {
  describe(`JournalStorage contract: ${name}`, () => {
    it("runs exclusive tasks one at a time across connections", async () => {
      const subject = await make();
      const other = await subject.secondTab();
      const events: string[] = [];
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const first = subject.storage
        .exclusive(async () => {
          events.push("first-start");
          await gate;
          events.push("first-end");
          throw new Error("first failed");
        })
        .catch((error: unknown) =>
          error instanceof Error ? error.message : "unexpected",
        );
      const second = other.exclusive(async () => {
        events.push("second");
        return 2;
      });
      const third = subject.storage.exclusive(async () => {
        events.push("third");
        return 3;
      });
      await vi.waitFor(() => expect(events).toEqual(["first-start"]));
      release();
      expect(await first).toBe("first failed");
      expect(await second).toBe(2);
      expect(await third).toBe(3);
      expect(events).toEqual(["first-start", "first-end", "second", "third"]);
      await subject.cleanup();
    });

    it("starts empty", async () => {
      const subject = await make();
      expect(await subject.storage.load()).toEqual([]);
      await subject.cleanup();
    });

    it("returns batches exactly as stored, oldest first", async () => {
      const subject = await make();
      const batches = [
        batchOf("op-c", "10:30"),
        batchOf("op-a", "10:05"),
        batchOf("op-b", "10:10"),
      ];
      for (const batch of batches) await subject.storage.append(batch);
      const loaded = await subject.storage.load();
      expect(loaded).toEqual(batches);
      expect(loaded[0]).not.toBe(batches[0]);
      await subject.cleanup();
    });

    it("keeps a group created in the app and its assignment after the app is reopened", async () => {
      const subject = await make();
      const menuBeforeSabor = withoutGroup(catalog, "sabor");
      const created = createModifierGroup(
        emptyState(),
        meta("crear-sabor", admin),
        {
          groupId: "sabor-de-carlos",
          name: "Sabor",
          min: 1,
          max: 1,
          options: [
            {
              optionId: "fresa",
              name: "Mermelada de fresa",
              priceDeltaCents: 0,
            },
            {
              optionId: "zarzamora",
              name: "Mermelada de zarzamora c/ queso",
              priceDeltaCents: 0,
            },
          ],
        },
        menuBeforeSabor,
      );
      const assigned = setProductGroups(
        applyBatch(emptyState(), created),
        meta("asignar-sabor", admin, "10:01"),
        {
          productId: "52000822188",
          groupIds: ["sabor-de-carlos", "fruta-acompanamiento"],
        },
        menuBeforeSabor,
      );
      await subject.storage.append(created);
      await subject.storage.append(assigned);
      const reopened = await subject.reopen();
      const loaded = await reopened.load();
      expect(loaded).toEqual([created, assigned]);
      expect(menuFor(catalog, replay(loaded).menu)).toEqual(
        menuFor(catalog, replay([created, assigned]).menu),
      );
      await subject.cleanup();
    });

    it("keeps the batches after the app is reopened", async () => {
      const subject = await make();
      const batch = batchOf("op-1", "10:05");
      await subject.storage.append(batch);
      const reopened = await subject.reopen();
      expect(await reopened.load()).toEqual([batch]);
      await subject.cleanup();
    });

    it("stores a retried command once", async () => {
      const subject = await make();
      const batch = batchOf("op-1", "10:05");
      await subject.storage.append(batch);
      await subject.storage.append(batch);
      await subject.storage.append(structuredClone(batch));
      expect(await subject.storage.load()).toEqual([batch]);
      await subject.cleanup();
    });

    it("counts each stored batch once, including those of another tab", async () => {
      const subject = await make();
      expect(await subject.storage.count()).toBe(0);
      await subject.storage.append(batchOf("op-1", "10:05"));
      await subject.storage.append(batchOf("op-1", "10:05"));
      const other = await subject.secondTab();
      await other.append(batchOf("op-2", "10:06"));
      await eventually(async () =>
        expect(await subject.storage.count()).toBe(2),
      );
      await subject.cleanup();
    });

    it("does not let callers change what is stored", async () => {
      const subject = await make();
      const batch = saveOrder(emptyState(), meta("op-1", sofi), {
        orderId: "o-1",
        header: mostrador,
        lines: linesOf([americano]),
      });
      const original = structuredClone(batch);
      await subject.storage.append(batch);
      batch.actor.name = "changed after append";
      const [loaded] = await subject.storage.load();
      loaded.actor.name = "changed after load";
      expect(await subject.storage.load()).toEqual([original]);
      await subject.cleanup();
    });

    it("notifies subscribers of batches appended in another tab", async () => {
      const subject = await make();
      const other = await subject.secondTab();
      const heard: [CommandBatch, number][] = [];
      const own = batchOf("op-0", "10:00");
      await subject.storage.append(own);
      const unsubscribe = subject.storage.subscribe((batch, position) =>
        heard.push([batch, position]),
      );
      const first = batchOf("op-1", "10:05");
      await other.append(first);
      await eventually(() => expect(heard).toEqual([[first, 1]]));

      unsubscribe();
      await other.append(batchOf("op-2", "10:06"));
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(heard).toEqual([[first, 1]]);
      await eventually(async () =>
        expect(await subject.storage.load()).toHaveLength(3),
      );
      await subject.cleanup();
    });

    it("remembers what was acknowledged, also in another tab and after reopening", async () => {
      const subject = await make();
      const other = await subject.secondTab();
      const asked = ["op-1", "op-2", "op-3"];
      expect(await subject.storage.acknowledgedAmong(asked)).toEqual([]);
      await subject.storage.acknowledge("op-1");
      await other.acknowledge("op-3");
      await other.acknowledge("op-3");
      await eventually(async () =>
        expect((await subject.storage.acknowledgedAmong(asked)).sort()).toEqual(
          ["op-1", "op-3"],
        ),
      );
      const reopened = await subject.reopen();
      expect(await reopened.acknowledgedAmong(["op-2", "op-3"])).toEqual([
        "op-3",
      ]);
      expect(await reopened.load()).toEqual([]);
      await subject.cleanup();
    });

    it("keeps what it received in the order of the server, with its place", async () => {
      const subject = await make();
      const [first, second, third] = ["op-c", "op-a", "op-b"].map((id) =>
        batchOf(id, "10:05"),
      );
      expect(await subject.storage.lastReceived()).toBe(0);
      expect(await subject.storage.receiptsAfter(0)).toEqual([]);
      await subject.storage.storeReceived([
        { serverSeq: 7, batch: first },
        { serverSeq: 9, batch: second },
      ]);
      await subject.storage.storeReceived([{ serverSeq: 10, batch: third }]);
      const reopened = await subject.reopen();
      expect(await reopened.lastReceived()).toBe(10);
      expect(await reopened.receiptsAfter(0)).toEqual([
        { serverSeq: 7, commandId: "op-c", batch: first },
        { serverSeq: 9, commandId: "op-a", batch: second },
        { serverSeq: 10, commandId: "op-b", batch: third },
      ]);
      expect(await reopened.receiptsAfter(9)).toHaveLength(1);
      expect(await reopened.load()).toEqual([]);
      expect(await reopened.count()).toBe(0);
      await subject.cleanup();
    });

    it("does not store its own operation twice when it receives it back", async () => {
      const subject = await make();
      const own = batchOf("op-1", "10:05");
      await subject.storage.append(own);
      const received = [{ serverSeq: 3, batch: own }];
      await subject.storage.storeReceived(received);
      await subject.storage.storeReceived(received);
      expect(await subject.storage.receiptsAfter(0)).toEqual([
        { serverSeq: 3, commandId: "op-1", batch: null },
      ]);
      expect(await subject.storage.load()).toEqual([own]);
      await subject.cleanup();
    });

    it("tells the other tabs that something was received", async () => {
      const subject = await make();
      const other = await subject.secondTab();
      const heard = vi.fn();
      const unsubscribe = subject.storage.subscribeToReceived(heard);
      await other.append(batchOf("op-1", "10:05"));
      await other.storeReceived([
        { serverSeq: 1, batch: batchOf("op-2", "10:06") },
      ]);
      await eventually(() => expect(heard).toHaveBeenCalledTimes(1));
      unsubscribe();
      await other.storeReceived([
        { serverSeq: 2, batch: batchOf("op-3", "10:07") },
      ]);
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(heard).toHaveBeenCalledTimes(1);
      await subject.cleanup();
    });

    it("lets only one tab send at a time, without making the other wait", async () => {
      const subject = await make();
      const other = await subject.secondTab();
      const events: string[] = [];
      let finish!: () => void;
      const gate = new Promise<void>((resolve) => {
        finish = resolve;
      });
      const first = subject.storage.sendInTurn(async () => {
        events.push("first");
        await gate;
        throw new Error("first failed");
      });
      const failed = first.catch(() => events.push("first-failed"));
      await vi.waitFor(() => expect(events).toEqual(["first"]));
      await other.sendInTurn(async () => {
        events.push("second");
      });
      await other.append(batchOf("op-1", "10:05"));
      expect(events).toEqual(["first"]);
      finish();
      await failed;
      await other.sendInTurn(async () => {
        events.push("third");
      });
      expect(events).toEqual(["first", "first-failed", "third"]);
      await subject.cleanup();
    });
  });
}

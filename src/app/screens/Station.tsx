import { useState } from "react";
import { flushSync } from "react-dom";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { can } from "../../domain/access.ts";
import { findProduct, modifierGroupsFor } from "../../domain/catalog.ts";
import type { Catalog, Product } from "../../domain/catalog.ts";
import { closeSale } from "../../domain/checkout.ts";
import type { CloseSaleInput } from "../../domain/checkout.ts";
import { sendComanda } from "../../domain/comanda.ts";
import { saveOrderChanges } from "../../domain/commands.ts";
import type { Order } from "../../domain/journal.ts";
import { forSale } from "../../domain/menu.ts";
import { headerLabel } from "../../domain/order-header.ts";
import { editLine } from "../../domain/modifiers.ts";
import { formatMXN } from "../../domain/money.ts";
import {
  addLine,
  changeQuantity,
  orderTotals,
  removeLine,
} from "../../domain/order.ts";
import type { LineModifier, OrderLine } from "../../domain/order.ts";
import { tableNumbers } from "../../domain/tables.ts";
import { CancelAccountDialog } from "../cancel/CancelAccountDialog.tsx";
import { CancelLineDialog } from "../cancel/CancelLineDialog.tsx";
import { CheckoutDialog } from "../checkout/CheckoutDialog.tsx";
import { Ticket } from "../checkout/Ticket.tsx";
import { useCommand, useMenu, usePosState, useSession } from "../context.tsx";
import {
  EMPTY_DRAFT,
  accountConflict,
  discardDraftOf,
  isDraftLocked,
  loadDraft,
  useDraft,
  useDraftLocked,
  whileDraftLocked,
} from "../draft.ts";
import type { Draft } from "../draft.ts";
import { draftConflictMessage, errorMessage } from "../errors.ts";
import { newId } from "../ids.ts";
import { AccountBar } from "../station/AccountBar.tsx";
import { HeaderEditor } from "../station/HeaderEditor.tsx";
import { ModifierDialog } from "../station/ModifierDialog.tsx";
import { OrderPanel, itemCountLabel } from "../station/OrderPanel.tsx";
import { ProductGrid } from "../station/ProductGrid.tsx";
import { ToastHost, useToast } from "../toast.tsx";

type Editing =
  | { kind: "add"; product: Product }
  | { kind: "edit"; product: Product; line: OrderLine };

function productOf(menu: Catalog, line: OrderLine): Product {
  return (
    findProduct(menu, line.productId) ?? {
      id: line.productId,
      sku: line.productId,
      name: line.name,
      categoryId: "",
      priceCents: line.unitPriceCents,
      available: true,
      active: true,
      modifierGroupIds: [],
    }
  );
}

function liveProduct(menu: Catalog, product: Product): Product {
  return (
    findProduct(forSale(menu), product.id) ?? { ...product, active: false }
  );
}

export function Station() {
  const state = usePosState();
  const menu = useMenu();
  const run = useCommand();
  const toast = useToast();
  const { user } = useSession();
  const [draft, setDraft] = useDraft();
  const [editing, setEditing] = useState<Editing | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [charging, setCharging] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState<{
    orderId: string;
    returnFocus: HTMLElement;
  } | null>(null);
  const [cancellingLine, setCancellingLine] = useState<{
    orderId: string;
    line: OrderLine;
    returnFocus: HTMLElement;
  } | null>(null);
  const [ticketId, setTicketId] = useState<string | null>(null);
  const busy = useDraftLocked();
  const chargingOrder = charging ? state.orders[charging] : undefined;

  const { lines } = draft;
  const totals = orderTotals(lines, menu.taxRateBps);
  const account = draft.orderId ? state.orders[draft.orderId] : undefined;
  const sentQuantities = account?.sentQuantities ?? {};
  const operating =
    busy || charging !== null || cancelling !== null || cancellingLine !== null;
  const closedElsewhere =
    !operating && account !== undefined && account.status !== "open";
  const changedElsewhere =
    closedElsewhere ||
    (!operating &&
      account !== undefined &&
      account.version !== draft.baseVersion);
  const mayCharge = user ? can(user.role, "charge") : false;
  const mayCancel = user ? can(user.role, "cancel") : false;

  function setLines(next: OrderLine[]) {
    if (isDraftLocked()) return;
    setDraft({ ...draft, lines: next });
  }

  function pick(product: Product) {
    if (isDraftLocked()) return;
    if (modifierGroupsFor(menu, product).length > 0) {
      setEditing({ kind: "add", product });
      return;
    }
    setLines(addLine(lines, product, { lineId: newId() }));
  }

  function confirmLine(modifiers: LineModifier[], note: string) {
    if (!editing || isDraftLocked()) return;
    try {
      setLines(
        editing.kind === "add"
          ? addLine(lines, liveProduct(menu, editing.product), {
              lineId: newId(),
              modifiers,
              note,
            })
          : editLine(lines, editing.line.lineId, { modifiers, note }),
      );
    } catch (error) {
      toast.error(errorMessage(error));
    }
    setEditing(null);
  }

  async function save(): Promise<{
    order: Order;
    orderId: string;
    savedDraft: Draft | null;
  }> {
    const captured = draft;
    const orderId = captured.orderId ?? newId();
    const after = await run((current, meta) =>
      saveOrderChanges(current, meta, {
        orderId,
        expectedVersion: captured.baseVersion,
        header: captured.header,
        lines: captured.lines,
      }),
    );
    const order = after.orders[orderId];
    const savedDraft =
      loadDraft() === captured
        ? { ...captured, orderId, baseVersion: order.version }
        : null;
    if (savedDraft) setDraft(savedDraft);
    return { order, orderId, savedDraft };
  }

  function clearSavedDraft(saved: Draft | null) {
    if (saved && loadDraft() === saved) setDraft(EMPTY_DRAFT);
  }

  async function attempt(action: () => Promise<void>) {
    try {
      await whileDraftLocked(action);
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }

  const saveAccount = () =>
    attempt(async () => {
      const { order, savedDraft } = await save();
      clearSavedDraft(savedDraft);
      setSheetOpen(false);
      toast.success(`Cuenta guardada · ${headerLabel(order.header)}`);
    });

  const sendToKitchen = () =>
    attempt(async () => {
      const { order, orderId, savedDraft } = await save();
      await run((current, meta) =>
        sendComanda(current, meta, { orderId, comandaId: newId() }),
      );
      clearSavedDraft(savedDraft);
      setSheetOpen(false);
      toast.success(`Comanda de ${order.folio} enviada a cocina`);
    });

  const startCharge = () =>
    attempt(async () => {
      const { order } = await save();
      flushSync(() => {
        setSheetOpen(false);
        setCharging(order.orderId);
      });
    });

  function leaveCheckout(order: Order) {
    setCharging(null);
    if (order.status !== "open") discardDraftOf(order.orderId, draft);
  }

  async function confirmCharge(input: CloseSaleInput) {
    await run((current, meta) =>
      closeSale(current, meta, input, menu.taxRateBps),
    );
    setCharging(null);
    discardDraftOf(input.orderId, draft);
    setTicketId(input.orderId);
  }

  function startNewAccount() {
    if (!isDraftLocked()) setDraft(EMPTY_DRAFT);
  }

  function startCancelling(order: Order, returnFocus: HTMLElement) {
    const conflict = accountConflict(draft, order);
    if (conflict) {
      toast.error(draftConflictMessage(conflict));
      return;
    }
    setCancelling({ orderId: order.orderId, returnFocus });
  }

  const empty = lines.length === 0;
  const actions = (
    <div className="flex flex-col gap-2 border-t border-border px-4 py-3">
      <div className="grid grid-cols-2 gap-2">
        <Button
          variant="outline"
          disabled={empty || busy}
          onClick={saveAccount}
        >
          Guardar cuenta
        </Button>
        <Button
          variant="outline"
          disabled={empty || busy}
          onClick={sendToKitchen}
        >
          Enviar comanda
        </Button>
      </div>
      {mayCharge && (
        <Button size="lg" disabled={empty || busy} onClick={startCharge}>
          Cobrar · {formatMXN(totals.totalCents)}
        </Button>
      )}
      {(draft.orderId !== null || !empty) && (
        <Button
          variant="ghost"
          size="sm"
          disabled={busy}
          onClick={startNewAccount}
        >
          {draft.orderId !== null
            ? "Dejar de editar la cuenta"
            : "Vaciar orden"}
        </Button>
      )}
      {mayCancel && account?.status === "open" && (
        <Button
          variant="ghost"
          size="sm"
          disabled={busy}
          onClick={(event) => startCancelling(account, event.currentTarget)}
        >
          Cancelar cuenta
        </Button>
      )}
    </div>
  );

  const panel = (
    <OrderPanel
      title={account ? `Cuenta ${account.folio}` : "Orden actual"}
      lines={lines}
      busy={busy}
      taxRateBps={menu.taxRateBps}
      sentQuantities={sentQuantities}
      changedElsewhere={changedElsewhere}
      closedElsewhere={closedElsewhere}
      header={
        <HeaderEditor
          header={draft.header}
          tables={tableNumbers(state)}
          onChange={(header) => {
            if (isDraftLocked()) return;
            setDraft({ ...draft, header });
          }}
        />
      }
      actions={actions}
      onChangeQuantity={(lineId, delta) => {
        if (!isDraftLocked()) setLines(changeQuantity(lines, lineId, delta));
      }}
      onRemove={(lineId) => {
        if (!isDraftLocked()) setLines(removeLine(lines, lineId));
      }}
      onEdit={(line) => {
        if (!isDraftLocked())
          setEditing({ kind: "edit", product: productOf(menu, line), line });
      }}
      onCancelSent={
        mayCancel && account?.status === "open"
          ? (line, returnFocus) =>
              setCancellingLine({ orderId: account.orderId, line, returnFocus })
          : undefined
      }
    />
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <h1 className="sr-only">Venta</h1>
      <AccountBar
        orderId={draft.orderId}
        account={account}
        busy={busy}
        onStartNew={startNewAccount}
      />
      <div className="flex min-h-0 flex-1">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col p-4">
          <ProductGrid catalog={forSale(menu)} onPick={pick} busy={busy} />
        </div>

        <aside className="hidden w-[24rem] shrink-0 flex-col border-l border-border bg-card lg:flex">
          {panel}
        </aside>
      </div>

      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-card p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] lg:hidden">
        <Button
          size="lg"
          className="w-full justify-between"
          onClick={() => setSheetOpen(true)}
        >
          <span>Ver orden · {itemCountLabel(totals.itemCount)}</span>
          <span className="tabular-nums">{formatMXN(totals.totalCents)}</span>
        </Button>
      </div>
      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <SheetContent
          side="right"
          className="top-[var(--preview-notice-offset,0px)] flex h-auto w-full flex-col gap-0 bg-card p-0 sm:max-w-md"
        >
          <SheetHeader className="sr-only">
            <SheetTitle>Orden actual</SheetTitle>
            <SheetDescription>
              Partidas y total de la orden en captura.
            </SheetDescription>
          </SheetHeader>
          {panel}
          <ToastHost />
        </SheetContent>
      </Sheet>

      {editing && (
        <ModifierDialog
          key={
            editing.kind === "edit" ? editing.line.lineId : editing.product.id
          }
          catalog={menu}
          product={
            editing.kind === "add"
              ? liveProduct(menu, editing.product)
              : editing.product
          }
          line={editing.kind === "edit" ? editing.line : undefined}
          onCancel={() => setEditing(null)}
          onConfirm={confirmLine}
        />
      )}

      {chargingOrder && (
        <CheckoutDialog
          order={chargingOrder}
          taxRateBps={menu.taxRateBps}
          onCancel={() => leaveCheckout(chargingOrder)}
          onConfirm={confirmCharge}
          errorText={errorMessage}
        />
      )}

      {cancelling && (
        <CancelAccountDialog
          order={state.orders[cancelling.orderId]}
          returnFocus={cancelling.returnFocus}
          onClose={() => setCancelling(null)}
          onCancelled={() => setSheetOpen(false)}
        />
      )}

      {cancellingLine && (
        <CancelLineDialog
          order={state.orders[cancellingLine.orderId]}
          line={cancellingLine.line}
          returnFocus={cancellingLine.returnFocus}
          onClose={() => setCancellingLine(null)}
        />
      )}

      {ticketId && (
        <TicketDialog
          order={state.orders[ticketId]}
          onClose={() => setTicketId(null)}
        />
      )}
    </div>
  );
}

export function TicketDialog({
  order,
  onClose,
}: {
  order: Order;
  onClose: () => void;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[95dvh] flex-col gap-4 overflow-hidden sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            Venta {order.folio} {order.saleVoid ? "anulada" : "cobrada"}
          </DialogTitle>
          <DialogDescription>
            El ticket se muestra en pantalla; la impresión llega después del
            piloto.
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <Ticket order={order} />
        </div>
        <DialogFooter>
          <Button onClick={onClose}>Listo</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

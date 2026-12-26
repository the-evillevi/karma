import { useId } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { OrderHeader, OrderType } from "../../domain/journal.ts";
import {
  ORDER_TYPE_LABELS,
  requiredCustomerFields,
} from "../../domain/order-header.ts";
import { Choice } from "../choice.tsx";

type HeaderEditorProps = {
  header: OrderHeader;
  tables: number[];
  onChange: (header: OrderHeader) => void;
};

const TYPES: OrderType[] = ["mostrador", "mesa", "recoger", "entrega"];

const FIELD_LABELS = {
  name: "Nombre del cliente",
  phone: "Teléfono",
  address: "Dirección de entrega",
} as const;

export function HeaderEditor({ header, tables, onChange }: HeaderEditorProps) {
  const fields = requiredCustomerFields(header.type);
  const idPrefix = useId();
  const tableChoices =
    header.table !== null && !tables.includes(header.table)
      ? [...tables, header.table]
      : tables;

  return (
    <div className="flex flex-col gap-3 border-b border-border px-4 py-3">
      <div
        role="radiogroup"
        aria-label="Tipo de pedido"
        className="grid grid-cols-4 gap-1"
      >
        {TYPES.map((type) => (
          <Choice
            key={type}
            name={`${idPrefix}-type`}
            checked={header.type === type}
            className="bg-background px-1"
            onSelect={() =>
              onChange({
                ...header,
                type,
                table: type === "mesa" ? header.table : null,
              })
            }
          >
            {ORDER_TYPE_LABELS[type]}
          </Choice>
        ))}
      </div>

      {header.type === "mesa" && (
        <div
          role="radiogroup"
          aria-label="Mesa"
          className="flex flex-wrap gap-1"
        >
          {tableChoices.length === 0 && (
            <p className="text-sm text-muted-foreground">
              No hay mesas configuradas.
            </p>
          )}
          {tableChoices.map((table) => (
            <Choice
              key={table}
              name={`${idPrefix}-table`}
              checked={header.table === table}
              label={`Mesa ${table}`}
              className="min-w-11 bg-background px-3 tabular-nums"
              onSelect={() => onChange({ ...header, table })}
            >
              {table}
            </Choice>
          ))}
        </div>
      )}

      {fields.map((field) => (
        <div key={field} className="flex flex-col gap-1">
          <Label htmlFor={`${idPrefix}-customer-${field}`}>
            {FIELD_LABELS[field]}
          </Label>
          <Input
            id={`${idPrefix}-customer-${field}`}
            type={field === "phone" ? "tel" : "text"}
            inputMode={field === "phone" ? "tel" : "text"}
            autoComplete="off"
            value={header.customer[field]}
            onChange={(event) =>
              onChange({
                ...header,
                customer: { ...header.customer, [field]: event.target.value },
              })
            }
          />
        </div>
      ))}
    </div>
  );
}

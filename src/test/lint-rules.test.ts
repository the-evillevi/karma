// @vitest-environment node
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const eslint = new ESLint();
const ownRules = [
  "no-restricted-syntax",
  "karma/no-money-math",
  "karma/no-stale-copies",
];

async function problemsIn(filePath: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath });
  return result.messages
    .filter((message) => ownRules.includes(message.ruleId ?? ""))
    .map((message) => message.message);
}

const inScreen = (code: string) => problemsIn("src/app/example.tsx", code);

describe("EVL-204 [A] Reglas de lint", () => {
  it.each([
    "export const total = (line) => line.priceCents * line.quantity;",
    "export const due = (totalCents, tipCents) => totalCents + tipCents;",
    "export const twice = (line) => lineTotalCents(line) / 2;",
    "export const add = (sum, tipCents) => { sum += tipCents; return sum; };",
    "export const pesos = (cents) => cents / 100;",
    "export const tip = (order) => (order.sale?.tipCents ?? 0) * 2;",
    "export const tip = (sale) => (sale ? sale.tipCents : 0) + 5;",
  ])("[A] Una pantalla no calcula dinero: %s", async (code) => {
    expect(await inScreen(code)).toEqual([
      "Money is calculated in src/domain. Move this calculation there and call it.",
    ]);
  });

  it.each([
    "const [open] = useState<Order | null>(null);",
    "const [open] = useState<{ sale: ClosedSale } | null>(null);",
    "const [open] = useState(order);",
    "const [open] = useState(() => comanda);",
    "const [open] = useState(state.orders[id]);",
    "const [open] = useState(() => state.comandas[id] ?? null);",
    "const [open] = useState(order.sale);",
    "const [open] = useState(id ? state.orders[id] : null);",
    "const [open] = useState({ id: order.orderId, sale: order.sale });",
    'const [open] = useState<Order["sale"]>(null);',
    "const [open] = useState(null as Order | null);",
    "const [open] = useState([] as Order[]);",
    "const [open] = useState(first as Order);",
  ])(
    "[A] Una pantalla no guarda una copia de una cuenta: %s",
    async (statement) => {
      const staleCopy = [
        "This copy goes stale when another tab changes it. Keep its id or version and read the current one from the state.",
      ];
      expect(await inScreen(`function useIt() { ${statement} }`)).toEqual(
        staleCopy,
      );
      expect(await inScreen(`const useIt = () => { ${statement} };`)).toEqual(
        staleCopy,
      );
    },
  );

  it.each([
    'export const pick = <button role="radio" aria-checked>Mesa</button>;',
    'export const pick = <button role={one ? "radio" : "checkbox"}>Mesa</button>;',
  ])("[A] Una opción única usa el control nativo: %s", async (code) => {
    expect(await inScreen(code)).toEqual([
      'Use <Choice> or <input type="radio">, which already answers to the arrow keys.',
    ]);
  });

  it("allows money math in the domain and ids in the screens", async () => {
    expect(
      await problemsIn(
        "src/domain/example.ts",
        "export const total = (line) => line.priceCents * line.quantity;",
      ),
    ).toEqual([]);
    expect(
      await inScreen(
        'function useIt() { const [open] = useState<Order["orderId"] | null>(null); const [version] = useState(order.version); const [at] = useState(state.orders[id].version); const [tab] = useState(order ? "cuenta" : "nueva"); const [ids] = useState({ order: order.orderId }); const [all] = useState(() => orders.map((one: Order) => one.orderId)); const [cast] = useState(orders.map((one: Order) => one.orderId) as string[]); }',
      ),
    ).toEqual([]);
  });
});

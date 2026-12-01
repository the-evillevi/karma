import { describe, expect, it } from "vitest";
import { CommandRejectedError } from "../domain/commands.ts";
import { errorMessage } from "./errors.ts";

describe("missing customer data messages", () => {
  it("names one missing field with its article", () => {
    expect(
      errorMessage(
        new CommandRejectedError("missing-customer-data", undefined, [
          "address",
        ]),
      ),
    ).toBe("Falta la dirección");
  });

  it("joins several missing fields", () => {
    expect(
      errorMessage(
        new CommandRejectedError("missing-customer-data", undefined, [
          "name",
          "phone",
          "address",
        ]),
      ),
    ).toBe("Faltan el nombre, el teléfono y la dirección");
  });

  it("falls back without a trailing period like the other notices", () => {
    expect(
      errorMessage(new CommandRejectedError("missing-customer-data")),
    ).toBe("Faltan datos del cliente");
  });
});

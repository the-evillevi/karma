import type { Role, User } from "./access.ts";
import type { CommandBatch, CommandMeta, PosState } from "./journal.ts";

export type NewUserInput = {
  userId: string;
  name: string;
  role: Role;
  pinDigest: string;
};

export type UserChanges = Partial<
  Pick<User, "name" | "role" | "pinDigest" | "active">
>;

export type UserEdit = { userId: string } & UserChanges;

export function isPin(value: string): boolean {
  throw new Error(`not implemented: ${value.length}`);
}

export function activeUser(
  state: PosState,
  userId: string | null,
): User | undefined {
  throw new Error(`not implemented: ${state.users.length} ${userId}`);
}

export function hasActiveAdmin(users: readonly User[]): boolean {
  throw new Error(`not implemented: ${users.length}`);
}

export function registerAdmin(
  state: PosState,
  meta: CommandMeta,
  input: { pinDigest: string },
): CommandBatch {
  throw new Error(`not implemented: ${state} ${meta} ${input}`);
}

export function createUser(
  state: PosState,
  meta: CommandMeta,
  input: NewUserInput,
): CommandBatch {
  throw new Error(`not implemented: ${state} ${meta} ${input}`);
}

export function updateUser(
  state: PosState,
  meta: CommandMeta,
  input: UserEdit,
): CommandBatch {
  throw new Error(`not implemented: ${state} ${meta} ${input}`);
}

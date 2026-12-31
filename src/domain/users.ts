import { ROLE_LABELS, can } from "./access.ts";
import type { Role, User } from "./access.ts";
import { CommandRejectedError } from "./commands.ts";
import type { Actor, CommandBatch, CommandMeta, PosState } from "./journal.ts";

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
  return /^[0-9]{4}$/.test(value);
}

export function activeUser(
  state: PosState,
  userId: string | null,
): User | undefined {
  return state.users.find((user) => user.userId === userId && user.active);
}

export function hasActiveAdmin(users: readonly User[]): boolean {
  return users.some((user) => user.active && user.role === "admin");
}

export function mayConnect(users: readonly User[], accountId: string): boolean {
  return users.length === 0 || isKnownUser(users, accountId);
}

export function isKnownUser(users: readonly User[], userId: string): boolean {
  return users.some((user) => user.userId === userId);
}

export function accountActor(state: PosState, accountId: string): Actor {
  const owner = state.users.find((known) => known.userId === accountId);
  return {
    userId: accountId,
    name: owner?.name ?? ROLE_LABELS.admin,
    role: "admin",
  };
}

export function hasRepeatedPin(users: readonly User[], user: User): boolean {
  return (
    user.active &&
    users.some(
      (other) =>
        other.active &&
        other.userId !== user.userId &&
        other.pinDigest === user.pinDigest,
    )
  );
}

function requireManager(meta: CommandMeta): void {
  if (!can(meta.actor.role, "manage-users")) {
    throw new CommandRejectedError("not-allowed", "manage-users");
  }
}

function userName(value: string): string {
  const name = value.trim();
  if (name === "") throw new CommandRejectedError("invalid-user-name");
  return name;
}

function requireFreePin(others: readonly User[], pinDigest: string): void {
  if (others.some((user) => user.pinDigest === pinDigest)) {
    throw new CommandRejectedError("duplicate-pin");
  }
}

function userCreated(meta: CommandMeta, user: User): CommandBatch {
  return {
    ...meta,
    actor: structuredClone(meta.actor),
    events: [{ type: "user-created", user }],
  };
}

export function registerAdmin(
  state: PosState,
  meta: CommandMeta,
  input: { pinDigest: string },
): CommandBatch {
  requireManager(meta);
  if (hasActiveAdmin(state.users)) {
    throw new CommandRejectedError("admin-registered");
  }
  requireFreePin(state.users, input.pinDigest);
  return userCreated(meta, {
    userId: meta.actor.userId,
    name: userName(meta.actor.name),
    role: "admin",
    pinDigest: input.pinDigest,
    active: true,
  });
}

export function resetAdminPin(
  state: PosState,
  meta: CommandMeta,
  input: { pinDigest: string },
): CommandBatch {
  return updateUser(state, meta, {
    userId: meta.actor.userId,
    role: "admin",
    active: true,
    pinDigest: input.pinDigest,
  });
}

export function createUser(
  state: PosState,
  meta: CommandMeta,
  input: NewUserInput,
): CommandBatch {
  requireManager(meta);
  if (isKnownUser(state.users, input.userId)) {
    throw new CommandRejectedError("duplicate-user");
  }
  const name = userName(input.name);
  requireFreePin(state.users, input.pinDigest);
  return userCreated(meta, {
    userId: input.userId,
    name,
    role: input.role,
    pinDigest: input.pinDigest,
    active: true,
  });
}

export function updateUser(
  state: PosState,
  meta: CommandMeta,
  input: UserEdit,
): CommandBatch {
  requireManager(meta);
  const { userId, name, role, pinDigest, active } = input;
  if (!isKnownUser(state.users, userId)) {
    throw new CommandRejectedError("unknown-user");
  }
  if (pinDigest !== undefined) {
    requireFreePin(
      state.users.filter((user) => user.userId !== userId),
      pinDigest,
    );
  }
  const changes: UserChanges = {
    ...(name !== undefined ? { name: userName(name) } : {}),
    ...(role !== undefined ? { role } : {}),
    ...(pinDigest !== undefined ? { pinDigest } : {}),
    ...(active !== undefined ? { active } : {}),
  };
  if (!hasActiveAdmin(withUserChanges(state.users, userId, changes))) {
    throw new CommandRejectedError("last-admin");
  }
  return {
    ...meta,
    actor: structuredClone(meta.actor),
    events: [{ type: "user-updated", userId, changes }],
  };
}

export function withUser(users: readonly User[], user: User): User[] {
  return users.some((existing) => existing.userId === user.userId)
    ? withUserChanges(users, user.userId, user)
    : [...users, user];
}

export function withUserChanges(
  users: readonly User[],
  userId: string,
  changes: UserChanges,
): User[] {
  return users.map((user) =>
    user.userId === userId ? { ...user, ...changes } : user,
  );
}

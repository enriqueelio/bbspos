import { Role, type Role as RoleType } from "@bbspos/types";

export function hasOrderAccess(role: unknown): role is RoleType {
  return (
    role === Role.MESERO ||
    role === Role.CAJERO ||
    role === Role.ADMIN ||
    role === Role.SUPER_ADMIN
  );
}

export function isAuthorizedUserSnapshot(
  user:
    | {
        id?: unknown;
        role?: unknown;
        active?: unknown;
      }
    | null
    | undefined,
): boolean {
  return Boolean(
    user &&
      typeof user.id === "string" &&
      user.id.length > 0 &&
      user.active === true &&
      hasOrderAccess(user.role),
  );
}

import { prisma } from "../config/prisma.js";
import { AppRole, OwnerStatus } from "../types/user.types.js";
import { ALL_STAFF_PERMISSIONS, sanitizePermissions } from "./permissions.js";

export interface UserStaffMetaRow {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  role: string;
  status: OwnerStatus;
  isStaff: boolean;
  ownerId: string | null;
  permissions: unknown;
  isActive: boolean;
  deletedAt: Date | null;
  deletedPrevStatus: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export async function getUserStaffMeta(userId: string): Promise<UserStaffMetaRow | null> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) return null;
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    role: user.role,
    status: user.status,
    isStaff: user.isStaff,
    ownerId: user.ownerId,
    permissions: user.permissions,
    isActive: user.isActive,
    deletedAt: user.deletedAt,
    deletedPrevStatus: user.deletedPrevStatus,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

export async function getStaffUserIds(): Promise<string[]> {
  const rows = await prisma.user.findMany({ where: { isStaff: true }, select: { id: true } });
  return rows.map((row) => row.id);
}

export function resolveEffectiveRoleAndPerms(meta: {
  role: string;
  isStaff?: boolean;
  ownerId?: string | null;
  permissions?: unknown;
}): {
  effectiveRole: AppRole;
  effectivePermissions: string[];
  ownerId: string | null;
} {
  if (meta.isStaff) {
    return {
      effectiveRole: "STAFF",
      effectivePermissions: sanitizePermissions(meta.permissions),
      ownerId: meta.ownerId || null,
    };
  }
  return {
    effectiveRole: "HALL_OWNER",
    effectivePermissions: ALL_STAFF_PERMISSIONS,
    ownerId: null,
  };
}

import crypto from "node:crypto";
import { OwnerStatus, Role } from "../types/prisma.js";
import { prisma } from "../config/prisma.js";
import { AuthPayload } from "../types/user.types.js";
import { assertPasswordPolicy } from "./password-policy.service.js";
import { hashPassword } from "../utils/password.js";
import { getEffectiveOwnerId, sanitizePermissions } from "../utils/permissions.js";
import { getUserStaffMeta } from "../utils/staffSchema.js";

export interface StaffMemberDTO {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  isActive: boolean;
  permissions: string[];
  ownerId: string;
  createdAt: Date;
  updatedAt: Date;
}

export class StaffService {
  private async findScopedStaffOrThrow(staffId: string, actor: AuthPayload, inRecycleBin = false) {
    const ownerId = getEffectiveOwnerId(actor);
    const meta = await getUserStaffMeta(staffId);

    if (!meta || !meta.isStaff || meta.ownerId !== ownerId) {
      throw new Error("Staff member not found.");
    }

    if (Boolean(meta.deletedAt) !== inRecycleBin) {
      throw new Error("Staff member not found.");
    }

    if (actor.role === "STAFF" && meta.id === actor.userId) {
      throw new Error("Staff users cannot modify their own account or permissions.");
    }

    return { meta, ownerId };
  }

  async listStaff(actor: AuthPayload): Promise<StaffMemberDTO[]> {
    const ownerId = getEffectiveOwnerId(actor);

    const rows = await prisma.user.findMany({
      where: { isStaff: true, ownerId, deletedAt: null },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        isActive: true,
        permissions: true,
        ownerId: true,
        createdAt: true,
        updatedAt: true,
      },
      orderBy: { createdAt: "desc" },
    });

    return rows.map((row) => ({
      ...row,
      ownerId,
      permissions: sanitizePermissions(row.permissions),
    }));
  }

  async createStaff(
    actor: AuthPayload,
    data: {
      name: string;
      email: string;
      phone?: string;
      password: string;
      permissions?: string[];
      isActive?: boolean;
    }
  ): Promise<StaffMemberDTO> {
    const ownerId = getEffectiveOwnerId(actor);
    const cleanEmail = data.email.toLowerCase().trim();
    const cleanPhone = data.phone?.trim() ? data.phone.trim() : null;
    const cleanPermissions = sanitizePermissions(data.permissions);
    const isActive = data.isActive ?? true;

    const existing = await prisma.user.findUnique({
      where: { email: cleanEmail },
      select: { id: true },
    });
    if (existing) {
      const recycled = await prisma.user.findFirst({
        where: { id: existing.id, ownerId, deletedAt: { not: null } },
        select: { id: true },
      });
      throw new Error(
        recycled
          ? "An account with this email address already exists in the Recycle Bin. Restore it from Settings, or delete it permanently first."
          : "An account with this email address already exists."
      );
    }

    await assertPasswordPolicy(data.password);
    const hashedPassword = await hashPassword(data.password);
    const newId = crypto.randomUUID();
    await prisma.user.create({
      data: {
        id: newId,
        name: data.name.trim(),
        email: cleanEmail,
        phone: cleanPhone,
        password: hashedPassword,
        role: Role.HALL_OWNER,
        status: OwnerStatus.APPROVED,
        isStaff: true,
        ownerId,
        permissions: cleanPermissions,
        isActive,
      },
    });

    await prisma.auditLog.create({
      data: {
        userId: actor.userId,
        action: "STAFF_CREATED",
        details: {
          staffId: newId,
          email: cleanEmail,
          name: data.name.trim(),
          permissions: cleanPermissions,
          isActive,
        },
      },
    });

    const created = await getUserStaffMeta(newId);
    if (!created) {
      throw new Error("Failed to create staff member.");
    }

    return {
      id: created.id,
      name: created.name,
      email: created.email,
      phone: created.phone,
      isActive: created.isActive,
      permissions: sanitizePermissions(created.permissions),
      ownerId: ownerId,
      createdAt: created.createdAt,
      updatedAt: created.updatedAt,
    };
  }

  async updateStaff(
    actor: AuthPayload,
    staffId: string,
    data: {
      name?: string;
      email?: string;
      phone?: string | null;
      permissions?: string[];
      isActive?: boolean;
    }
  ): Promise<StaffMemberDTO> {
    const { meta, ownerId } = await this.findScopedStaffOrThrow(staffId, actor);

    const nextName = data.name ? data.name.trim() : meta.name;
    const nextEmail = data.email ? data.email.toLowerCase().trim() : meta.email;
    const nextPhone = data.phone !== undefined ? (data.phone?.trim() || null) : meta.phone;
    const nextPermissions =
      data.permissions !== undefined
        ? sanitizePermissions(data.permissions)
        : sanitizePermissions(meta.permissions);
    const nextIsActive = data.isActive !== undefined ? data.isActive : meta.isActive;

    if (nextEmail !== meta.email) {
      const existing = await prisma.user.findUnique({
        where: { email: nextEmail },
        select: { id: true },
      });
      if (existing && existing.id !== staffId) {
        throw new Error("Another account with this email address already exists.");
      }
    }

    await prisma.user.update({
      where: { id: staffId },
      data: {
        name: nextName,
        email: nextEmail,
        phone: nextPhone,
        permissions: nextPermissions,
        isActive: nextIsActive,
      },
    });

    if (!nextIsActive) {
      await prisma.refreshToken.deleteMany({ where: { userId: staffId } });
    }

    await prisma.auditLog.create({
      data: {
        userId: actor.userId,
        action: "STAFF_UPDATED",
        details: {
          staffId,
          email: nextEmail,
          permissions: nextPermissions,
          isActive: nextIsActive,
        },
      },
    });

    const updated = await getUserStaffMeta(staffId);
    return {
      id: updated!.id,
      name: updated!.name,
      email: updated!.email,
      phone: updated!.phone,
      isActive: updated!.isActive,
      permissions: sanitizePermissions(updated!.permissions),
      ownerId,
      createdAt: updated!.createdAt,
      updatedAt: updated!.updatedAt,
    };
  }

  async updateStatus(actor: AuthPayload, staffId: string, isActive: boolean): Promise<StaffMemberDTO> {
    return this.updateStaff(actor, staffId, { isActive });
  }

  async resetPassword(actor: AuthPayload, staffId: string, newPassword: string): Promise<void> {
    const { ownerId } = await this.findScopedStaffOrThrow(staffId, actor);
    await assertPasswordPolicy(newPassword);
    const hashed = await hashPassword(newPassword);
    await prisma.user.update({ where: { id: staffId }, data: { password: hashed } });

    await prisma.refreshToken.deleteMany({ where: { userId: staffId } });

    await prisma.auditLog.create({
      data: {
        userId: actor.userId,
        action: "STAFF_PASSWORD_RESET",
        details: { staffId },
      },
    });
  }

  async deleteStaff(actor: AuthPayload, staffId: string): Promise<void> {
    const { meta } = await this.findScopedStaffOrThrow(staffId, actor);

    // Recycle Bin: the account is signed out and cannot log in, but can be restored.
    // Keep the previous active state so restoring a deleted staff account is reversible.
    await prisma.refreshToken.deleteMany({ where: { userId: staffId } });
    await prisma.user.update({
      where: { id: staffId },
      data: {
        deletedAt: new Date(),
        deletedPrevStatus: meta.isActive ? "ACTIVE" : "INACTIVE",
        isActive: false,
      },
    });

    await prisma.auditLog.create({
      data: {
        userId: actor.userId,
        action: "STAFF_DELETED",
        details: { staffId, email: meta.email, name: meta.name },
      },
    });
  }

  async listDeletedStaff(actor: AuthPayload) {
    const ownerId = getEffectiveOwnerId(actor);
    return prisma.user.findMany({
      where: { isStaff: true, ownerId, deletedAt: { not: null } },
      select: { id: true, name: true, email: true, phone: true, deletedAt: true },
      orderBy: { deletedAt: "desc" },
    });
  }

  async restoreStaff(actor: AuthPayload, staffId: string): Promise<void> {
    const { meta } = await this.findScopedStaffOrThrow(staffId, actor, true);
    await prisma.user.update({
      where: { id: staffId },
      data: {
        isActive: meta.deletedPrevStatus !== "INACTIVE",
        deletedAt: null,
        deletedPrevStatus: null,
      },
    });
    await prisma.auditLog.create({
      data: { userId: actor.userId, action: "STAFF_RESTORED", details: { staffId, email: meta.email } },
    });
  }

  async purgeStaff(actor: AuthPayload, staffId: string): Promise<void> {
    const { meta } = await this.findScopedStaffOrThrow(staffId, actor, true);
    await prisma.user.delete({ where: { id: staffId } });
    await prisma.auditLog.create({
      data: {
        userId: actor.userId,
        action: "STAFF_PERMANENTLY_DELETED",
        details: { staffId, email: meta.email, name: meta.name },
      },
    });
  }
}

export const staffService = new StaffService();

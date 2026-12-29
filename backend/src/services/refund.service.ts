import crypto from "node:crypto";
import { PaymentStatus, Prisma } from "../types/prisma.js";
import { prisma } from "../config/prisma.js";
import { AuthPayload } from "../types/user.types.js";
import {
  getKarachiDateString,
  karachiEndOfDay,
  karachiStartOfDay,
  parseKarachiPaymentDate,
} from "../utils/karachiDate.js";
import { getEffectiveOwnerId } from "../utils/permissions.js";

export interface RefundRecordRow {
  id: string;
  refundNumber: string;
  bookingId: string;
  amount: number;
  refundDate: Date;
  method: string;
  referenceNumber: string | null;
  reason: string;
  status: "PENDING" | "COMPLETED";
  processedBy: string;
  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
  bookingNumber?: string;
  customerName?: string;
  customerPhone?: string;
  eventDate?: string;
  hallName?: string;
  totalBookingAmount?: number;
  totalReceived?: number;
}

function toRefundRecord(refund: {
  id: string;
  refundNumber: string;
  bookingId: string;
  amount: Prisma.Decimal;
  refundDate: Date;
  method: string;
  referenceNumber: string | null;
  reason: string;
  status: string;
  processedBy: string;
  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
}): RefundRecordRow {
  return {
    ...refund,
    amount: Number(refund.amount),
    status: refund.status === "PENDING" ? "PENDING" : "COMPLETED",
  };
}

export class RefundService {
  private generateRefundNumber(): string {
    const dateStr = getKarachiDateString().replace(/-/g, "");
    const randomHex = Math.floor(1000 + Math.random() * 9000).toString();
    return `REF-${dateStr}-${randomHex}`;
  }

  async getRefundsByBookingIds(bookingIds: string[]): Promise<Record<string, RefundRecordRow[]>> {
    if (!bookingIds.length) return {};
    const rows = await prisma.refund.findMany({
      where: { bookingId: { in: bookingIds } },
      orderBy: [{ refundDate: "desc" }, { createdAt: "desc" }],
    });

    const grouped: Record<string, RefundRecordRow[]> = {};
    for (const row of rows) {
      (grouped[row.bookingId] ??= []).push(toRefundRecord(row));
    }
    return grouped;
  }

  async getCancellationMetaByBookingIds(
    bookingIds: string[]
  ): Promise<Record<string, { cancellationReason: string | null; cancelledAt: Date | null }>> {
    if (!bookingIds.length) return {};
    const rows = await prisma.booking.findMany({
      where: { id: { in: bookingIds } },
      select: { id: true, cancellationReason: true, cancelledAt: true },
    });

    return Object.fromEntries(
      rows.map((row) => [
        row.id,
        { cancellationReason: row.cancellationReason, cancelledAt: row.cancelledAt },
      ])
    );
  }

  async createRefund(
    data: {
      bookingId: string;
      amount: number;
      method?: string;
      refundDate?: Date | string | null;
      referenceNumber?: string | null;
      reason: string;
      status?: "PENDING" | "COMPLETED";
      notes?: string | null;
    },
    user: AuthPayload
  ): Promise<RefundRecordRow> {
    const amount = Number(data.amount || 0);
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new Error("Refund amount must be greater than zero.");
    }

    const cleanReason = (data.reason || "").trim();
    if (cleanReason.length < 2) {
      throw new Error("Cancellation / refund reason is required.");
    }

    const booking = await prisma.booking.findUnique({
      where: { id: data.bookingId },
      include: {
        hall: true,
        payments: { where: { status: PaymentStatus.COMPLETED } },
      },
    });

    if (!booking || booking.isDeleted) {
      throw new Error("Booking not found.");
    }

    if (booking.hall.ownerId !== getEffectiveOwnerId(user)) {
      throw new Error("Access denied: You do not own the hall for this booking.");
    }

    const originalReceived =
      booking.payments.length > 0
        ? booking.payments.reduce((acc, payment) => acc + Number(payment.amount || 0), 0)
        : Number(booking.advanceAmount || 0);

    const existingRows = await prisma.refund.findMany({
      where: { bookingId: data.bookingId },
      select: { amount: true, status: true },
    });
    const completedRefunds = existingRows
      .filter((row) => row.status === "COMPLETED")
      .reduce((acc, row) => acc + Number(row.amount || 0), 0);
    const pendingRefunds = existingRows
      .filter((row) => row.status === "PENDING")
      .reduce((acc, row) => acc + Number(row.amount || 0), 0);

    const availableRefundable = Math.max(0, originalReceived - completedRefunds - pendingRefunds);
    if (amount > availableRefundable) {
      throw new Error(
        `Refund rejected: Requested PKR ${amount.toLocaleString()} exceeds available refundable balance of PKR ${availableRefundable.toLocaleString()} (Received: PKR ${originalReceived.toLocaleString()}, Already Refunded/Pending: PKR ${(completedRefunds + pendingRefunds).toLocaleString()}).`
      );
    }

    const refundId = crypto.randomUUID();
    const refundNumber = this.generateRefundNumber();
    const parsedDate = parseKarachiPaymentDate(data.refundDate);
    const refundStatus = data.status === "PENDING" ? "PENDING" : "COMPLETED";
    const method = (data.method || "CASH").toUpperCase();
    const referenceNumber = data.referenceNumber?.trim() || null;
    const notes = data.notes?.trim() || null;

    await prisma.$transaction(async (tx) => {
      await tx.refund.create({
        data: {
          id: refundId,
          refundNumber,
          bookingId: data.bookingId,
          amount,
          refundDate: parsedDate,
          method,
          referenceNumber,
          reason: cleanReason,
          status: refundStatus,
          processedBy: user.name || user.userId,
          notes,
        },
      });

      const nextCompleted = completedRefunds + (refundStatus === "COMPLETED" ? amount : 0);
      const netRetained = Math.max(0, originalReceived - nextCompleted);

      await tx.bookingHistory.create({
        data: {
          bookingId: data.bookingId,
          action: refundStatus === "PENDING" ? "REFUND_PENDING" : "REFUND_RECORDED",
          performedBy: user.name || user.userId,
          notes: `${refundStatus === "PENDING" ? "Pending refund" : "Refund"} of PKR ${amount.toLocaleString()} via ${method}${referenceNumber ? ` (Ref: ${referenceNumber})` : ""}. Reason: ${cleanReason}. Net retained: PKR ${netRetained.toLocaleString()}.`,
        },
      });

      await tx.auditLog.create({
        data: {
          userId: user.userId,
          action: refundStatus === "PENDING" ? "REFUND_PENDING" : "REFUND_RECORDED",
          details: {
            refundId,
            refundNumber,
            bookingId: data.bookingId,
            amount,
            method,
            status: refundStatus,
            reason: cleanReason,
          },
        },
      });
    });

    const created = await prisma.refund.findUniqueOrThrow({ where: { id: refundId } });
    return toRefundRecord(created);
  }

  async completeRefund(
    refundId: string,
    data: { refundDate?: Date | string | null; referenceNumber?: string | null },
    user: AuthPayload
  ): Promise<RefundRecordRow> {
    const refund = await prisma.refund.findUnique({
      where: { id: refundId },
      include: { booking: { include: { hall: true } } },
    });

    if (!refund) throw new Error("Refund record not found.");
    if (refund.booking.hall.ownerId !== getEffectiveOwnerId(user)) {
      throw new Error("Access denied.");
    }
    if (refund.status === "COMPLETED") {
      throw new Error("This refund is already marked as Completed.");
    }

    const parsedDate = data.refundDate ? parseKarachiPaymentDate(data.refundDate) : new Date();
    const referenceNumber =
      data.referenceNumber !== undefined ? data.referenceNumber?.trim() || null : refund.referenceNumber;

    await prisma.$transaction(async (tx) => {
      await tx.refund.update({
        where: { id: refundId },
        data: { status: "COMPLETED", refundDate: parsedDate, referenceNumber },
      });

      await tx.bookingHistory.create({
        data: {
          bookingId: refund.bookingId,
          action: "REFUND_COMPLETED",
          performedBy: user.name || user.userId,
          notes: `Pending refund ${refund.refundNumber} of PKR ${Number(refund.amount).toLocaleString()} marked COMPLETED.`,
        },
      });
    });

    return toRefundRecord(await prisma.refund.findUniqueOrThrow({ where: { id: refundId } }));
  }

  async getAllRefunds(
    params: { bookingId?: string; startDate?: string; endDate?: string },
    user: AuthPayload
  ) {
    const refundDate: Prisma.DateTimeFilter = {};
    if (params.startDate) {
      const start = karachiStartOfDay(params.startDate);
      if (start) refundDate.gte = start;
    }
    if (params.endDate) {
      const end = karachiEndOfDay(params.endDate);
      if (end) refundDate.lte = end;
    }

    const rows = await prisma.refund.findMany({
      where: {
        ...(params.bookingId ? { bookingId: params.bookingId } : {}),
        ...(Object.keys(refundDate).length ? { refundDate } : {}),
        booking: {
          isDeleted: false,
          hall: { ownerId: getEffectiveOwnerId(user) },
        },
      },
      include: {
        booking: {
          include: { hall: { select: { name: true } } },
        },
      },
      orderBy: [{ refundDate: "desc" }, { createdAt: "desc" }],
    });

    const refunds: RefundRecordRow[] = rows.map((row) => ({
      ...toRefundRecord(row),
      bookingNumber: row.booking.bookingNumber,
      customerName: row.booking.customerName,
      customerPhone: row.booking.customerPhone,
      eventDate: row.booking.eventDate,
      totalBookingAmount: Number(row.booking.totalAmount),
      totalReceived: Number(row.booking.advanceAmount),
      hallName: row.booking.hall.name,
    }));

    const totalRefundedCompleted = refunds
      .filter((row) => row.status === "COMPLETED")
      .reduce((acc, row) => acc + row.amount, 0);
    const totalRefundedPending = refunds
      .filter((row) => row.status === "PENDING")
      .reduce((acc, row) => acc + row.amount, 0);

    return {
      refunds,
      totals: {
        totalRefundedCompleted,
        totalRefundedPending,
        refundsCount: refunds.length,
      },
    };
  }
}

export const refundService = new RefundService();

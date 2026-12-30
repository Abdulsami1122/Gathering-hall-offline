import { prisma } from "../config/prisma.js";
import { BookingStatus, PaymentStatus } from "../types/prisma.js";
import { AuthPayload } from "../types/user.types.js";
import { computeBookingFinancials } from "../utils/financials.js";
import {
  getKarachiDateParts,
  getKarachiDateString,
  getKarachiYearMonth,
  karachiEndOfDay,
  karachiStartOfDay,
} from "../utils/karachiDate.js";
import { getEffectiveOwnerId } from "../utils/permissions.js";
import { getEventTypeLabelsByBookingIds } from "../utils/eventTypes.js";
import { refundService } from "./refund.service.js";

type ReportDateRange = { startDate?: string; endDate?: string };

function getReportDateTimeFilter(dateRange?: ReportDateRange): { gte?: Date; lte?: Date } {
  const start = dateRange?.startDate ? karachiStartOfDay(dateRange.startDate) : undefined;
  const end = dateRange?.endDate ? karachiEndOfDay(dateRange.endDate) : undefined;
  return {
    ...(start ? { gte: start } : {}),
    ...(end ? { lte: end } : {}),
  };
}

export class ReportService {
  async getOverview(user: AuthPayload, dateRange?: { startDate?: string; endDate?: string }) {
    const karachiNow = getKarachiDateParts();
    const today = karachiNow.dateStr;
    const currentMonthPrefix = karachiNow.yearMonth; // "YYYY-MM" in Asia/Karachi
    const hasDateFilter = Boolean(dateRange?.startDate || dateRange?.endDate);
    const eventDateFilter: any = hasDateFilter
      ? {
          ...(dateRange?.startDate ? { gte: dateRange.startDate } : {}),
          ...(dateRange?.endDate ? { lte: dateRange.endDate } : {}),
        }
      : undefined;

    {
      // Hall Owner / authorized Staff dashboard overview (scoped to the owner's data)
      const ownerId = getEffectiveOwnerId(user);
      const baseBookingWhere: any = {
        hall: { ownerId },
        isDeleted: false,
        ...(eventDateFilter ? { eventDate: eventDateFilter } : {}),
      };

      const [
        myHallsCount,
        totalBookings,
        confirmedBookings,
        holdBookings,
        todayBookings,
        upcomingBookings,
      ] = await Promise.all([
        prisma.hall.count({ where: { ownerId } }),
        prisma.booking.count({ where: baseBookingWhere }),
        prisma.booking.count({ where: { ...baseBookingWhere, status: BookingStatus.CONFIRMED } }),
        prisma.booking.count({ where: { ...baseBookingWhere, status: BookingStatus.HOLD } }),
        prisma.booking.count({
          where: {
            hall: { ownerId },
            eventDate: eventDateFilter || today,
            status: { in: ["HOLD", "CONFIRMED"] },
            isDeleted: false,
          },
        }),
        prisma.booking.count({
          where: {
            hall: { ownerId },
            eventDate: eventDateFilter || { gte: today },
            status: { in: ["HOLD", "CONFIRMED"] },
            isDeleted: false,
          },
        }),
      ]);

      const ownerBookings = await prisma.booking.findMany({
        where: {
          ...baseBookingWhere,
          status: { in: [BookingStatus.CONFIRMED, BookingStatus.HOLD, BookingStatus.CANCELLED] },
        },
        select: {
          id: true,
          totalAmount: true,
          advanceAmount: true,
          waivedAmount: true,
          remainingAmount: true,
          status: true,
          eventDate: true,
          payments: {
            where: { status: PaymentStatus.COMPLETED },
            select: { amount: true, status: true, paymentDate: true },
          },
        },
      });

      const bookingIds = ownerBookings.map((b) => b.id);
      const refundsMap = await refundService.getRefundsByBookingIds(bookingIds);

      let totalGrossRevenue = 0;
      let totalWaived = 0;
      let totalRevenue = 0;
      let advanceReceived = 0;
      let remainingPayments = 0;
      let totalRefunded = 0;
      let pendingRefundAmount = 0;

      for (const b of ownerBookings) {
        const refunds = refundsMap[b.id] || [];
        const fin = computeBookingFinancials({ ...b, refunds });
        // Preserved payments & refunds apply across all bookings (including cancelled retained amounts)
        advanceReceived += fin.totalPaid;
        totalRefunded += fin.totalRefunded;
        pendingRefundAmount += fin.pendingRefundAmount;

        // Gross/Waived/Remaining receivables apply to active bookings only
        if (b.status === BookingStatus.CONFIRMED || b.status === BookingStatus.HOLD) {
          totalGrossRevenue += fin.totalBookingAmount;
          totalWaived += fin.waivedAmount;
          totalRevenue += fin.netAgreedRevenue;
          remainingPayments += fin.remainingBalance;
        }
      }

      const netIncome = Math.max(0, advanceReceived - totalRefunded);

      // Current month's cash income strictly uses actual Payment.paymentDate minus COMPLETED refunds in Asia/Karachi
      const [monthlyPayments, ownerRefundsRes] = await Promise.all([
        prisma.payment.findMany({
          where: {
            status: PaymentStatus.COMPLETED,
            booking: {
              hall: { ownerId },
              isDeleted: false,
              status: { in: [BookingStatus.CONFIRMED, BookingStatus.HOLD, BookingStatus.CANCELLED] },
            },
          },
          select: { amount: true, paymentDate: true },
        }),
        refundService.getAllRefunds({}, user),
      ]);

      const monthlyGrossReceived = monthlyPayments.reduce((acc, p) => {
        return getKarachiYearMonth(new Date(p.paymentDate)) === currentMonthPrefix
          ? acc + Number(p.amount || 0)
          : acc;
      }, 0);
      const monthlyRefunded = (ownerRefundsRes?.refunds || [])
        .filter((r) => r.status === "COMPLETED" && getKarachiYearMonth(new Date(r.refundDate)) === currentMonthPrefix)
        .reduce((acc, r) => acc + Number(r.amount || 0), 0);
      const monthlyIncome = Math.max(0, monthlyGrossReceived - monthlyRefunded);

      // Cash collected & refunded strictly by Payment Date / Refund Date within selected date range (Asia/Karachi)
      const normStart = dateRange?.startDate?.trim().slice(0, 10);
      const normEnd = dateRange?.endDate?.trim().slice(0, 10);
      const isDateInSelectedRange = (dateStr: string) => {
        if (!hasDateFilter) return true;
        if (normStart && dateStr < normStart) return false;
        if (normEnd && dateStr > normEnd) return false;
        return true;
      };

      let periodGrossReceived = 0;
      let periodPaymentsCount = 0;
      for (const p of monthlyPayments) {
        const pDate = getKarachiDateString(new Date(p.paymentDate));
        if (isDateInSelectedRange(pDate)) {
          periodGrossReceived += Number(p.amount || 0);
          periodPaymentsCount += 1;
        }
      }

      let periodRefunded = 0;
      let periodRefundsCount = 0;
      for (const r of ownerRefundsRes?.refunds || []) {
        if (r.status === "COMPLETED") {
          const rDate = getKarachiDateString(new Date(r.refundDate));
          if (isDateInSelectedRange(rDate)) {
            periodRefunded += Number(r.amount || 0);
            periodRefundsCount += 1;
          }
        }
      }

      const cashActivity = {
        grossReceived: periodGrossReceived,
        refunded: periodRefunded,
        netCashReceived: Math.max(0, periodGrossReceived - periodRefunded),
        paymentsCount: periodPaymentsCount,
        refundsCount: periodRefundsCount,
      };

      // Bookings created within selected date range (strictly by Booking.createdAt in Asia/Karachi)
      const createdAtStart = dateRange?.startDate ? karachiStartOfDay(dateRange.startDate) : undefined;
      const createdAtEnd = dateRange?.endDate ? karachiEndOfDay(dateRange.endDate) : undefined;
      const createdAtFilter: any =
        createdAtStart || createdAtEnd
          ? {
              ...(createdAtStart ? { gte: createdAtStart } : {}),
              ...(createdAtEnd ? { lte: createdAtEnd } : {}),
            }
          : undefined;

      const createdBookingsRows = await prisma.booking.findMany({
        where: {
          hall: { ownerId },
          isDeleted: false,
          status: { in: [BookingStatus.CONFIRMED, BookingStatus.HOLD, BookingStatus.CANCELLED] },
          ...(createdAtFilter ? { createdAt: createdAtFilter } : {}),
        },
        orderBy: { createdAt: "desc" },
        include: {
          hall: { select: { name: true } },
          payments: {
            where: { status: PaymentStatus.COMPLETED },
            select: { amount: true, status: true, paymentDate: true },
          },
        },
      });

      const createdBookingIds = createdBookingsRows.map((b) => b.id);
      const createdRefundsMap = await refundService.getRefundsByBookingIds(createdBookingIds);

      let createdGrossRevenue = 0;
      let createdPaid = 0;
      let createdWaived = 0;
      let createdRemaining = 0;
      let createdRefunded = 0;
      let createdConfirmedCount = 0;
      let createdHoldCount = 0;
      const mappedCreatedBookings: any[] = [];

      for (const b of createdBookingsRows) {
        const refunds = createdRefundsMap[b.id] || [];
        const fin = computeBookingFinancials({ ...b, refunds });
        createdPaid += fin.totalPaid;
        createdRefunded += fin.totalRefunded;
        if (b.status === BookingStatus.CONFIRMED) createdConfirmedCount += 1;
        if (b.status === BookingStatus.HOLD) createdHoldCount += 1;
        if (b.status === BookingStatus.CONFIRMED || b.status === BookingStatus.HOLD) {
          createdGrossRevenue += fin.totalBookingAmount;
          createdWaived += fin.waivedAmount;
          createdRemaining += fin.remainingBalance;
        }
        if (mappedCreatedBookings.length < 15) {
          mappedCreatedBookings.push({
            id: b.id,
            bookingNumber: b.bookingNumber,
            customerName: b.customerName,
            eventDate: b.eventDate,
            eventType: b.eventType,
            notes: b.notes,
            status: b.status,
            totalAmount: fin.totalBookingAmount,
            totalPaid: fin.totalPaid,
            advanceAmount: fin.totalPaid,
            waivedAmount: fin.waivedAmount,
            remainingAmount: fin.remainingBalance,
            createdAt: b.createdAt,
            hall: b.hall,
          });
        }
      }

      const createdActivity = {
        totalBookings: createdBookingsRows.length,
        confirmedBookings: createdConfirmedCount,
        holdBookings: createdHoldCount,
        totalBookingAmount: createdGrossRevenue,
        amountCollected: createdPaid,
        waivedAmount: createdWaived,
        remainingBalance: createdRemaining,
        totalRefunded: createdRefunded,
        netIncome: Math.max(0, createdPaid - createdRefunded),
        bookings: mappedCreatedBookings,
      };

      const monthlyChart = await this.getMonthlyRevenueChart(user, dateRange);

      const recentBookings = await prisma.booking.findMany({
        where: baseBookingWhere,
        take: hasDateFilter ? 10 : 5,
        orderBy: { createdAt: "desc" },
        include: { hall: { select: { name: true } } },
      });

      const upcomingEventsRaw = await prisma.booking.findMany({
        where: {
          hall: { ownerId },
          eventDate: eventDateFilter || { gte: today },
          status: { in: [BookingStatus.HOLD, BookingStatus.CONFIRMED] },
          isDeleted: false,
        },
        take: hasDateFilter ? 15 : 5,
        orderBy: { eventDate: "asc" },
        include: { hall: { select: { name: true } } },
      });

      const overviewBookingIds = Array.from(
        new Set([
          ...mappedCreatedBookings.map((b) => b.id),
          ...recentBookings.map((b) => b.id),
          ...upcomingEventsRaw.map((b) => b.id),
        ])
      );
      const eventTypeLabelMap = await getEventTypeLabelsByBookingIds(overviewBookingIds);

      for (const cb of mappedCreatedBookings) {
        cb.eventType = (eventTypeLabelMap[cb.id] || cb.eventType) as any;
      }

      const upcomingEvents = upcomingEventsRaw.map((b) => ({
        ...b,
        eventType: eventTypeLabelMap[b.id] || b.eventType,
      }));

      const recentBookingsWithTypes = recentBookings.map((b) => ({
        ...b,
        eventType: eventTypeLabelMap[b.id] || b.eventType,
      }));

      return {
        role: "HALL_OWNER",
        myHallsCount,
        totalBookings,
        confirmedBookings,
        holdBookings,
        todayBookings,
        upcomingBookings,
        totalGrossRevenue,
        totalWaived,
        totalRevenue,
        advanceReceived,
        totalRefunded,
        pendingRefundAmount,
        netIncome,
        remainingPayments,
        monthlyIncome,
        cashActivity,
        createdActivity,
        monthlyChart,
        recentBookings: recentBookingsWithTypes,
        upcomingEvents,
      };
    }
  }

  async getMonthlyRevenueChart(
    user: AuthPayload,
    dateRange?: { startDate?: string; endDate?: string }
  ) {
    const ownerId = getEffectiveOwnerId(user);
    const months: { label: string; displayLabel: string; yearMonth: string; isSelected: boolean }[] = [];
    const anchorInput = dateRange?.endDate || dateRange?.startDate;
    let anchorYear: number;
    let anchorMonthZero: number;

    if (anchorInput && /^\d{4}-\d{2}/.test(anchorInput)) {
      const [yStr, mStr] = anchorInput.split("-");
      anchorYear = Number(yStr);
      anchorMonthZero = Number(mStr) - 1;
    } else {
      const karachiParts = getKarachiDateParts();
      anchorYear = karachiParts.year;
      anchorMonthZero = karachiParts.month - 1;
    }

    const currentYearMonth = getKarachiYearMonth();
    const startMonthPrefix = dateRange?.startDate ? dateRange.startDate.slice(0, 7) : currentYearMonth;
    const endMonthPrefix = dateRange?.endDate ? dateRange.endDate.slice(0, 7) : startMonthPrefix;

    for (let i = 5; i >= 0; i--) {
      const d = new Date(anchorYear, anchorMonthZero - i, 1);
      const label = d.toLocaleString("en-US", { month: "short" });
      const shortYear = String(d.getFullYear()).slice(-2);
      const yearMonth = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      const isSelected = Boolean(
        startMonthPrefix &&
          endMonthPrefix &&
          yearMonth >= startMonthPrefix &&
          yearMonth <= endMonthPrefix
      );
      const displayLabel = d.getMonth() === 0 || isSelected || i === 0 ? `${label} '${shortYear}` : label;
      months.push({ label, displayLabel, yearMonth, isSelected });
    }

    // Monthly income charts calculate ACTUAL received payments minus COMPLETED refunds (by date in Asia/Karachi)
    const paymentWhere: any = {
      status: PaymentStatus.COMPLETED,
      booking: {
        isDeleted: false,
        status: { in: [BookingStatus.CONFIRMED, BookingStatus.HOLD, BookingStatus.CANCELLED] },
        hall: { ownerId },
      },
    };
    const paymentDateFilter = getReportDateTimeFilter(dateRange);
    if (Object.keys(paymentDateFilter).length > 0) {
      paymentWhere.paymentDate = paymentDateFilter;
    }

    const [payments, completedRefunds] = await Promise.all([
      prisma.payment.findMany({
        where: paymentWhere,
        select: {
          bookingId: true,
          amount: true,
          paymentDate: true,
        },
      }),
      refundService.getAllRefunds(dateRange || {}, user),
    ]);

    const onlyCompletedRefunds = (completedRefunds?.refunds || []).filter(
      (r) => r.status === "COMPLETED"
    );

    return months.map((m) => {
      const monthPayments = payments.filter((p) => {
        const ym = getKarachiYearMonth(new Date(p.paymentDate));
        return ym === m.yearMonth;
      });
      const monthRefunds = onlyCompletedRefunds.filter((r) => {
        const ym = getKarachiYearMonth(new Date(r.refundDate));
        return ym === m.yearMonth;
      });
      const grossReceived = monthPayments.reduce((acc, p) => acc + Number(p.amount || 0), 0);
      const refundedAmt = monthRefunds.reduce((acc, r) => acc + Number(r.amount || 0), 0);
      const revenue = Math.max(0, grossReceived - refundedAmt);
      const uniqueBookingIds = new Set(monthPayments.map((p) => p.bookingId));
      return {
        month: m.displayLabel,
        shortMonth: m.label,
        yearMonth: m.yearMonth,
        revenue,
        grossReceived,
        refundedAmount: refundedAmt,
        bookings: uniqueBookingIds.size,
        bookingsCount: uniqueBookingIds.size,
        paymentsCount: monthPayments.length,
        isSelected: m.isSelected,
      };
    });
  }

  async getHallIncomeReport(user: AuthPayload, dateRange?: { startDate?: string; endDate?: string }) {
    const ownerId = getEffectiveOwnerId(user);
    const where = { ownerId };

    const bookingWhere: any = {
      status: { in: [BookingStatus.CONFIRMED, BookingStatus.HOLD, BookingStatus.CANCELLED] },
      isDeleted: false,
    };
    if (dateRange?.startDate || dateRange?.endDate) {
      bookingWhere.eventDate = {
        ...(dateRange.startDate ? { gte: dateRange.startDate } : {}),
        ...(dateRange.endDate ? { lte: dateRange.endDate } : {}),
      };
    }

    const paymentDateFilter = getReportDateTimeFilter(dateRange);
    const halls = await prisma.hall.findMany({
      where,
      include: {
        bookings: {
          where: bookingWhere,
          select: {
            id: true,
            totalAmount: true,
            advanceAmount: true,
            waivedAmount: true,
            remainingAmount: true,
            status: true,
            payments: {
              where: { status: PaymentStatus.COMPLETED },
              select: { amount: true, status: true },
            },
          },
        },
      },
    });

    const allBookingIds = halls.flatMap((h) => h.bookings.map((b) => b.id));
    const [refundsMap, payments, completedRefunds] = await Promise.all([
      refundService.getRefundsByBookingIds(allBookingIds),
      prisma.payment.findMany({
        where: {
          ...(Object.keys(paymentDateFilter).length ? { paymentDate: paymentDateFilter } : {}),
          status: PaymentStatus.COMPLETED,
          booking: {
            isDeleted: false,
            status: { in: [BookingStatus.CONFIRMED, BookingStatus.HOLD, BookingStatus.CANCELLED] },
            hall: { ownerId },
          },
        },
        select: { amount: true, booking: { select: { hallId: true } } },
      }),
      prisma.refund.findMany({
        where: {
          ...(Object.keys(paymentDateFilter).length ? { refundDate: paymentDateFilter } : {}),
          status: "COMPLETED",
          booking: {
            isDeleted: false,
            status: { in: [BookingStatus.CONFIRMED, BookingStatus.HOLD, BookingStatus.CANCELLED] },
            hall: { ownerId },
          },
        },
        select: { amount: true, booking: { select: { hallId: true } } },
      }),
    ]);

    const collectedByHall = new Map<string, number>();
    for (const payment of payments) {
      const hallId = payment.booking.hallId;
      collectedByHall.set(hallId, (collectedByHall.get(hallId) || 0) + Number(payment.amount));
    }

    const refundedByHall = new Map<string, number>();
    for (const refund of completedRefunds) {
      const hallId = refund.booking.hallId;
      refundedByHall.set(hallId, (refundedByHall.get(hallId) || 0) + Number(refund.amount));
    }

    return halls.map((h) => {
      let grossRevenue = 0;
      let totalWaived = 0;
      let revenue = 0;
      let pending = 0;
      const collected = collectedByHall.get(h.id) || 0;
      const totalRefunded = refundedByHall.get(h.id) || 0;
      for (const b of h.bookings) {
        const fin = computeBookingFinancials({ ...b, refunds: refundsMap[b.id] || [] });
        if (b.status === BookingStatus.CONFIRMED || b.status === BookingStatus.HOLD) {
          grossRevenue += fin.totalBookingAmount;
          totalWaived += fin.waivedAmount;
          revenue += fin.netAgreedRevenue;
          pending += fin.remainingBalance;
        }
      }
      const netIncome = Math.max(0, collected - totalRefunded);
      const activeBookings = h.bookings.filter(
        (b) => b.status === BookingStatus.CONFIRMED || b.status === BookingStatus.HOLD
      );
      return {
        hallId: h.id,
        hallName: h.name,
        city: h.city,
        totalBookings: activeBookings.length,
        confirmedBookings: activeBookings.filter((b) => b.status === BookingStatus.CONFIRMED).length,
        grossRevenue,
        totalWaived,
        totalRevenue: revenue,
        netAgreedRevenue: revenue,
        totalCollected: collected,
        collectedPayments: collected,
        totalRefunded,
        netIncome,
        pendingBalance: pending,
        remainingReceivable: pending,
      };
    });
  }

  /**
   * Monthly & Yearly Cashflow Reports strictly calculated by actual Payment.paymentDate
   * and completed Refund.refundDate in Asia/Karachi timezone.
   */
  async getPaymentDateSummaries(
    user: AuthPayload,
    dateRange?: { startDate?: string; endDate?: string }
  ) {
    const ownerFilter = { hall: { ownerId: getEffectiveOwnerId(user) } };
    const paymentDateFilter = getReportDateTimeFilter(dateRange);

    const [payments, refundsRes] = await Promise.all([
      prisma.payment.findMany({
        where: {
          ...(Object.keys(paymentDateFilter).length ? { paymentDate: paymentDateFilter } : {}),
          status: PaymentStatus.COMPLETED,
          booking: {
            isDeleted: false,
            status: { in: [BookingStatus.CONFIRMED, BookingStatus.HOLD, BookingStatus.CANCELLED] },
            ...ownerFilter,
          },
        },
        select: { amount: true, paymentDate: true },
      }),
      refundService.getAllRefunds(dateRange || {}, user),
    ]);

    const completedRefunds = (refundsRes?.refunds || []).filter((r) => r.status === "COMPLETED");

    const monthlyMap: Record<
      string,
      { period: string; received: number; refunded: number; netIncome: number; paymentsCount: number; refundsCount: number }
    > = {};
    const yearlyMap: Record<
      string,
      { period: string; received: number; refunded: number; netIncome: number; paymentsCount: number; refundsCount: number }
    > = {};

    for (const p of payments) {
      const ym = getKarachiYearMonth(new Date(p.paymentDate));
      const yr = ym.slice(0, 4);
      const amt = Number(p.amount || 0);

      if (!monthlyMap[ym]) {
        monthlyMap[ym] = { period: ym, received: 0, refunded: 0, netIncome: 0, paymentsCount: 0, refundsCount: 0 };
      }
      monthlyMap[ym].received += amt;
      monthlyMap[ym].paymentsCount += 1;

      if (!yearlyMap[yr]) {
        yearlyMap[yr] = { period: yr, received: 0, refunded: 0, netIncome: 0, paymentsCount: 0, refundsCount: 0 };
      }
      yearlyMap[yr].received += amt;
      yearlyMap[yr].paymentsCount += 1;
    }

    for (const r of completedRefunds) {
      const ym = getKarachiYearMonth(new Date(r.refundDate));
      const yr = ym.slice(0, 4);
      const amt = Number(r.amount || 0);

      if (!monthlyMap[ym]) {
        monthlyMap[ym] = { period: ym, received: 0, refunded: 0, netIncome: 0, paymentsCount: 0, refundsCount: 0 };
      }
      monthlyMap[ym].refunded += amt;
      monthlyMap[ym].refundsCount += 1;

      if (!yearlyMap[yr]) {
        yearlyMap[yr] = { period: yr, received: 0, refunded: 0, netIncome: 0, paymentsCount: 0, refundsCount: 0 };
      }
      yearlyMap[yr].refunded += amt;
      yearlyMap[yr].refundsCount += 1;
    }

    const finalize = (arr: typeof monthlyMap) =>
      Object.values(arr)
        .map((row) => ({ ...row, netIncome: Math.max(0, row.received - row.refunded) }))
        .sort((a, b) => b.period.localeCompare(a.period));

    return {
      monthlySummary: finalize(monthlyMap).slice(0, 12),
      yearlySummary: finalize(yearlyMap),
    };
  }
}

export const reportService = new ReportService();

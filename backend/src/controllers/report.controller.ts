import { Request, Response, NextFunction } from "express";
import { reportService } from "../services/report.service.js";
import { apiSuccess, apiError } from "../utils/apiResponse.js";

export class ReportController {
  async getOverview(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) {
        apiError(res, "Authentication required", 401);
        return;
      }
      const startDate = req.query.startDate as string | undefined;
      const endDate = req.query.endDate as string | undefined;
      const data = await reportService.getOverview(req.user, { startDate, endDate });
      apiSuccess(res, data);
    } catch (err: unknown) {
      next(err);
    }
  }

  async getHallIncome(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (!req.user) {
        apiError(res, "Authentication required", 401);
        return;
      }
      const startDate = req.query.startDate as string | undefined;
      const endDate = req.query.endDate as string | undefined;
      const dateRange = { startDate, endDate };
      const activity = await reportService.getPaymentDateActivity(req.user, dateRange);
      const [data, summaries, monthlyChart] = await Promise.all([
        reportService.getHallIncomeReport(req.user, dateRange, activity),
        reportService.getPaymentDateSummaries(activity),
        reportService.getMonthlyRevenueChart(req.user, dateRange, activity),
      ]);
      apiSuccess(res, {
        halls: data,
        reports: data,
        monthlySummary: summaries.monthlySummary,
        yearlySummary: summaries.yearlySummary,
        cashflowTotals: summaries.cashflowTotals,
        monthlyChart,
      });
    } catch (err: unknown) {
      next(err);
    }
  }
}

export const reportController = new ReportController();

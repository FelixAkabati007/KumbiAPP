"use client";

import { useState, useEffect, useMemo, useCallback } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  ArrowLeft,
  BarChart3,
  TrendingUp,
  DollarSign,
  ShoppingCart,
  Calendar,
  Download,
  RotateCcw,
  ShieldCheck,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { LogoDisplay } from "@/components/logo-display";
import type { SalesData, OrderItem, RefundRequest } from "@/lib/types";
import { useAuth } from "@/components/auth-provider";
import { RoleGuard } from "@/components/role-guard";
import { useSettings } from "@/components/settings-provider";
import { calculateTaxes } from "@/lib/tax-calc";
import { downloadExcelWorkbook } from "@/lib/excel-export";
import { classifyRefundDepartment } from "@/lib/refund-scope";

function getPropertyDateBoundaries() {
  const todayIso = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Accra",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const startOfToday = new Date(`${todayIso}T00:00:00.000Z`);
  const dayOfWeek = startOfToday.getUTCDay();
  const startOfWeek = new Date(startOfToday.getTime() - dayOfWeek * 86_400_000);
  const [year, month] = todayIso.split("-");
  const startOfMonth = new Date(`${year}-${month}-01T00:00:00.000Z`);
  return { startOfToday, startOfWeek, startOfMonth };
}

const SalesCharts = dynamic(() => import("@/components/reports/sales-charts"), {
  loading: () => (
    <div className="h-[300px] w-full animate-pulse bg-muted/20 rounded-xl mb-6" />
  ),
  ssr: false,
});

interface RawRefund {
  id: string;
  orderid: string;
  ordernumber: string;
  customername: string;
  originalamount: string | number;
  refundamount: string | number;
  paymentmethod: string;
  reason: string;
  authorizedby: string;
  status: string;
  requestedat: string;
  additionalnotes?: string;
  requestedby?: string;
  approvedby?: string;
  approvedat?: string;
  completedat?: string;
  refundmethod?: string;
  transactionid?: string;
}

interface Transaction {
  id: string;
  transaction_id: string;
  amount: string | number;
  created_at: string;
  items: OrderItem[];
  payment_method: string;
  metadata?: {
    orderNumber?: string;
    receiptNumber?: string;
    orderId?: string;
    orderType?: string;
    tableNumber?: string;
    customerName?: string;
    guestName?: string;
    businessUnit?: string;
    category?: string;
  };
  customer_id?: string;
}

function ReportsPage() {
  const { user } = useAuth();
  const { settings: appSettings } = useSettings();
  const scopedSource =
    user?.role === "hotelManager"
      ? "hotel"
      : user?.role === "restaurantManager"
        ? "restaurant"
        : null;
  const [data, setData] = useState<SalesData[]>([]);
  const [refunds, setRefunds] = useState<RefundRequest[]>([]);
  const [dateFilter, setDateFilter] = useState<string>("today");
  const [sourceFilter, setSourceFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");

  const loadData = useCallback(async () => {
    try {
      const activeSource = scopedSource ?? sourceFilter;
      const [txRes, refRes] = await Promise.all([
        fetch(`/api/reports/sales${activeSource !== "all" ? `?source=${activeSource}` : ""}`),
        fetch("/api/refunds"),
      ]);

      const reportPayload = await txRes.json();
      const transactions = Array.isArray(reportPayload) ? reportPayload : reportPayload.rows;
      const refundsData = await refRes.json();

      if (Array.isArray(refundsData)) {
        setRefunds(
          refundsData.map((r: RawRefund) => ({
            id: r.id,
            orderId: r.orderid,
            orderNumber: r.ordernumber,
            customerName: r.customername,
            originalAmount:
              typeof r.originalamount === "string"
                ? Number.parseFloat(r.originalamount)
                : r.originalamount,
            refundAmount:
              typeof r.refundamount === "string"
                ? Number.parseFloat(r.refundamount)
                : r.refundamount,
            paymentMethod: r.paymentmethod,
            reason: r.reason,
            authorizedBy: r.authorizedby,
            additionalNotes: r.additionalnotes,
            status: r.status as RefundRequest["status"],
            requestedBy: r.requestedby || "",
            requestedAt: new Date(r.requestedat),
            approvedBy: r.approvedby,
            approvedAt: r.approvedat ? new Date(r.approvedat) : undefined,
            completedAt: r.completedat ? new Date(r.completedat) : undefined,
            refundMethod: r.refundmethod,
            transactionId: r.transactionid,
          })) as RefundRequest[]
        );
      }

      let serverSales: SalesData[] = [];
      if (Array.isArray(transactions)) {
        serverSales = transactions.map((tx: Transaction & {
          orderNumber?: string;
          orderType?: string;
          paymentMethod?: string;
          customerName?: string;
          date?: string;
          total?: number;
        }) => {
          const metadata = tx.metadata ?? {};
          const rawTotal = tx.total ?? tx.amount;
          return {
          id: tx.id,
          orderNumber: tx.orderNumber || metadata.receiptNumber || metadata.orderNumber || tx.transaction_id || tx.id,
          orderId: metadata.orderId,
          date: tx.date || tx.created_at,
          items: Array.isArray(tx.items)
            ? tx.items.map((rawItem, index: number) => {
                const item = rawItem as unknown as Record<string, unknown>;
                const quantity = Number(item.quantity) || 1;
                const rawCategory = String(item.category ?? metadata.category ?? "sides");
                const category = (["ghanaian", "continental", "beverages", "desserts", "sides"] as const).includes(rawCategory as "ghanaian" | "continental" | "beverages" | "desserts" | "sides")
                  ? rawCategory as OrderItem["category"]
                  : "sides";
                return {
                  ...rawItem,
                  id: String(item.id ?? `${tx.id}-item-${index}`),
                  name: String(item.name ?? item.description ?? "Uncategorized item"),
                  category,
                  quantity,
                  price: Number(item.price ?? item.total_amount ?? item.total ?? 0) / quantity,
                  description: String(item.description ?? item.name ?? ""),
                  inStock: item.inStock !== false,
                };
              })
            : [],
          total: typeof rawTotal === "string" ? Number.parseFloat(rawTotal) : Number(rawTotal) || 0,
          orderType: tx.orderType || metadata.orderType || "dine-in",
          tableNumber: metadata.tableNumber,
          customerName: tx.customerName || metadata.guestName || metadata.customerName || tx.customer_id,
          paymentMethod: tx.paymentMethod || tx.payment_method || "unknown",
        };
        });
      }

      // Sort by date descending
      serverSales.sort(
        (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
      );

      // Deduplication is performed by the canonical SQL read model.
      setData(serverSales);
    } catch (error) {
      console.error("Failed to load data:", error);
      setData([]);
    }
  }, [scopedSource, sourceFilter]);

  useEffect(() => {
    if (scopedSource && sourceFilter !== scopedSource) {
      setSourceFilter(scopedSource);
    }
  }, [scopedSource, sourceFilter]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const filteredData = useMemo(() => {
    let filtered = [...data];

    const { startOfToday, startOfWeek, startOfMonth } = getPropertyDateBoundaries();

    filtered = filtered.filter((item) => {
      const itemDate = new Date(item.date);
      switch (dateFilter) {
        case "today":
          return itemDate >= startOfToday;
        case "week":
          return itemDate >= startOfWeek;
        case "month":
          return itemDate >= startOfMonth;
        default:
          return true;
      }
    });

    // Apply search filter
    if (searchQuery.trim()) {
      const query = searchQuery.toLowerCase();
      filtered = filtered.filter(
        (item) =>
          item.orderNumber.toLowerCase().includes(query) ||
          item.customerName?.toLowerCase().includes(query) ||
          item.items.some((orderItem) =>
            orderItem.name.toLowerCase().includes(query)
          )
      );
    }

    return filtered;
  }, [data, dateFilter, searchQuery]);

  const analytics = useMemo(() => {
    const totalRevenue = filteredData.reduce(
      (sum, item) => sum + item.total,
      0
    );
    const totalOrders = filteredData.length;
    const averageOrderValue = totalOrders > 0 ? totalRevenue / totalOrders : 0;

    // Refund analytics filtered by the same date, source, and search criteria
    const { startOfToday, startOfWeek, startOfMonth } = getPropertyDateBoundaries();
    const queryLower = searchQuery.trim().toLowerCase();

    const approvedRefunds = refunds.filter((r) => {
      if (r.status !== "approved" && r.status !== "completed") return false;
      const refundDate = new Date(r.completedAt ?? r.requestedAt);
      switch (dateFilter) {
        case "today":
          if (refundDate < startOfToday) return false;
          break;
        case "week":
          if (refundDate < startOfWeek) return false;
          break;
        case "month":
          if (refundDate < startOfMonth) return false;
          break;
        default:
          break;
      }
      if (sourceFilter !== "all") {
        const inferredSource = classifyRefundDepartment({
          orderNumber: r.orderNumber,
          transactionId: r.transactionId,
          additionalNotes: r.additionalNotes,
        });
        if (inferredSource !== sourceFilter) return false;
      }
      if (queryLower) {
        const hay = `${r.orderNumber || ""} ${r.customerName || ""}`.toLowerCase();
        if (!hay.includes(queryLower)) return false;
      }
      return true;
    });
    const totalRefunded = approvedRefunds.reduce(
      (sum, r) => sum + r.refundAmount,
      0
    );
    const refundCount = approvedRefunds.length;

    // Category breakdown (with payment/channel fallback for non-itemized hotel/event/gym settlements)
    const categoryBreakdown: Record<
      string,
      { count: number; revenue: number }
    > = {};
    filteredData.forEach((order) => {
      if (order.items.length === 0) {
        const channelKey = order.paymentMethod
          ? `${order.orderType || "service"} · ${order.paymentMethod}`
          : order.orderType || "hotel";
        if (!categoryBreakdown[channelKey]) {
          categoryBreakdown[channelKey] = { count: 0, revenue: 0 };
        }
        categoryBreakdown[channelKey].count += 1;
        categoryBreakdown[channelKey].revenue += order.total;
        return;
      }
      order.items.forEach((item) => {
        if (!categoryBreakdown[item.category]) {
          categoryBreakdown[item.category] = { count: 0, revenue: 0 };
        }
        categoryBreakdown[item.category].count += item.quantity;
        categoryBreakdown[item.category].revenue += item.price * item.quantity;
      });
    });

    // Top selling items (falls back to top hotel/service settlements when no line items exist)
    const itemSales: Record<
      string,
      { name: string; quantity: number; revenue: number; isRental: boolean }
    > = {};
    filteredData.forEach((order) => {
      if (order.items.length === 0) {
        const label = order.customerName
          ? `${order.orderNumber} (${order.customerName})`
          : order.orderNumber;
        itemSales[order.id] = {
          name: label,
          quantity: 1,
          revenue: order.total,
          isRental: order.orderType === "hotel" || order.orderType === "event",
        };
        return;
      }
      order.items.forEach((item) => {
        const isRental =
          order.orderType === "event" ||
          /venue|hire|rental|rent|sound system|premises|chair/i.test(item.name);
        if (!itemSales[item.id]) {
          itemSales[item.id] = { name: item.name, quantity: 0, revenue: 0, isRental };
        }
        itemSales[item.id].isRental ||= isRental;
        itemSales[item.id].quantity += item.quantity;
        itemSales[item.id].revenue += item.price * item.quantity;
      });
    });

    const topItems = Object.values(itemSales)
      .sort((a, b) => b.revenue - a.revenue || b.quantity - a.quantity)
      .slice(0, 5);

    // Payment method breakdown
    const paymentMethods: Record<string, number> = {};
    filteredData.forEach((order) => {
      paymentMethods[order.paymentMethod] =
        (paymentMethods[order.paymentMethod] || 0) + 1;
    });

    // Statutory GRA Tax & Levies aggregation
    const netRevenue = Math.max(0, totalRevenue - totalRefunded);
    const taxSummary = calculateTaxes(netRevenue, appSettings.system.taxConfiguration, "pos");

    return {
      totalRevenue,
      netRevenue,
      totalOrders,
      averageOrderValue,
      totalRefunded,
      refundCount,
      categoryBreakdown,
      topItems,
      paymentMethods,
      taxSummary,
    };
  }, [filteredData, refunds, dateFilter, sourceFilter, searchQuery, appSettings.system.taxConfiguration]);

  const getCategoryColor = (category: string) => {
    switch (category) {
      case "ghanaian":
        return "bg-red-100 text-red-800 border-red-200 dark:bg-red-900/20 dark:text-red-300 dark:border-red-700";
      case "continental":
        return "bg-blue-100 text-blue-800 border-blue-200 dark:bg-blue-900/20 dark:text-blue-300 dark:border-blue-700";
      case "beverages":
        return "bg-cyan-100 text-cyan-800 border-cyan-200 dark:bg-cyan-900/20 dark:text-cyan-300 dark:border-cyan-700";
      case "desserts":
        return "bg-pink-100 text-pink-800 border-pink-200 dark:bg-pink-900/20 dark:text-pink-300 dark:border-pink-700";
      case "sides":
        return "bg-green-100 text-green-800 border-green-200 dark:bg-green-900/20 dark:text-green-300 dark:border-green-700";
      default:
        return "bg-gray-100 text-gray-800 border-gray-200 dark:bg-gray-900/20 dark:text-gray-300 dark:border-gray-700";
    }
  };

  const exportData = async () => {
    const rows = filteredData.map((order) => {
      const orderTax = calculateTaxes(order.total, appSettings.system.taxConfiguration, "pos");
      return {
        "Order Number": order.orderNumber,
        Date: order.date,
        Customer: order.customerName || order.tableNumber || "N/A",
        Items: order.items.map((item) => `${item.name} (${item.quantity})`).join("; "),
        "Taxable Base (₵)": orderTax.breakdown.taxableBase,
        "NHIL 2.5% (₵)": orderTax.breakdown.nhil,
        "GETFund 2.5% (₵)": orderTax.breakdown.getfund,
        "Tourism Levy 1% (₵)": orderTax.breakdown.tourism,
        "Standard VAT 15% (₵)": orderTax.breakdown.standardVat,
        "Total Tax & Levies (₵)": orderTax.breakdown.totalTax,
        "Total (₵)": order.total,
        "Payment Method": order.paymentMethod,
      };
    });

    const taxRows = [
      { Parameter: "Taxpayer Identification Number (TIN)", Value: appSettings.system.taxConfiguration?.tin || "C0029384756" },
      { Parameter: "Tax Filing Period", Value: dateFilter.toUpperCase() },
      { Parameter: "Pricing Mode", Value: appSettings.system.taxConfiguration?.pricingMode || "exclusive" },
      { Parameter: "Total Gross Revenue (₵)", Value: analytics.totalRevenue.toFixed(2) },
      { Parameter: "Total Approved Refunds (₵)", Value: analytics.totalRefunded.toFixed(2) },
      { Parameter: "Net Taxable Turnover (₵)", Value: analytics.taxSummary.breakdown.taxableBase.toFixed(2) },
      { Parameter: "NHIL 2.5% (Act 857) (₵)", Value: analytics.taxSummary.breakdown.nhil.toFixed(2) },
      { Parameter: "GETFund 2.5% (Act 581) (₵)", Value: analytics.taxSummary.breakdown.getFund.toFixed(2) },
      { Parameter: "GTA Tourism Levy 1.0% (Act 817) (₵)", Value: analytics.taxSummary.breakdown.tourism.toFixed(2) },
      { Parameter: "Standard VAT 15% on Compounded Base (Act 870) (₵)", Value: analytics.taxSummary.breakdown.vat.toFixed(2) },
      { Parameter: "Grand Statutory Tax & Levies Due to GRA (₵)", Value: analytics.taxSummary.breakdown.totalTax.toFixed(2) },
      { Parameter: "Effective Statutory Rate (%)", Value: `${analytics.taxSummary.effectiveRate}%` },
    ];

    await downloadExcelWorkbook(
      [
        { name: "Sales Transactions", rows },
        { name: "GRA Form 125 Summary", rows: taxRows },
      ],
      `sales-report-${dateFilter}-${new Date().toISOString().split("T")[0]}.xlsx`,
    );
  };

  return (
    <RoleGuard section="reports">
      <div className="flex min-h-screen w-full flex-col bg-gradient-to-br from-orange-50 via-amber-50 to-yellow-100 dark:from-orange-950 dark:via-amber-950 dark:to-yellow-950">
        <header className="sticky top-0 z-20 flex min-h-14 sm:min-h-16 min-w-0 flex-wrap items-center justify-between gap-2 sm:gap-4 border-b bg-white/90 dark:bg-gray-900/90 backdrop-blur-md px-3 py-2 sm:px-4 md:px-6 border-orange-200 dark:border-orange-700">
          <Link
            href="/"
            className="flex min-w-0 items-center gap-2 hover:opacity-80 transition-opacity"
          >
            <ArrowLeft className="h-5 w-5 shrink-0 text-orange-600 dark:text-orange-400" />
            <LogoDisplay size="sm" />
            <BarChart3 className="hidden h-6 w-6 shrink-0 text-orange-600 dark:text-orange-400 sm:block" />
            <h1 className="min-w-0 truncate text-base sm:text-lg md:text-xl font-semibold text-gray-800 dark:text-gray-200">
              Sales Reports
            </h1>
          </Link>
          <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
            <Button
              onClick={exportData}
              variant="outline"
              size="sm"
              className="rounded-2xl border-orange-200 dark:border-orange-700 hover:bg-orange-50 dark:hover:bg-orange-900/20 text-orange-700 dark:text-orange-300 bg-transparent"
            >
              <Download className="mr-1.5 sm:mr-2 h-4 w-4" />
              Export CSV
            </Button>
          </div>
        </header>

        <main className="workspace-page-container flex min-w-0 flex-1 flex-col overflow-x-clip bg-gradient-to-br from-orange-50 via-amber-50 to-yellow-100 p-3 dark:from-orange-950 dark:via-amber-950 dark:to-yellow-950 sm:p-4 md:p-6">
          {data.length === 0 && (
            <Card className="mb-6 rounded-2xl border-orange-200 bg-white/70 dark:border-orange-700 dark:bg-gray-800/70">
              <CardContent className="flex flex-col items-center gap-2 p-6 text-center">
                <p className="font-semibold text-orange-800 dark:text-orange-200">No sales recorded for the selected filters.</p>
                <p className="text-sm text-muted-foreground">Complete a real sale to see it appear here.</p>
              </CardContent>
            </Card>
          )}
          {/* Filters */}
          <div className="mb-6 flex flex-col sm:flex-row gap-4">
            <div className="relative flex-1">
              <Input
                type="search"
                placeholder="Search orders, customers, items..."
                className="pl-8 rounded-2xl border-orange-200 dark:border-orange-700 focus:border-orange-500 dark:focus:border-orange-400 bg-white/50 dark:bg-gray-800/50"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1 sm:w-48">
              <Select
                value={scopedSource ?? sourceFilter}
                onValueChange={(value) => {
                  if (!scopedSource) setSourceFilter(value);
                }}
                disabled={Boolean(scopedSource)}
              >
                <SelectTrigger className="w-full rounded-2xl border-orange-200 dark:border-orange-700 bg-white/50 dark:bg-gray-800/50"><SelectValue placeholder="Source" /></SelectTrigger>
                <SelectContent className="rounded-2xl border-orange-200 dark:border-orange-700"><SelectItem value="all">All Sources</SelectItem><SelectItem value="hotel">Hotel Activity</SelectItem><SelectItem value="restaurant">Restaurant Sales</SelectItem><SelectItem value="event">Event Organization</SelectItem><SelectItem value="gym">Gym &amp; Fitness</SelectItem></SelectContent>
              </Select>
              {scopedSource && (
                <span className="inline-flex items-center gap-1 px-2 text-[11px] font-medium text-orange-700 dark:text-orange-300">
                  <ShieldCheck className="h-3 w-3" />
                  {scopedSource === "hotel" ? "Scoped to Hotel Activity" : "Scoped to Restaurant Sales"}
                </span>
              )}
            </div>
  <Select value={dateFilter} onValueChange={setDateFilter}>
              <SelectTrigger className="w-full sm:w-48 rounded-2xl border-orange-200 dark:border-orange-700 bg-white/50 dark:bg-gray-800/50">
                <SelectValue placeholder="Date range" />
              </SelectTrigger>
              <SelectContent className="rounded-2xl border-orange-200 dark:border-orange-700">
                <SelectItem value="today">Today</SelectItem>
                <SelectItem value="week">This Week</SelectItem>
                <SelectItem value="month">This Month</SelectItem>
                <SelectItem value="all">All Time</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {/* Analytics Cards */}
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4 mb-6">
            <Card className="bg-white/70 dark:bg-gray-800/70 backdrop-blur-sm border border-orange-200 dark:border-orange-700 rounded-3xl shadow-xl relative overflow-hidden">
              <div className="absolute inset-0 bg-gradient-to-br from-green-100/20 via-emerald-100/20 to-teal-100/20 dark:from-green-900/20 dark:via-emerald-900/20 dark:to-teal-900/20"></div>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 relative z-10">
                <CardTitle className="text-sm font-medium text-gray-600 dark:text-gray-400">
                  Total Revenue
                </CardTitle>
                <DollarSign className="h-4 w-4 text-green-600 dark:text-green-400" />
              </CardHeader>
              <CardContent className="relative z-10">
                <div className="text-2xl font-bold text-green-700 dark:text-green-300">
                  ₵{analytics.totalRevenue.toFixed(2)}
                </div>
                <p className="text-xs text-green-600 dark:text-green-400">
                  From {analytics.totalOrders} orders
                </p>
              </CardContent>
            </Card>

            <Card className="bg-white/70 dark:bg-gray-800/70 backdrop-blur-sm border border-orange-200 dark:border-orange-700 rounded-3xl shadow-xl relative overflow-hidden">
              <div className="absolute inset-0 bg-gradient-to-br from-blue-100/20 via-indigo-100/20 to-purple-100/20 dark:from-blue-900/20 dark:via-indigo-900/20 dark:to-purple-900/20"></div>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 relative z-10">
                <CardTitle className="text-sm font-medium text-gray-600 dark:text-gray-400">
                  Total Orders
                </CardTitle>
                <ShoppingCart className="h-4 w-4 text-blue-600 dark:text-blue-400" />
              </CardHeader>
              <CardContent className="relative z-10">
                <div className="text-2xl font-bold text-blue-700 dark:text-blue-300">
                  {analytics.totalOrders}
                </div>
                <p className="text-xs text-blue-600 dark:text-blue-400">
                  Orders processed
                </p>
              </CardContent>
            </Card>

            <Card className="bg-white/70 dark:bg-gray-800/70 backdrop-blur-sm border border-orange-200 dark:border-orange-700 rounded-3xl shadow-xl relative overflow-hidden">
              <div className="absolute inset-0 bg-gradient-to-br from-red-100/20 via-pink-100/20 to-rose-100/20 dark:from-red-900/20 dark:via-pink-900/20 dark:to-rose-900/20"></div>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 relative z-10">
                <CardTitle className="text-sm font-medium text-gray-600 dark:text-gray-400">
                  Refunds
                </CardTitle>
                <RotateCcw className="h-4 w-4 text-red-600 dark:text-red-400" />
              </CardHeader>
              <CardContent className="relative z-10">
                <div className="text-2xl font-bold text-red-700 dark:text-red-300">
                  ₵{analytics.totalRefunded.toFixed(2)}
                </div>
                <p className="text-xs text-red-600 dark:text-red-400">
                  {analytics.refundCount} refunded orders
                </p>
              </CardContent>
            </Card>

            <Card className="bg-white/70 dark:bg-gray-800/70 backdrop-blur-sm border border-orange-200 dark:border-orange-700 rounded-3xl shadow-xl relative overflow-hidden">
              <div className="absolute inset-0 bg-gradient-to-br from-amber-100/20 via-yellow-100/20 to-orange-100/20 dark:from-amber-900/20 dark:via-yellow-900/20 dark:to-orange-900/20"></div>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 relative z-10">
                <CardTitle className="text-sm font-medium text-gray-600 dark:text-gray-400">
                  Net Revenue
                </CardTitle>
                <TrendingUp className="h-4 w-4 text-amber-600 dark:text-amber-400" />
              </CardHeader>
              <CardContent className="relative z-10">
                <div className="text-2xl font-bold text-amber-700 dark:text-amber-300">
                  ₵
                  {(analytics.totalRevenue - analytics.totalRefunded).toFixed(
                    2
                  )}
                </div>
                <p className="text-xs text-amber-600 dark:text-amber-400">
                  After refunds
                </p>
              </CardContent>
            </Card>

            <Card className="bg-white/70 dark:bg-gray-800/70 backdrop-blur-sm border border-orange-200 dark:border-orange-700 rounded-3xl shadow-xl relative overflow-hidden">
              <div className="absolute inset-0 bg-gradient-to-br from-orange-100/20 via-amber-100/20 to-yellow-100/20 dark:from-orange-900/20 dark:via-amber-900/20 dark:to-yellow-900/20"></div>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 relative z-10">
                <CardTitle className="text-sm font-medium text-gray-600 dark:text-gray-400">
                  Average Order
                </CardTitle>
                <TrendingUp className="h-4 w-4 text-orange-600 dark:text-orange-400" />
              </CardHeader>
              <CardContent className="relative z-10">
                <div className="text-2xl font-bold text-orange-700 dark:text-orange-300">
                  ₵{analytics.averageOrderValue.toFixed(2)}
                </div>
                <p className="text-xs text-orange-600 dark:text-orange-400">
                  Per order value
                </p>
              </CardContent>
            </Card>

            <Card className="bg-white/70 dark:bg-gray-800/70 backdrop-blur-sm border border-orange-200 dark:border-orange-700 rounded-3xl shadow-xl relative overflow-hidden">
              <div className="absolute inset-0 bg-gradient-to-br from-purple-100/20 via-pink-100/20 to-rose-100/20 dark:from-purple-900/20 dark:via-pink-900/20 dark:to-rose-900/20"></div>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 relative z-10">
                <CardTitle className="text-sm font-medium text-gray-600 dark:text-gray-400">
                  Date Range
                </CardTitle>
                <Calendar className="h-4 w-4 text-purple-600 dark:text-purple-400" />
              </CardHeader>
              <CardContent className="relative z-10">
                <div className="text-2xl font-bold text-purple-700 dark:text-purple-300 capitalize">
                  {dateFilter}
                </div>
                <p className="text-xs text-purple-600 dark:text-purple-400">
                  Current filter
                </p>
              </CardContent>
            </Card>
          </div>

          {/* Statutory Tax & Levies Compliance (GRA Form 125 Summary) */}
          <Card className="bg-white/70 dark:bg-gray-800/70 backdrop-blur-sm border border-orange-200 dark:border-orange-700 rounded-3xl shadow-xl relative overflow-hidden mb-6">
            <div className="absolute inset-0 bg-gradient-to-r from-emerald-500/10 via-teal-500/10 to-blue-500/10"></div>
            <CardHeader className="relative z-10 pb-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-base font-bold text-gray-800 dark:text-gray-100 flex items-center gap-2">
                  <ShieldCheck className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
                  GRA E-VAT & Statutory Levies (Form 125 Filing Summary)
                </CardTitle>
                <div className="flex items-center gap-2">
                  <Badge variant="outline" className="font-mono text-xs border-emerald-500/40 text-emerald-700 dark:text-emerald-300">
                    TIN: {appSettings.system.taxConfiguration?.tin || "C0029384756"}
                  </Badge>
                  <Badge variant="secondary" className="text-xs uppercase">
                    {appSettings.system.taxConfiguration?.pricingMode || "exclusive"} pricing
                  </Badge>
                  <Badge className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs">
                    {analytics.taxSummary.effectiveRate}% Total Rate
                  </Badge>
                </div>
              </div>
              <p className="text-xs text-muted-foreground mt-1">
                Official statutory returns breakdown computed under Ghana VAT Act 870 §3, Act 857 (NHIL), Act 581 (GETFund), and Act 817 (GTA Tourism).
              </p>
            </CardHeader>
            <CardContent className="relative z-10">
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                <div className="rounded-2xl border border-gray-200 dark:border-gray-700 bg-white/60 dark:bg-gray-900/40 p-3 text-center">
                  <div className="text-xs text-muted-foreground">Taxable Base</div>
                  <div className="text-lg font-bold font-mono text-gray-800 dark:text-gray-200 mt-1">
                    ₵{analytics.taxSummary.breakdown.taxableBase.toFixed(2)}
                  </div>
                  <div className="text-[10px] text-muted-foreground">Net Sales Base</div>
                </div>

                <div className="rounded-2xl border border-blue-200 dark:border-blue-800 bg-blue-50/50 dark:bg-blue-950/20 p-3 text-center">
                  <div className="text-xs text-blue-700 dark:text-blue-300 font-medium">NHIL (2.5%)</div>
                  <div className="text-lg font-bold font-mono text-blue-800 dark:text-blue-200 mt-1">
                    ₵{analytics.taxSummary.breakdown.nhil.toFixed(2)}
                  </div>
                  <div className="text-[10px] text-blue-600/80 dark:text-blue-400/80">Health Insurance</div>
                </div>

                <div className="rounded-2xl border border-indigo-200 dark:border-indigo-800 bg-indigo-50/50 dark:bg-indigo-950/20 p-3 text-center">
                  <div className="text-xs text-indigo-700 dark:text-indigo-300 font-medium">GETFund (2.5%)</div>
                  <div className="text-lg font-bold font-mono text-indigo-800 dark:text-indigo-200 mt-1">
                    ₵{analytics.taxSummary.breakdown.getFund.toFixed(2)}
                  </div>
                  <div className="text-[10px] text-indigo-600/80 dark:text-indigo-400/80">Education Trust</div>
                </div>

                <div className="rounded-2xl border border-amber-200 dark:border-amber-800 bg-amber-50/50 dark:bg-amber-950/20 p-3 text-center">
                  <div className="text-xs text-amber-700 dark:text-amber-300 font-medium">Tourism (1.0%)</div>
                  <div className="text-lg font-bold font-mono text-amber-800 dark:text-amber-200 mt-1">
                    ₵{analytics.taxSummary.breakdown.tourism.toFixed(2)}
                  </div>
                  <div className="text-[10px] text-amber-600/80 dark:text-amber-400/80">GTA Tourism Dev</div>
                </div>

                <div className="rounded-2xl border border-teal-200 dark:border-teal-800 bg-teal-50/50 dark:bg-teal-950/20 p-3 text-center">
                  <div className="text-xs text-teal-700 dark:text-teal-300 font-medium">VAT (15.0%)</div>
                  <div className="text-lg font-bold font-mono text-teal-800 dark:text-teal-200 mt-1">
                    ₵{analytics.taxSummary.breakdown.vat.toFixed(2)}
                  </div>
                  <div className="text-[10px] text-teal-600/80 dark:text-teal-400/80">On Compounded Base</div>
                </div>

                <div className="rounded-2xl border border-emerald-300 dark:border-emerald-700 bg-emerald-100/60 dark:bg-emerald-950/40 p-3 text-center">
                  <div className="text-xs text-emerald-800 dark:text-emerald-200 font-semibold">Total GRA Tax</div>
                  <div className="text-lg font-bold font-mono text-emerald-900 dark:text-emerald-100 mt-1">
                    ₵{analytics.taxSummary.breakdown.totalTax.toFixed(2)}
                  </div>
                  <div className="text-[10px] text-emerald-700 dark:text-emerald-300 font-medium">Tax Payable to GRA</div>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Charts */}
          <SalesCharts data={filteredData} />

          <div className="grid gap-6 md:grid-cols-2">
            {/* Category Breakdown */}
            <Card className="bg-white/70 dark:bg-gray-800/70 backdrop-blur-sm border border-orange-200 dark:border-orange-700 rounded-3xl shadow-xl relative overflow-hidden">
              <div className="absolute inset-0 bg-gradient-to-br from-orange-100/20 via-amber-100/20 to-yellow-100/20 dark:from-orange-900/20 dark:via-amber-900/20 dark:to-yellow-900/20"></div>
              <CardHeader className="relative z-10">
                <CardTitle className="text-lg font-bold text-orange-800 dark:text-orange-200 flex items-center gap-2">
                  <BarChart3 className="h-5 w-5" />
                  Category Breakdown
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 relative z-10">
                {Object.entries(analytics.categoryBreakdown).map(
                  ([category, data]) => (
                    <div
                      key={category}
                      className="flex items-center justify-between p-3 bg-gradient-to-r from-white/60 to-orange-50/60 dark:from-gray-800/60 dark:to-orange-900/20 rounded-2xl border border-orange-200 dark:border-orange-700"
                    >
                      <div className="flex items-center gap-3">
                        <Badge
                          className={`rounded-full text-xs ${getCategoryColor(
                            category
                          )}`}
                        >
                          {category}
                        </Badge>
                        <span className="text-sm font-medium text-gray-700 dark:text-gray-300">
                          {data.count} items
                        </span>
                      </div>
                      <span className="text-sm font-bold text-orange-700 dark:text-orange-300">
                        ₵{data.revenue.toFixed(2)}
                      </span>
                    </div>
                  )
                )}
              </CardContent>
            </Card>

            {/* Top Selling Items */}
            <Card className="bg-white/70 dark:bg-gray-800/70 backdrop-blur-sm border border-orange-200 dark:border-orange-700 rounded-3xl shadow-xl relative overflow-hidden">
              <div className="absolute inset-0 bg-gradient-to-br from-orange-100/20 via-amber-100/20 to-yellow-100/20 dark:from-orange-900/20 dark:via-amber-900/20 dark:to-yellow-900/20"></div>
              <CardHeader className="relative z-10">
                <CardTitle className="text-lg font-bold text-orange-800 dark:text-orange-200 flex items-center gap-2">
                  <TrendingUp className="h-5 w-5" />
                  Top Selling & Rented Items
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 relative z-10">
                {analytics.topItems.map((item, index) => (
                  <div
                    key={item.name}
                    className="flex items-center justify-between p-3 bg-gradient-to-r from-white/60 to-orange-50/60 dark:from-gray-800/60 dark:to-orange-900/20 rounded-2xl border border-orange-200 dark:border-orange-700"
                  >
                    <div className="flex items-center gap-3">
                      <div className="flex items-center justify-center w-6 h-6 bg-gradient-to-r from-orange-500 to-amber-500 text-white text-xs font-bold rounded-full">
                        {index + 1}
                      </div>
                      <span className="text-sm font-medium text-gray-700 dark:text-gray-300">
                        {item.name}
                      </span>
                    </div>
                    <div className="text-right">
                      <div className="text-sm font-bold text-orange-700 dark:text-orange-300">
                        {item.quantity} {item.isRental ? "rented" : "sold"}
                      </div>
                      <div className="text-xs text-gray-500 dark:text-gray-400">
                        ₵{item.revenue.toFixed(2)}
                      </div>
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>

          {/* Recent Orders */}
          <Card className="mt-6 bg-white/70 dark:bg-gray-800/70 backdrop-blur-sm border border-orange-200 dark:border-orange-700 rounded-3xl shadow-xl relative overflow-hidden">
            <div className="absolute inset-0 bg-gradient-to-br from-orange-100/20 via-amber-100/20 to-yellow-100/20 dark:from-orange-900/20 dark:via-amber-900/20 dark:to-yellow-900/20"></div>
            <CardHeader className="relative z-10">
              <CardTitle className="text-lg font-bold text-orange-800 dark:text-orange-200 flex items-center gap-2">
                <ShoppingCart className="h-5 w-5" />
                Recent Orders
              </CardTitle>
            </CardHeader>
            <CardContent className="relative z-10">
              <ScrollArea className="h-[400px]">
                <div className="space-y-3">
                  {filteredData.slice(0, 20).map((order) => (
                    <div
                      key={order.id}
                      className="p-4 bg-gradient-to-r from-white/60 to-orange-50/60 dark:from-gray-800/60 dark:to-orange-900/20 rounded-2xl border border-orange-200 dark:border-orange-700"
                    >
                      <div className="flex items-center justify-between mb-2">
                        <div className="flex items-center gap-3">
                          <span className="font-bold text-orange-700 dark:text-orange-300">
                            {order.orderNumber}
                          </span>
                          <Badge
                            variant="outline"
                            className="rounded-full text-xs"
                          >
                            {order.orderType}
                          </Badge>
                        </div>
                        <div className="text-right">
                          <div className="font-bold text-green-700 dark:text-green-300">
                            ₵{order.total.toFixed(2)}
                          </div>
                          <div className="text-xs text-gray-500 dark:text-gray-400">
                            {new Date(order.date).toLocaleDateString()}
                          </div>
                        </div>
                      </div>
                      <div className="text-sm text-gray-600 dark:text-gray-400">
                        {order.customerName || `Table ${order.tableNumber}`} •{" "}
                        {order.paymentMethod}
                      </div>
                      <div className="text-xs text-gray-500 dark:text-gray-500 mt-1">
                        {order.items.length > 0
                          ? `${order.items.length} items: ${order.items.map((item) => item.name).join(", ")}`
                          : order.orderType === "hotel"
                            ? "Room stay / guest folio settlement"
                            : "Direct service payment"}
                      </div>
                    </div>
                  ))}
                </div>
              </ScrollArea>
            </CardContent>
          </Card>
        </main>
      </div>
    </RoleGuard>
  );
}

export default dynamic(() => Promise.resolve(ReportsPage), { ssr: false });

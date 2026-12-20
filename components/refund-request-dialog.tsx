"use client";

import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { getSettings } from "@/lib/settings";
import { createRefundRequest } from "@/lib/refund-service";
import { useAuth } from "@/components/auth-provider";
import { CheckCircle, Clock, DollarSign, Loader2 } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Checkbox } from "@/components/ui/checkbox";
import { formatHotelRefundRule } from "@/lib/hotel-refund-policy";
import { canConfirmRefund, getRoleDisplayName } from "@/lib/roles";

interface RefundRequestDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated?: () => void;
  initialOrderNumber?: string;
  orderData?: {
    orderId: string;
    orderNumber: string;
    customerName: string;
    customerRefused?: boolean;
    total: number;
    paymentMethod: string;
    date: string;
  };
}

export function RefundRequestDialog({
  open,
  onOpenChange,
  onCreated,
  orderData,
  initialOrderNumber,
}: RefundRequestDialogProps) {
  const { toast } = useToast();
  const { user } = useAuth();
  const [isLoading, setIsLoading] = useState(false);
  const [isVerifying, setIsVerifying] = useState(false);
  const [transactionMatches, setTransactionMatches] = useState<Array<{ transaction_id?: string; amount: number | string; payment_method?: string; metadata?: Record<string, string>; created_at?: string }>>([]);
  const [isVerified, setIsVerified] = useState(!!orderData);
  const settings = getSettings();

  // Form state
  const [formData, setFormData] = useState({
    orderId: "",
    orderNumber: initialOrderNumber ?? "",
    transactionId: "",
    customerName: "",
    customerRefused: false,
    originalAmount: 0,
    refundAmount: 0,
    paymentMethod: "",
    reason: "",
    authorizedBy: "",
    additionalNotes: "",
  });

  // Validation state
  const [errors, setErrors] = useState<Record<string, string>>({});

  // Initialize form when order data is provided
  useEffect(() => {
    const defaultAuthorizer =
      user?.role === "admin"
        ? "Admin"
        : user?.role === "manager"
          ? "General Manager"
          : user?.role === "hotelManager"
            ? "Hotel Manager"
            : user?.role === "restaurantManager"
              ? "Restaurant Manager"
              : user?.role === "frontDesk"
                ? "Front Desk"
                : "Staff";

    if (orderData) {
      setFormData({
        orderId: orderData.orderId,
        orderNumber: orderData.orderNumber,
        transactionId: "",
        customerName: orderData.customerName,
        customerRefused: orderData.customerRefused ?? false,
        originalAmount: orderData.total,
        refundAmount: orderData.total,
        paymentMethod: orderData.paymentMethod,
        reason: "",
        authorizedBy: defaultAuthorizer,
        additionalNotes: "",
      });
      setIsVerified(true);
    } else {
      setFormData((prev) => ({
        ...prev,
        orderNumber: initialOrderNumber ?? prev.orderNumber,
        authorizedBy: prev.authorizedBy || defaultAuthorizer,
      }));
      setIsVerified(false);
    }
  }, [orderData, initialOrderNumber, user?.role]);

  const applyTransaction = (txn: (typeof transactionMatches)[number]) => {
    const metadata = txn.metadata || {};
    const amount = typeof txn.amount === "string" ? parseFloat(txn.amount) : txn.amount;
    setFormData((prev) => ({
      ...prev,
      orderId: metadata.orderId || txn.transaction_id || prev.orderId,
      orderNumber: metadata.orderNumber || prev.orderNumber,
      transactionId: txn.transaction_id || prev.transactionId,
      customerName: metadata.customerName || metadata.customer_name || "Guest",
      customerRefused: metadata.customerRefused === "true",
      originalAmount: amount,
      refundAmount: amount,
      paymentMethod: txn.payment_method || prev.paymentMethod,
    }));
    setTransactionMatches([]);
    setIsVerified(true);
  };

  const handleSearchTransactions = async () => {
    if (!formData.orderNumber.trim()) return;
    setIsVerifying(true);
    setErrors({});
    try {
      const params = new URLSearchParams({ orderNumber: formData.orderNumber.trim() });
      const res = await fetch(`/api/refunds/lookup?${params.toString()}`, {
        cache: "no-store",
      });
      if (!res.ok) {
        const errPayload = await res.json().catch(() => null);
        throw new Error(errPayload?.error || "Could not search order payments");
      }
      const transactions = await res.json();
      if (!Array.isArray(transactions) || transactions.length === 0) throw new Error("No matching payments found");
      setTransactionMatches(transactions);
      if (transactions.length === 1) applyTransaction(transactions[0]);
    } catch (error) {
      setTransactionMatches([]);
      toast({ title: "No payment found", description: error instanceof Error ? error.message : "Could not find a matching payment", variant: "destructive" });
    } finally {
      setIsVerifying(false);
    }
  };

  // Validate form and return fresh error map immediately
  const validateForm = (): Record<string, string> => {
    const newErrors: Record<string, string> = {};

    if (!isVerified || !formData.orderId) {
      newErrors.orderNumber = "Verify the order payment details first";
    }

    if (!formData.customerRefused && !formData.customerName.trim()) {
      newErrors.customerName = "Customer name is required unless refused";
    }

    if (!formData.refundAmount || formData.refundAmount <= 0) {
      newErrors.refundAmount = "Refund amount must be greater than 0";
    } else if (formData.refundAmount > formData.originalAmount) {
      newErrors.refundAmount = "Refund amount cannot exceed original amount";
    }

    if (!formData.paymentMethod) {
      newErrors.paymentMethod = "Payment method is required";
    }

    if (!formData.reason.trim()) {
      newErrors.reason = "Reason for refund is required";
    }

    if (!formData.authorizedBy) {
      newErrors.authorizedBy = "Authorized by is required";
    }

    if (
      (user?.role === "restaurantManager" || user?.role === "hotelManager") &&
      formData.refundAmount > settings.system.refunds.maxManagerRefund
    ) {
      newErrors.refundAmount = `Manager threshold is ₵${settings.system.refunds.maxManagerRefund}`;
    }

    setErrors(newErrors);
    return newErrors;
  };

  // Handle form submission
  const handleSubmit = async () => {
    const validationErrors = validateForm();
    if (Object.keys(validationErrors).length > 0) {
      const errorList = Object.values(validationErrors).filter(Boolean).join("; ");
      toast({
        title: "Form Incomplete",
        description: errorList || "Please fill all required fields correctly.",
        variant: "destructive",
      });
      return;
    }

    setIsLoading(true);
    try {
      let refundRequest;
      try {
        refundRequest = await createRefundRequest({
          ...formData,
          transactionId: formData.transactionId || undefined,
          requestedBy: user?.name || "Unknown User",
        });
      } catch (err) {
        // Handle validation errors from backend
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes("Refunds are not enabled")) {
          toast({
            title: "Refunds Disabled",
            description:
              "Refunds are currently disabled in system settings. Please contact your administrator.",
            variant: "destructive",
          });
        } else {
          toast({
            title: "Submission Error",
            description: msg,
            variant: "destructive",
          });
        }
        setIsLoading(false);
        return;
      }

      toast({
        title: "Refund Request Created",
        description: `Refund request #${refundRequest.id} has been created successfully`,
      });

      // Show explicit routing message
      if (refundRequest.status === "approved") {
        toast({
          title: "Refund Auto-Approved",
          description:
            "This refund was auto-approved and can be processed immediately.",
          variant: "default",
        });
      } else if (formData.authorizedBy === "Admin") {
        toast({
          title: "Sent for Admin Approval",
          description:
            "Your refund request has been sent to the admin for approval.",
          variant: "default",
        });
      } else if (formData.authorizedBy === "Restaurant Manager") {
        toast({
          title: "Sent for Manager Approval",
          description:
            "Your refund request has been sent to the manager for approval.",
          variant: "default",
        });
      }

      // Close dialog and reset form
      onCreated?.();
      onOpenChange(false);
      setFormData({
        orderId: "",
        orderNumber: initialOrderNumber ?? "",
        transactionId: "",
        customerName: "",
        customerRefused: false,
        originalAmount: 0,
        refundAmount: 0,
        paymentMethod: "",
        reason: "",
        authorizedBy: "",
        additionalNotes: "",
      });
      setIsVerified(false);
      setErrors({});
    } catch (error) {
      toast({
        title: "Unknown Error",
        description:
          error instanceof Error
            ? error.message
            : "Failed to create refund request",
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  };

  // Check if user can approve this refund
  const canApprove = () => {
    if (user?.role === "admin" || user?.role === "manager") return true;
    if (canConfirmRefund(user?.role)) {
      return formData.refundAmount <= settings.system.refunds.maxManagerRefund;
    }
    return false;
  };

  // Get approval status
  const getApprovalStatus = () => {
    if (!canApprove()) {
      return {
        status: "requires-approval",
        message: "Requires Admin, GM, Hotel Manager, or Restaurant Manager confirmation",
        icon: <Clock className="h-4 w-4" />,
      };
    }

    if (formData.refundAmount <= settings.system.refunds.smallAmountThreshold) {
      return {
        status: "auto-approve",
        message: "This refund will be auto-approved",
        icon: <CheckCircle className="h-4 w-4" />,
      };
    }

    return {
      status: "can-approve",
      message: "You can approve this refund",
      icon: <CheckCircle className="h-4 w-4" />,
    };
  };

  const approvalStatus = getApprovalStatus();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[calc(100vw-1.25rem)] sm:w-full sm:max-w-md bg-white/90 dark:bg-gray-800/90 backdrop-blur-md border border-orange-200 dark:border-orange-700 rounded-2xl sm:rounded-3xl p-4 sm:p-6 overflow-y-auto max-h-[90dvh]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-orange-800 dark:text-orange-200">
            <DollarSign className="h-5 w-5" />
            New Refund Request — {getRoleDisplayName(user?.role ?? "staff")}
          </DialogTitle>
          <DialogDescription className="text-orange-600 dark:text-orange-400">
            You&apos;re about to process a refund. Please confirm the following
            details and provide a reason for the refund. This action will be
            logged and may require approval depending on the refund amount.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 py-4">
          {user?.role === "frontDesk" && (
            <Alert className="border-amber-200 bg-amber-50 text-amber-950 dark:border-amber-700 dark:bg-amber-950/30 dark:text-amber-100">
              <AlertDescription className="text-sm leading-relaxed">
                <strong>Hotel cancellation rule:</strong>{" "}
                {formatHotelRefundRule(settings.system.refunds.hotelCancellationWindowMinutes)}
              </AlertDescription>
            </Alert>
          )}

          {/* Approval Status Alert */}
          <Alert
            className={`${
              approvalStatus.status === "requires-approval"
                ? "border-orange-200 bg-orange-50 dark:border-orange-700 dark:bg-orange-900/20"
                : "border-green-200 bg-green-50 dark:border-green-700 dark:bg-green-900/20"
            }`}
          >
            <div className="flex items-center gap-2">
              {approvalStatus.icon}
              <AlertDescription className="text-sm">
                {approvalStatus.message}
              </AlertDescription>
            </div>
          </Alert>

          {/* Order Information */}
          <div className="flex flex-col gap-4">
            <div className="grid gap-2">
              <Label
                htmlFor="orderNumber"
                className="text-sm text-gray-700 dark:text-gray-300"
              >
                Order Number
              </Label>
              <Input
                id="orderNumber"
                value={formData.orderNumber}
                onChange={(e) => {
                  setFormData({ ...formData, orderNumber: e.target.value });
                  if (!orderData) setIsVerified(false);
                }}
                placeholder="e.g. ORD-1042"
                className="rounded-2xl border-orange-200 dark:border-orange-700 focus:border-orange-500 dark:focus:border-orange-400 bg-white/50 dark:bg-gray-800/50"
                disabled={isVerified && !!orderData}
              />
              <p className="text-xs text-gray-500 dark:text-gray-400">
                Enter the customer-facing order number. The internal payment ID is looked up automatically.
              </p>
            </div>

            {!isVerified && (
              <Button
                type="button"
                variant="outline"
                onClick={handleSearchTransactions}
                disabled={isVerifying || !formData.orderNumber.trim()}
                className="w-full border-orange-200 hover:bg-orange-50 hover:text-orange-900 dark:border-orange-700 dark:hover:bg-orange-900/50 dark:hover:text-orange-100"
              >
                {isVerifying ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Verifying Order...
                  </>
                ) : (
                  "Verify Order Details"
                )}
              </Button>
            )}
            {transactionMatches.length > 0 && !isVerified && (
              <div className="grid gap-2" role="list" aria-label="Matching payments">
                <p className="text-xs font-medium text-gray-600 dark:text-gray-300">Select the payment to refund</p>
                {transactionMatches.map((txn) => {
                  const metadata = txn.metadata || {};
                  const amount = typeof txn.amount === "string" ? parseFloat(txn.amount) : txn.amount;
                  return (
                    <button
                      key={txn.transaction_id}
                      type="button"
                      onClick={() => applyTransaction(txn)}
                      className="flex items-center justify-between rounded-xl border border-orange-200 bg-orange-50/60 px-3 py-2 text-left hover:bg-orange-100 dark:border-orange-800 dark:bg-orange-950/30 dark:hover:bg-orange-950/60"
                    >
                      <span className="grid gap-0.5">
                        <span className="text-sm font-medium">{metadata.orderNumber || formData.orderNumber}</span>
                        <span className="text-xs text-gray-500">{metadata.customerName || metadata.customer_name || "Guest"} · {txn.payment_method || "Payment"}</span>
                      </span>
                      <span className="text-sm font-semibold">₵{amount.toFixed(2)}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Customer Information */}
          <div className="grid gap-2">
            <Label
              htmlFor="customerName"
              className="text-sm text-gray-700 dark:text-gray-300"
            >
              Customer Name
            </Label>
            <div className="flex items-center gap-2 mb-1">
              <Checkbox
                id="customerRefused"
                checked={formData.customerRefused}
                onCheckedChange={(checked) => {
                  const isChecked = Boolean(checked);
                  setFormData({
                    ...formData,
                    customerRefused: isChecked,
                    customerName: isChecked ? "" : formData.customerName,
                  });
                  if (isChecked) {
                    setErrors((prev) => {
                      const newErrors = { ...prev };
                      delete newErrors.customerName;
                      return newErrors;
                    });
                  }
                }}
              />
              <Label
                htmlFor="customerRefused"
                className="text-xs text-gray-600 dark:text-gray-400"
              >
                Customer refused to provide name
              </Label>
            </div>
            <Input
              id="customerName"
              value={formData.customerName}
              onChange={(e) =>
                setFormData({ ...formData, customerName: e.target.value })
              }
              className="rounded-2xl border-orange-200 dark:border-orange-700 focus:border-orange-500 dark:focus:border-orange-400 bg-white/50 dark:bg-gray-800/50"
              disabled={formData.customerRefused}
              placeholder={
                formData.customerRefused ? "Refused" : "Enter customer name"
              }
            />
            {errors.customerName && (
              <p className="text-xs text-red-600 dark:text-red-400">
                {errors.customerName}
              </p>
            )}
            {formData.customerRefused && (
              <p className="text-xs text-gray-500 dark:text-gray-400">
                Name is optional when customer refuses; this will be noted.
              </p>
            )}
          </div>

          {/* Amount Information */}
          <div className="grid grid-cols-2 gap-4">
            <div className="grid gap-2">
              <Label
                htmlFor="originalAmount"
                className="text-sm text-gray-700 dark:text-gray-300"
              >
                Original Amount
              </Label>
              <Input
                id="originalAmount"
                type="number"
                value={formData.originalAmount}
                onChange={(e) =>
                  setFormData({
                    ...formData,
                    originalAmount: Number(e.target.value),
                  })
                }
                className="rounded-2xl border-orange-200 dark:border-orange-700 focus:border-orange-500 dark:focus:border-orange-400 bg-white/50 dark:bg-gray-800/50"
                disabled
              />
            </div>
            <div className="grid gap-2">
              <Label
                htmlFor="refundAmount"
                className="text-sm text-gray-700 dark:text-gray-300"
              >
                Refund Amount
              </Label>
              <Input
                id="refundAmount"
                type="number"
                step="0.01"
                value={formData.refundAmount}
                onChange={(e) =>
                  setFormData({
                    ...formData,
                    refundAmount: Number(e.target.value),
                  })
                }
                className="rounded-2xl border-orange-200 dark:border-orange-700 focus:border-orange-500 dark:focus:border-orange-400 bg-white/50 dark:bg-gray-800/50"
                disabled={!isVerified}
              />
              {errors.refundAmount && (
                <p className="text-xs text-red-600 dark:text-red-400">
                  {errors.refundAmount}
                </p>
              )}
            </div>
          </div>

          {/* Payment Method */}
          <div className="grid gap-2">
            <Label
              htmlFor="paymentMethod"
              className="text-sm text-gray-700 dark:text-gray-300"
            >
              Payment Method
            </Label>
            <Select
              value={formData.paymentMethod}
              onValueChange={(value) =>
                setFormData({ ...formData, paymentMethod: value })
              }
            >
              <SelectTrigger className="rounded-2xl border-orange-200 dark:border-orange-700 focus:border-orange-500 dark:focus:border-orange-400 bg-white/50 dark:bg-gray-800/50">
                <SelectValue placeholder="Select payment method" />
              </SelectTrigger>
              <SelectContent className="rounded-2xl border-orange-200 dark:border-orange-700">
                <SelectItem value="cash">Cash</SelectItem>
                <SelectItem value="card">Card</SelectItem>
                <SelectItem value="mobile">Mobile Money</SelectItem>
              </SelectContent>
            </Select>
            {errors.paymentMethod && (
              <p className="text-xs text-red-600 dark:text-red-400">
                {errors.paymentMethod}
              </p>
            )}
          </div>

          {/* Reason for Refund */}
          <div className="grid gap-2">
            <Label
              htmlFor="reason"
              className="text-sm text-gray-700 dark:text-gray-300"
            >
              Reason for Refund *
            </Label>
            <Textarea
              id="reason"
              value={formData.reason}
              onChange={(e) =>
                setFormData({ ...formData, reason: e.target.value })
              }
              placeholder="Please provide a detailed reason for the refund..."
              className="rounded-2xl border-orange-200 dark:border-orange-700 focus:border-orange-500 dark:focus:border-orange-400 bg-white/50 dark:bg-gray-800/50 min-h-[80px]"
            />
            {errors.reason && (
              <p className="text-xs text-red-600 dark:text-red-400">
                {errors.reason}
              </p>
            )}
          </div>

          {/* Authorized By */}
          <div className="grid gap-2">
            <Label
              htmlFor="authorizedBy"
              className="text-sm text-gray-700 dark:text-gray-300"
            >
              Authorized By
            </Label>
            <Select
              value={formData.authorizedBy}
              onValueChange={(value) =>
                setFormData({ ...formData, authorizedBy: value })
              }
            >
              <SelectTrigger className="rounded-2xl border-orange-200 dark:border-orange-700 focus:border-orange-500 dark:focus:border-orange-400 bg-white/50 dark:bg-gray-800/50">
                <SelectValue placeholder="Select authorized person" />
              </SelectTrigger>
              <SelectContent className="rounded-2xl border-orange-200 dark:border-orange-700">
                <SelectItem value="Admin">Admin</SelectItem>
                <SelectItem value="General Manager">General Manager</SelectItem>
                <SelectItem value="Hotel Manager">Hotel Manager</SelectItem>
                <SelectItem value="Restaurant Manager">
                  Restaurant Manager
                </SelectItem>
                <SelectItem value="Front Desk">Front Desk</SelectItem>
                <SelectItem value="Staff">Staff</SelectItem>
              </SelectContent>
            </Select>
            {errors.authorizedBy && (
              <p className="text-xs text-red-600 dark:text-red-400">
                {errors.authorizedBy}
              </p>
            )}
          </div>

          {/* Additional Notes */}
          <div className="grid gap-2">
            <Label
              htmlFor="additionalNotes"
              className="text-sm text-gray-700 dark:text-gray-300"
            >
              Additional Notes (Optional)
            </Label>
            <Textarea
              id="additionalNotes"
              value={formData.additionalNotes}
              onChange={(e) =>
                setFormData({ ...formData, additionalNotes: e.target.value })
              }
              placeholder="Any additional information..."
              className="rounded-2xl border-orange-200 dark:border-orange-700 focus:border-orange-500 dark:focus:border-orange-400 bg-white/50 dark:bg-gray-800/50 min-h-[60px]"
            />
          </div>
        </div>

        <DialogFooter className="flex flex-col-reverse sm:flex-row gap-2 sm:gap-4 mt-4">
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            className="rounded-2xl border-orange-200 dark:border-orange-700 hover:bg-orange-50 dark:hover:bg-orange-900/20 text-orange-700 dark:text-orange-300 bg-transparent w-full sm:w-auto"
            disabled={isLoading}
          >
            Cancel
          </Button>
          <Button
            onClick={handleSubmit}
            disabled={isLoading}
            className="rounded-2xl bg-gradient-to-r from-orange-500 via-amber-500 to-yellow-500 hover:from-orange-600 hover:via-amber-600 hover:to-yellow-600 text-white shadow-lg w-full sm:w-auto"
          >
            {isLoading ? "Processing..." : "Confirm Refund"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

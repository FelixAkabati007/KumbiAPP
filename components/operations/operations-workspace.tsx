"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Building2,
  CheckCircle2,
  CircleDollarSign,
  Clock3,
  FileCheck2,
  PackageMinus,
  Paperclip,
  Play,
  Plus,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Wrench,
} from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { LogoDisplay } from "@/components/logo-display";
import { PropertyClock } from "@/components/property-clock";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { useRealtime } from "@/components/realtime-provider";

interface Ticket {
  id: string;
  ticket_number: string;
  room_id?: string | null;
  room_number?: string;
  issue_description: string;
  severity: string;
  status: string;
  assigned_to?: string | null;
  assigned_to_name?: string;
  created_by?: string | null;
  created_by_name?: string;
  verified_by?: string | null;
  verified_by_name?: string | null;
  verified_at?: string | null;
  completion_proof_url?: string | null;
  estimated_cost?: string | number | null;
  approved_budget?: string | number | null;
  actual_cost?: string | number | null;
  expense_count?: number;
  submitted_expense_count?: number;
  approved_expense_count?: number;
  paid_expense_total?: string | number;
  committed_expense_total?: string | number;
  notes?: string | null;
  completed_at?: string | null;
  created_at: string;
}

interface RoomOption {
  id: string;
  room_number: string;
  status: string;
  room_type_name?: string;
  floor?: number | string | null;
  building?: string | null;
}

interface AssignableStaff {
  id: string;
  name: string;
  role: string;
}

interface TicketExpense {
  id: string;
  maintenance_ticket_id?: string | null;
  ticket_number?: string;
  title: string;
  vendor?: string | null;
  amount: string | number;
  payment_method?: string | null;
  repair_stage?: string | null;
  status: string;
  requested_by?: string;
  requester_name?: string | null;
  approver_name?: string | null;
  payer_name?: string | null;
  quote_url?: string | null;
  receipt_url?: string | null;
  rejection_reason?: string | null;
  created_at: string;
}

interface AuditFlag {
  code: string;
  severity: "high" | "medium";
  ticketId: string;
  ticketNumber?: string;
  expenseId?: string;
  message: string;
}

interface MaintenanceSupplyOption {
  id: string;
  name: string;
  category?: string | null;
  department_scope?: string | null;
  quantity: string | number;
  unit: string;
  reorder_level?: string | number | null;
}

interface MaintenanceSupplyMovement {
  id: string;
  inventory_id: string;
  item_name: string;
  stock_unit: string;
  quantity_delta: string | number;
  reason?: string | null;
  actor_name?: string | null;
  created_at: string;
  metadata?: { taskId?: string; department?: string } | null;
}

interface OperationsMeta {
  hasActiveOperationsManager: boolean;
  actingAsOperationsManager: boolean;
  hasActiveFinanceManager: boolean;
  actingAsFinanceManager: boolean;
  currentUser: {
    id: string;
    role: string;
    email: string;
    name?: string | null;
  };
  assignableStaff: AssignableStaff[];
  expenses: TicketExpense[];
  auditFlags: AuditFlag[];
  statusSummary?: {
    open: number;
    urgent: number;
    inProgress: number;
    resolved: number;
    unverified: number;
  } | null;
}

interface OperationsOverviewMetrics {
  openTickets: number;
  urgentTickets: number;
  pendingVerificationTickets: number;
  pendingRepairExpenses: number;
  approvedUnpaidExpenses: number;
  lowStockOpsSupplies: number;
}

const SHARED_AREAS: Record<string, string> = {
  "shared:Kitchen Equipment & Prep": "Kitchen Equipment & Prep",
  "shared:Restaurant Dining & Bar": "Restaurant Dining & Bar",
  "shared:Event Hall & Grounds": "Event Hall & Grounds",
  "shared:Generator / Electrical": "Generator / Electrical",
  "shared:Plumbing / Water Supply": "Plumbing / Water Supply",
  shared: "Restaurant / Shared Area",
};

const QUICK_ISSUE_TEMPLATES: Array<{ label: string; text: string; severity: string }> = [
  { label: "AC / Cooling", text: "Air conditioner not cooling properly / requires servicing.", severity: "high" },
  { label: "Plumbing / Leak", text: "Water leak or drainage blockage reported.", severity: "urgent" },
  { label: "Electrical / Power", text: "Power socket / lighting fault requires electrical check.", severity: "high" },
  { label: "Water Heater", text: "Hot water heater not heating in bathroom.", severity: "normal" },
  { label: "Door Lock / Key", text: "Door lock / keycard mechanism jammed or faulty.", severity: "urgent" },
  { label: "TV / Wi-Fi", text: "Television signal or Wi-Fi connectivity issue.", severity: "low" },
  { label: "Kitchen Appliance", text: "Commercial kitchen appliance / burner / fridge requires repair.", severity: "high" },
];

export function OperationsWorkspace() {
  const { toast } = useToast();
  const { lastEvent } = useRealtime();
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [meta, setMeta] = useState<OperationsMeta | null>(null);
  const [rooms, setRooms] = useState<RoomOption[]>([]);
  const [status, setStatus] = useState("all");
  const [severityFilter, setSeverityFilter] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [roomsLoading, setRoomsLoading] = useState(true);
  const [showNewTicketDialog, setShowNewTicketDialog] = useState(false);
  const [savingTicket, setSavingTicket] = useState(false);
  const [editingNotesId, setEditingNotesId] = useState<string | null>(null);
  const [notesDraft, setNotesDraft] = useState("");
  const [locationTab, setLocationTab] = useState<"all" | "available" | "rooms" | "shared">("all");
  const [locationSearch, setLocationSearch] = useState("");
  const [ticketForm, setTicketForm] = useState({
    roomNumber: "",
    issueDescription: "",
    severity: "normal",
    notes: "",
    estimatedCost: "",
    assignedTo: "",
    markRoomMaintenance: false,
  });

  // Scoped Ticket Expense Requisition dialog state
  const [expenseTicket, setExpenseTicket] = useState<Ticket | null>(null);
  const [savingExpense, setSavingExpense] = useState(false);
  const [uploadingEvidence, setUploadingEvidence] = useState(false);
  const [expenseForm, setExpenseForm] = useState({
    title: "",
    vendor: "",
    amount: "",
    paymentMethod: "mobile_money",
    repairStage: "parts",
    description: "",
    quoteUrl: "",
  });

  // Independent Completion Verification dialog state
  const [verifyTicket, setVerifyTicket] = useState<Ticket | null>(null);
  const [verifyingTicket, setVerifyingTicket] = useState(false);
  const [uploadingProof, setUploadingProof] = useState(false);
  const [completionProofUrl, setCompletionProofUrl] = useState("");

  // Budget approval / revision dialog state
  const [overview, setOverview] = useState<OperationsOverviewMetrics | null>(null);
  const [budgetTicket, setBudgetTicket] = useState<Ticket | null>(null);
  const [savingBudget, setSavingBudget] = useState(false);
  const [budgetForm, setBudgetForm] = useState({ estimatedCost: "", approvedBudget: "" });

  // Scoped Maintenance Spare-Parts / Stock Deduction state
  const [supplies, setSupplies] = useState<MaintenanceSupplyOption[]>([]);
  const [supplyMovements, setSupplyMovements] = useState<MaintenanceSupplyMovement[]>([]);
  const [supplyTicket, setSupplyTicket] = useState<Ticket | null>(null);
  const [deductingSupply, setDeductingSupply] = useState(false);
  const [supplyForm, setSupplyForm] = useState({
    inventoryId: "",
    quantity: "1",
    unit: "",
    notes: "",
  });

  const loadRooms = useCallback(async () => {
    setRoomsLoading(true);
    try {
      const response = await fetch(`/api/hotels/rooms?t=${Date.now()}`, { cache: "no-store" });
      if (response.ok) {
        const data = await response.json();
        if (Array.isArray(data)) setRooms(data);
      }
    } catch {
      // ignore network error
    } finally {
      setRoomsLoading(false);
    }
  }, []);

  const loadSupplies = useCallback(async () => {
    try {
      const response = await fetch("/api/hotels/maintenance/supplies", { cache: "no-store" });
      if (response.ok) {
        const data = await response.json();
        setSupplies(Array.isArray(data.supplies) ? data.supplies : []);
        setSupplyMovements(Array.isArray(data.recentMovements) ? data.recentMovements : []);
      }
    } catch {
      // ignore if role is not supply-enabled
    }
  }, []);

  const loadOverview = useCallback(async () => {
    try {
      const response = await fetch("/api/operations/overview", { cache: "no-store" });
      if (response.ok) {
        const data = await response.json();
        if (data?.metrics) setOverview(data.metrics);
      }
    } catch {
      // ignore if role has maintenance-only view
    }
  }, []);

  const loadTickets = useCallback(async (filterStatus = status) => {
    try {
      const params = new URLSearchParams({ includeMeta: "1" });
      if (filterStatus !== "all" && filterStatus !== "urgent") {
        params.set("status", filterStatus);
      }
      const response = await fetch(`/api/hotels/maintenance?${params.toString()}`, {
        cache: "no-store",
      });
      if (response.ok) {
        const data = await response.json();
        if (Array.isArray(data)) {
          setTickets(data);
        } else {
          setTickets(Array.isArray(data.tickets) ? data.tickets : []);
          setMeta(data.meta ?? null);
        }
      }
    } finally {
      setLoading(false);
    }
  }, [status]);

  useEffect(() => {
    void loadTickets(status);
    void loadSupplies();
    void loadOverview();
  }, [status, loadTickets, loadSupplies, loadOverview]);

  useEffect(() => {
    if (
      lastEvent?.topic === "maintenance.updated" ||
      lastEvent?.topic === "expenses.updated" ||
      lastEvent?.topic === "rooms.updated" ||
      lastEvent?.topic === "inventory.updated"
    ) {
      void loadTickets(status);
      void loadRooms();
      void loadSupplies();
      void loadOverview();
    }
  }, [lastEvent, status, loadTickets, loadRooms, loadSupplies, loadOverview]);

  useEffect(() => {
    void loadRooms();
  }, [loadRooms]);

  useEffect(() => {
    if (showNewTicketDialog) {
      void loadRooms();
    }
  }, [showNewTicketDialog, loadRooms]);

  const activeRooms = useMemo(() => {
    const byNumber = new Map<string, RoomOption>();
    for (const room of rooms) {
      if (room.status !== "inactive") {
        byNumber.set(room.room_number, room);
      }
    }
    for (const ticket of tickets) {
      if (ticket.room_id && ticket.room_number && !byNumber.has(ticket.room_number)) {
        byNumber.set(ticket.room_number, {
          id: ticket.room_id,
          room_number: ticket.room_number,
          status: "available",
          room_type_name: "Standard Room",
        });
      }
    }
    return Array.from(byNumber.values()).sort((a, b) =>
      a.room_number.localeCompare(b.room_number, undefined, { numeric: true }),
    );
  }, [rooms, tickets]);

  const availableRooms = useMemo(
    () => activeRooms.filter((room) => room.status === "available"),
    [activeRooms],
  );

  const otherExistingRooms = useMemo(
    () => activeRooms.filter((room) => room.status !== "available"),
    [activeRooms],
  );

  const openTicketsByRoom = useMemo(() => {
    const map = new Map<string, Ticket[]>();
    for (const ticket of tickets) {
      if (ticket.room_number && !["resolved", "closed", "completed"].includes(ticket.status)) {
        const list = map.get(ticket.room_number) ?? [];
        list.push(ticket);
        map.set(ticket.room_number, list);
      }
    }
    return map;
  }, [tickets]);

  const expensesByTicket = useMemo(() => {
    const map = new Map<string, TicketExpense[]>();
    for (const exp of meta?.expenses ?? []) {
      if (!exp.maintenance_ticket_id) continue;
      const list = map.get(exp.maintenance_ticket_id) ?? [];
      list.push(exp);
      map.set(exp.maintenance_ticket_id, list);
    }
    return map;
  }, [meta?.expenses]);

  const movementsByTicket = useMemo(() => {
    const map = new Map<string, MaintenanceSupplyMovement[]>();
    for (const mv of supplyMovements) {
      const tid = mv.metadata?.taskId;
      if (!tid) continue;
      const list = map.get(tid) ?? [];
      list.push(mv);
      map.set(tid, list);
    }
    return map;
  }, [supplyMovements]);

  const selectedRoomObj = useMemo(
    () => activeRooms.find((room) => room.room_number === ticketForm.roomNumber) ?? null,
    [activeRooms, ticketForm.roomNumber],
  );

  const selectedRoomOpenTickets = useMemo(
    () => (ticketForm.roomNumber ? openTicketsByRoom.get(ticketForm.roomNumber) ?? [] : []),
    [openTicketsByRoom, ticketForm.roomNumber],
  );

  const selectLocation = (value: string) => {
    setTicketForm((prev) => ({
      ...prev,
      roomNumber: value,
      markRoomMaintenance:
        Boolean(value) &&
        !value.startsWith("shared") &&
        ["urgent", "high"].includes(prev.severity),
    }));
  };

  const isSharedSelection = ticketForm.roomNumber.startsWith("shared");

  const uploadAttachment = async (file: File, kind: string): Promise<string | null> => {
    const fd = new FormData();
    fd.append("file", file);
    fd.append("kind", kind);
    const res = await fetch("/api/maintenance/evidence", { method: "POST", body: fd });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      toast({ title: data?.error || "Attachment upload failed", variant: "destructive" });
      return null;
    }
    return String(data.url || "");
  };

  const createTicket = async () => {
    const roomId = isSharedSelection
      ? null
      : activeRooms.find((room) => room.room_number === ticketForm.roomNumber)?.id;
    if ((!roomId && !isSharedSelection) || !ticketForm.issueDescription.trim()) {
      toast({ title: "Location and issue description are required", variant: "destructive" });
      return;
    }
    const areaPrefix =
      isSharedSelection && ticketForm.roomNumber !== "shared"
        ? `[${SHARED_AREAS[ticketForm.roomNumber]}] `
        : "";
    const finalDescription = `${areaPrefix}${ticketForm.issueDescription.trim()}`;

    setSavingTicket(true);
    try {
      const response = await fetch("/api/hotels/maintenance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          roomId,
          issueDescription: finalDescription,
          severity: ticketForm.severity,
          assignedTo: ticketForm.assignedTo || null,
          estimatedCost: ticketForm.estimatedCost ? Number(ticketForm.estimatedCost) : null,
          notes: ticketForm.notes.trim() || null,
          markRoomMaintenance: roomId ? ticketForm.markRoomMaintenance : false,
        }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(payload?.error || "Failed to create maintenance ticket");
      }
      toast({ title: `Maintenance ticket ${payload?.ticket_number || ""} created` });
      setShowNewTicketDialog(false);
      setTicketForm({
        roomNumber: "",
        issueDescription: "",
        severity: "normal",
        notes: "",
        estimatedCost: "",
        assignedTo: "",
        markRoomMaintenance: false,
      });
      await loadTickets(status);
    } catch (error) {
      toast({
        title: error instanceof Error ? error.message : "Failed to create maintenance ticket",
        variant: "destructive",
      });
    } finally {
      setSavingTicket(false);
    }
  };

  const updateTicket = async (
    ticketId: string,
    payload: {
      status?: string;
      notes?: string | null;
      assignedTo?: string | null;
      verifyCompletion?: boolean;
      completionProofUrl?: string | null;
      estimatedCost?: number | null;
      approvedBudget?: number | null;
    },
    successMessage: string,
  ) => {
    const response = await fetch(`/api/hotels/maintenance/${ticketId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      toast({ title: data?.error || "Could not update ticket", variant: "destructive" });
      return false;
    }
    toast({ title: successMessage });
    setEditingNotesId(null);
    await Promise.all([loadTickets(status), loadRooms(), loadOverview()]);
    return true;
  };

  const submitRepairExpense = async () => {
    if (!expenseTicket) return;
    if (!expenseForm.title.trim() || !expenseForm.vendor.trim() || !expenseForm.amount) {
      toast({ title: "Enter repair item title, vendor/technician, and amount", variant: "destructive" });
      return;
    }
    setSavingExpense(true);
    try {
      const response = await fetch(`/api/hotels/maintenance/${expenseTicket.id}/expenses`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: expenseForm.title.trim(),
          vendor: expenseForm.vendor.trim(),
          amount: Number(expenseForm.amount),
          paymentMethod: expenseForm.paymentMethod,
          repairStage: expenseForm.repairStage,
          description: expenseForm.description.trim() || undefined,
          quoteUrl: expenseForm.quoteUrl || null,
        }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(data?.error || "Could not submit repair expense request");
      }
      toast({ title: `Expense request sent to Finance for ${expenseTicket.ticket_number}` });
      setExpenseTicket(null);
      setExpenseForm({
        title: "",
        vendor: "",
        amount: "",
        paymentMethod: "mobile_money",
        repairStage: "parts",
        description: "",
        quoteUrl: "",
      });
      await loadTickets(status);
    } catch (error) {
      toast({
        title: error instanceof Error ? error.message : "Could not submit repair expense",
        variant: "destructive",
      });
    } finally {
      setSavingExpense(false);
    }
  };

  const withdrawRepairExpense = async (ticketId: string, expenseId: string) => {
    try {
      const response = await fetch(`/api/hotels/maintenance/${ticketId}/expenses`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expenseId, reason: "Withdrawn by requester from Operations" }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(data?.error || "Could not withdraw repair expense");
      }
      toast({ title: "Repair expense withdrawn" });
      await loadTickets(status);
    } catch (error) {
      toast({
        title: error instanceof Error ? error.message : "Could not withdraw repair expense",
        variant: "destructive",
      });
    }
  };

  const submitCompletionVerification = async () => {
    if (!verifyTicket) return;
    setVerifyingTicket(true);
    try {
      const ok = await updateTicket(
        verifyTicket.id,
        {
          verifyCompletion: true,
          completionProofUrl: completionProofUrl || null,
        },
        `Physical repair verified for ${verifyTicket.ticket_number}`,
      );
      if (ok) {
        setVerifyTicket(null);
        setCompletionProofUrl("");
      }
    } finally {
      setVerifyingTicket(false);
    }
  };

  const submitSupplyDeduction = async () => {
    if (!supplyTicket || !supplyForm.inventoryId || !supplyForm.quantity) {
      toast({ title: "Select a supply item and enter a positive quantity", variant: "destructive" });
      return;
    }
    setDeductingSupply(true);
    try {
      const response = await fetch("/api/hotels/maintenance/supplies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ticketId: supplyTicket.id,
          notes: supplyForm.notes.trim() || undefined,
          items: [
            {
              inventoryId: supplyForm.inventoryId,
              quantity: Number(supplyForm.quantity),
              unit: supplyForm.unit.trim() || undefined,
              notes: supplyForm.notes.trim() || undefined,
            },
          ],
        }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(data?.error || "Could not deduct maintenance supplies");
      }
      toast({ title: `Stock deducted for ${supplyTicket.ticket_number}` });
      setSupplyTicket(null);
      setSupplyForm({ inventoryId: "", quantity: "1", unit: "", notes: "" });
      await Promise.all([loadTickets(status), loadSupplies()]);
    } catch (error) {
      toast({
        title: error instanceof Error ? error.message : "Could not deduct maintenance supplies",
        variant: "destructive",
      });
    } finally {
      setDeductingSupply(false);
    }
  };

  const submitBudgetUpdate = async () => {
    if (!budgetTicket) return;
    const estVal = budgetForm.estimatedCost.trim() === "" ? null : Number(budgetForm.estimatedCost);
    const appVal = budgetForm.approvedBudget.trim() === "" ? null : Number(budgetForm.approvedBudget);
    if (
      (estVal !== null && (!Number.isFinite(estVal) || estVal < 0)) ||
      (appVal !== null && (!Number.isFinite(appVal) || appVal < 0))
    ) {
      toast({ title: "Enter valid non-negative GHS budget amounts", variant: "destructive" });
      return;
    }
    setSavingBudget(true);
    try {
      const ok = await updateTicket(
        budgetTicket.id,
        {
          estimatedCost: estVal,
          approvedBudget: appVal,
        },
        `Budget updated for ${budgetTicket.ticket_number}`,
      );
      if (ok) {
        setBudgetTicket(null);
      }
    } finally {
      setSavingBudget(false);
    }
  };

  const deleteTicket = async (ticket: Ticket) => {
    const response = await fetch(`/api/hotels/maintenance/${ticket.id}`, {
      method: "DELETE",
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      toast({ title: data?.error || "Could not delete ticket", variant: "destructive" });
      return;
    }
    toast({ title: `Deleted ticket ${ticket.ticket_number}` });
    await Promise.all([loadTickets(status), loadRooms()]);
  };

  const metrics = useMemo(() => {
    if (meta?.statusSummary) {
      return meta.statusSummary;
    }
    const open = tickets.filter((t) => t.status === "open").length;
    const urgent = tickets.filter(
      (t) =>
        (t.severity === "urgent" || t.severity === "high") &&
        !["resolved", "closed", "completed"].includes(t.status),
    ).length;
    const inProgress = tickets.filter((t) => t.status === "in_progress").length;
    const resolved = tickets.filter((t) => ["resolved", "closed", "completed"].includes(t.status)).length;
    const unverified = tickets.filter(
      (t) =>
        !t.verified_by &&
        ["resolved", "closed", "completed"].includes(t.status) &&
        Number(t.committed_expense_total ?? 0) > 0,
    ).length;
    return { open, urgent, inProgress, resolved, unverified };
  }, [meta?.statusSummary, tickets]);

  const filteredTickets = useMemo(() => {
    return tickets.filter((ticket) => {
      if (status === "urgent") {
        if (!["urgent", "high"].includes(ticket.severity) || ["resolved", "closed", "completed"].includes(ticket.status)) {
          return false;
        }
      }
      if (severityFilter !== "all" && ticket.severity !== severityFilter) {
        return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const hay = `${ticket.ticket_number} ${ticket.room_number || "shared"} ${ticket.issue_description} ${ticket.notes || ""} ${ticket.assigned_to_name || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [tickets, status, severityFilter, searchQuery]);

  const statCards = [
    { key: "open", label: "Open tickets", value: metrics.open, Icon: Wrench },
    { key: "urgent", label: "Urgent / High", value: metrics.urgent, Icon: AlertTriangle },
    { key: "in_progress", label: "In progress", value: metrics.inProgress, Icon: Clock3 },
    { key: "resolved", label: "Resolved", value: metrics.resolved, Icon: CheckCircle2 },
  ] as const;

  const canViewFinanceLink = ["admin", "manager", "finance", "restaurantManager"].includes(
    meta?.currentUser.role || "",
  );
  const canRequestRepairExpense = ["admin", "manager", "operationsManager", "hotelManager"].includes(
    meta?.currentUser.role || "",
  );
  const canAssignTickets = ["admin", "manager", "operationsManager", "hotelManager"].includes(
    meta?.currentUser.role || "",
  );
  const isAuditorRole = ["admin", "manager", "finance", "hotelManager", "operationsManager"].includes(
    meta?.currentUser.role || "",
  );
  const canDeleteTickets = ["admin", "manager", "operationsManager"].includes(
    meta?.currentUser.role || "",
  );
  const canSetBudget = ["admin", "manager", "operationsManager"].includes(
    meta?.currentUser.role || "",
  );

  return (
    <main className="min-h-screen bg-gradient-to-br from-orange-50 via-amber-50 to-yellow-100 text-foreground dark:from-orange-950 dark:via-amber-950 dark:to-yellow-950">
      <header className="workspace-navbar border-orange-200 bg-white/90 dark:border-orange-700 dark:bg-gray-900/90">
        <div className="workspace-navbar-inner">
          <div className="workspace-navbar-brand">
            <Button asChild variant="outline" size="sm" className="h-9 shrink-0 rounded-xl border-orange-200 bg-white/80 dark:border-orange-700 dark:bg-gray-800/80">
              <Link href="/" aria-label="Back to dashboard">
                <ArrowLeft data-icon="inline-start" />
                <span className="hidden sm:inline">Back to Dashboard</span>
              </Link>
            </Button>
            <LogoDisplay size="sm" />
            <div className="flex min-w-0 items-center gap-2">
              <Wrench className="hidden h-5 w-5 shrink-0 text-orange-600 dark:text-orange-400 sm:block" aria-hidden="true" />
              <span className="truncate text-base font-semibold text-gray-800 dark:text-gray-200 sm:text-lg">Technical Operations</span>
            </div>
          </div>
          <div className="workspace-navbar-actions">
            <PropertyClock compact />
            {canViewFinanceLink && (
              <Button asChild variant="outline" size="sm" className="h-9 rounded-xl border-orange-200 bg-white/80 dark:border-orange-700 dark:bg-gray-800/80">
                <Link href="/expenses"><CircleDollarSign className="mr-1.5 h-4 w-4 text-orange-600" />Repair Expenses</Link>
              </Button>
            )}
            <Button asChild variant="outline" size="sm" className="h-9 rounded-xl border-orange-200 bg-white/80 dark:border-orange-700 dark:bg-gray-800/80"><Link href="/announcements">Announcements</Link></Button>
            <Badge variant="outline" className="w-fit whitespace-nowrap">
              {meta?.actingAsOperationsManager
                ? "GM Acting Operations Manager"
                : meta?.hasActiveOperationsManager
                  ? "Operations Manager Active"
                  : "Reports to General Manager"}
            </Badge>
            <Button onClick={() => setShowNewTicketDialog(true)} size="sm" className="h-9 rounded-2xl bg-gradient-to-r from-orange-500 via-amber-500 to-yellow-500 font-semibold text-white shadow-md hover:from-orange-600 hover:via-amber-600 hover:to-yellow-600"><Plus className="mr-1.5 h-4 w-4" />New Ticket</Button>
            <Select value={status} onValueChange={setStatus}><SelectTrigger className="h-9 w-full min-w-[9rem] rounded-xl sm:w-44"><SelectValue placeholder="Filter status" /></SelectTrigger><SelectContent><SelectItem value="all">All statuses</SelectItem><SelectItem value="open">Open</SelectItem><SelectItem value="urgent">Urgent / High</SelectItem><SelectItem value="assigned">Assigned</SelectItem><SelectItem value="in_progress">In progress</SelectItem><SelectItem value="resolved">Resolved</SelectItem><SelectItem value="unverified">Needs Verification</SelectItem></SelectContent></Select>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-7xl space-y-6 p-3 pt-5 sm:p-4 md:p-8 md:pt-6">
        <div className="border-b border-orange-200 pb-4 dark:border-orange-700">
          <p className="text-sm font-medium text-orange-600 dark:text-orange-400">Operations control &amp; cost oversight</p>
          <h1 className="text-3xl font-bold tracking-tight text-gray-800 dark:text-gray-200">Technical Operations</h1>
          <p className="mt-2 max-w-3xl text-muted-foreground">
            Create, assign, track repairs, request ticket-linked repair funds with vendor proof, and enforce four-eyes verification before funds settle.
          </p>
        </div>

        {meta && !meta.hasActiveOperationsManager && (
          <Card className="rounded-2xl border-amber-300 bg-amber-50/90 dark:border-amber-800 dark:bg-amber-950/40">
            <CardContent className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
              <div className="flex items-center gap-2.5 text-amber-950 dark:text-amber-100">
                <ShieldCheck className="h-5 w-5 shrink-0 text-amber-600" />
                <span>
                  {meta.actingAsOperationsManager
                    ? "Acting Authority Enabled: No Operations Manager account is currently active, so you (General Manager) automatically cover Technical Operations routing and assignments."
                    : "Automatic Fallback Active: No Operations Manager account is currently active. Unassigned tickets automatically route to the General Manager."}
                </span>
              </div>
              <Badge variant="secondary">GM Technical Fallback Active</Badge>
            </CardContent>
          </Card>
        )}

        {isAuditorRole && (meta?.auditFlags?.length ?? 0) > 0 && (
          <Card className="rounded-2xl border-red-300 bg-red-50/85 dark:border-red-900 dark:bg-red-950/40">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-base text-red-900 dark:text-red-200">
                <ShieldAlert className="h-5 w-5 text-red-600" />
                Maintenance Spend &amp; Anti-Fraud Audit Alerts ({meta?.auditFlags.length})
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-1.5 text-xs text-red-950 dark:text-red-100">
              {meta?.auditFlags.map((flag, idx) => (
                <button
                  key={`${flag.ticketId}-${flag.code}-${idx}`}
                  type="button"
                  onClick={() => {
                    setStatus(flag.code === "UNVERIFIED_COMPLETION" ? "unverified" : "all");
                    if (flag.ticketNumber) setSearchQuery(flag.ticketNumber);
                  }}
                  className="flex w-full flex-wrap items-center justify-between gap-2 rounded-lg border border-red-200/80 bg-white/75 px-3 py-1.5 text-left transition-colors hover:bg-white dark:border-red-800/60 dark:bg-gray-900/50 dark:hover:bg-gray-900"
                >
                  <span className="flex flex-wrap items-center gap-2">
                    <Badge variant={flag.severity === "high" ? "destructive" : "secondary"}>{flag.code}</Badge>
                    <span>{flag.message}</span>
                  </span>
                  <span className="font-semibold text-red-700 underline-offset-2 hover:underline dark:text-red-300">
                    Inspect ticket →
                  </span>
                </button>
              ))}
            </CardContent>
          </Card>
        )}

        <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4" aria-label="Operations summary">
          {statCards.map(({ key, label, value, Icon }) => {
            const isActive = status === key;
            return (
              <Card
                key={label}
                role="button"
                tabIndex={0}
                onClick={() => setStatus((current) => (current === key ? "all" : key))}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setStatus((current) => (current === key ? "all" : key));
                  }
                }}
                className={`relative cursor-pointer overflow-hidden rounded-3xl border bg-white/70 shadow-sm backdrop-blur-sm transition-all duration-300 hover:scale-[1.02] hover:shadow-xl dark:bg-gray-800/70 ${
                  isActive
                    ? "border-orange-500 ring-2 ring-orange-500/40 dark:border-orange-400"
                    : "border-orange-200 dark:border-orange-700"
                }`}
              >
                <div className="absolute inset-0 bg-gradient-to-br from-orange-100/20 via-amber-100/20 to-yellow-100/20 dark:from-orange-900/20 dark:via-amber-900/20 dark:to-yellow-900/20" />
                <CardContent className="relative z-10 flex items-center justify-between p-5">
                  <div>
                    <p className="text-sm text-muted-foreground">{label}</p>
                    <p className="mt-1 text-2xl font-bold text-orange-700 dark:text-orange-300">{value}</p>
                  </div>
                  <Icon className="size-5 text-orange-600 dark:text-orange-400" aria-hidden="true" />
                </CardContent>
              </Card>
            );
          })}
        </section>

        {overview && (
          <section
            aria-label="Operations cost and control metrics"
            className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
          >
            <button
              type="button"
              onClick={() => setStatus((current) => (current === "unverified" ? "all" : "unverified"))}
              className={`flex items-center justify-between rounded-2xl border px-4 py-3 text-left text-xs transition-colors ${
                status === "unverified"
                  ? "border-blue-500 bg-blue-50/90 dark:border-blue-400 dark:bg-blue-950/40"
                  : "border-orange-200/80 bg-white/70 hover:bg-white dark:border-orange-800/70 dark:bg-gray-800/50"
              }`}
            >
              <div>
                <p className="text-muted-foreground">Awaiting Verification</p>
                <p className="mt-0.5 text-lg font-bold text-foreground">{overview.pendingVerificationTickets}</p>
              </div>
              <ShieldCheck className="h-4 w-4 text-blue-600 dark:text-blue-400" />
            </button>
            <div className="flex items-center justify-between rounded-2xl border border-orange-200/80 bg-white/70 px-4 py-3 text-xs dark:border-orange-800/70 dark:bg-gray-800/50">
              <div>
                <p className="text-muted-foreground">Submitted Expense Claims</p>
                <p className="mt-0.5 text-lg font-bold text-foreground">{overview.pendingRepairExpenses}</p>
              </div>
              <CircleDollarSign className="h-4 w-4 text-amber-600 dark:text-amber-400" />
            </div>
            <div className="flex items-center justify-between rounded-2xl border border-orange-200/80 bg-white/70 px-4 py-3 text-xs dark:border-orange-800/70 dark:bg-gray-800/50">
              <div>
                <p className="text-muted-foreground">Approved / Unpaid Repair Spend</p>
                <p className="mt-0.5 text-lg font-bold text-foreground">
                  GHS {Number(overview.approvedUnpaidExpenses ?? 0).toFixed(2)}
                </p>
              </div>
              {canViewFinanceLink && (
                <Link href="/expenses" className="font-semibold text-orange-700 underline dark:text-orange-300">
                  Settle →
                </Link>
              )}
            </div>
            <div className="flex items-center justify-between rounded-2xl border border-orange-200/80 bg-white/70 px-4 py-3 text-xs dark:border-orange-800/70 dark:bg-gray-800/50">
              <div>
                <p className="text-muted-foreground">Low-Stock Maintenance Supplies</p>
                <p className="mt-0.5 text-lg font-bold text-foreground">{overview.lowStockOpsSupplies}</p>
              </div>
              <PackageMinus className="h-4 w-4 text-sky-600 dark:text-sky-400" />
            </div>
          </section>
        )}

        <Card className="rounded-3xl border border-orange-200 bg-white/70 shadow-sm backdrop-blur-sm dark:border-orange-700 dark:bg-gray-800/70">
          <CardHeader className="flex flex-col gap-3 rounded-t-3xl bg-gradient-to-r from-orange-500/10 via-amber-500/10 to-yellow-500/10 sm:flex-row sm:items-center sm:justify-between">
            <CardTitle className="text-gray-800 dark:text-gray-200">Maintenance queue ({filteredTickets.length})</CardTitle>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-full sm:w-64">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search room, ticket #, issue..."
                  className="h-9 rounded-xl border-orange-200 bg-white/80 pl-9 text-sm dark:border-orange-700 dark:bg-gray-800/80"
                />
              </div>
              <Select value={severityFilter} onValueChange={setSeverityFilter}>
                <SelectTrigger className="h-9 w-36 rounded-xl border-orange-200 bg-white/80 dark:border-orange-700 dark:bg-gray-800/80">
                  <SelectValue placeholder="All severities" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All severities</SelectItem>
                  <SelectItem value="urgent">Urgent</SelectItem>
                  <SelectItem value="high">High</SelectItem>
                  <SelectItem value="normal">Normal</SelectItem>
                  <SelectItem value="low">Low</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </CardHeader>
          <CardContent className="pt-4">
            {loading ? (
              <p className="py-10 text-center text-muted-foreground">Loading maintenance issues…</p>
            ) : filteredTickets.length === 0 ? (
              <p className="py-10 text-center text-muted-foreground">No maintenance issues match this filter.</p>
            ) : (
              <div
                className="vertical-scroll-panel max-h-[min(64dvh,44rem)] space-y-3 pr-1.5"
                aria-label="Maintenance tickets list"
              >
                {filteredTickets.map((ticket) => {
                  const isClosed = ["resolved", "closed", "completed"].includes(ticket.status);
                  const isInProgress = ticket.status === "in_progress";
                  const linkedExpenses = expensesByTicket.get(ticket.id) ?? [];
                  const linkedSupplies = movementsByTicket.get(ticket.id) ?? [];
                  const estimate = Number(ticket.approved_budget ?? ticket.estimated_cost ?? 0);
                  const committed = Number(ticket.committed_expense_total ?? 0);
                  const paid = Number(ticket.paid_expense_total ?? 0);
                  const currentUserId = meta?.currentUser.id;
                  const activeRequesters = new Set(
                    linkedExpenses
                      .filter((e) => !["rejected", "cancelled"].includes(e.status) && e.requested_by)
                      .map((e) => String(e.requested_by)),
                  );
                  const isAssignee = Boolean(currentUserId && ticket.assigned_to === currentUserId);
                  const isExpenseRequester = Boolean(currentUserId && activeRequesters.has(currentUserId));
                  const canVerify = Boolean(currentUserId) && !isAssignee && !isExpenseRequester;
                  const eligibleVerifiers = (meta?.assignableStaff ?? []).filter(
                    (staff) =>
                      ["admin", "manager", "hotelManager", "operationsManager"].includes(staff.role) &&
                      staff.id !== ticket.assigned_to &&
                      !activeRequesters.has(staff.id),
                  );
                  const canReviseThisBudget =
                    canSetBudget &&
                    (meta?.currentUser.role !== "operationsManager" ||
                      linkedExpenses.filter((e) => !["rejected", "cancelled"].includes(e.status)).length === 0);

                  return (
                    <article
                      key={ticket.id}
                      className="flex flex-col gap-3 rounded-2xl border border-orange-200 bg-white/60 p-4 shadow-sm dark:border-orange-700 dark:bg-gray-800/50"
                    >
                      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                        <div className="flex gap-3">
                          <Building2 className="mt-1 size-5 shrink-0 text-orange-600 dark:text-orange-400" aria-hidden="true" />
                          <div className="space-y-1.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="font-semibold text-gray-900 dark:text-gray-100">
                                {ticket.ticket_number} · {ticket.room_number ? `Room ${ticket.room_number}` : "Restaurant / shared area"}
                              </p>
                              {(estimate > 0 || committed > 0) && (
                                <Badge variant="outline" className="text-xs">
                                  {estimate > 0 ? `Est GHS ${estimate.toFixed(2)} · ` : ""}
                                  Claimed GHS {committed.toFixed(2)} · Paid GHS {paid.toFixed(2)}
                                </Badge>
                              )}
                              {ticket.verified_by ? (
                                <Badge className="bg-emerald-600 text-white">
                                  <FileCheck2 className="mr-1 h-3 w-3" />
                                  Verified by {ticket.verified_by_name || "Reviewer"}
                                </Badge>
                              ) : (
                                isClosed && committed > 0 && (
                                  <Badge variant="destructive">Pending Independent Verification</Badge>
                                )
                              )}
                            </div>
                            <p className="text-sm text-foreground">{ticket.issue_description}</p>
                            {ticket.notes && (
                              <p className="rounded-lg border border-orange-200/70 bg-orange-50/60 px-2.5 py-1.5 text-xs text-orange-950 dark:border-orange-800/60 dark:bg-orange-950/30 dark:text-orange-200">
                                <span className="font-semibold">Notes:</span> {ticket.notes}
                              </p>
                            )}
                            {ticket.completion_proof_url && (
                              <a
                                href={ticket.completion_proof_url}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 underline dark:text-emerald-300"
                              >
                                <Paperclip className="h-3 w-3" /> View completion photo proof
                              </a>
                            )}
                            <p className="text-xs text-muted-foreground">
                              Created {new Date(ticket.created_at).toLocaleDateString()}
                              {ticket.created_by_name ? ` by ${ticket.created_by_name}` : ""} ·{" "}
                              {ticket.assigned_to_name ? `Assigned to ${ticket.assigned_to_name}` : "Unassigned"}
                              {ticket.completed_at ? ` · Resolved ${new Date(ticket.completed_at).toLocaleString()}` : ""}
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 pl-8 md:pl-0">
                          <Badge variant={ticket.severity === "urgent" || ticket.severity === "high" ? "destructive" : "secondary"}>
                            {ticket.severity}
                          </Badge>
                          <Badge variant="outline">{ticket.status.replace("_", " ")}</Badge>

                          {!isClosed && canRequestRepairExpense && (
                            <Button
                              variant="outline"
                              size="sm"
                              className="min-h-9 rounded-xl border-amber-300 bg-amber-50/70 text-amber-900 hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200"
                              onClick={() => {
                                setExpenseTicket(ticket);
                                setExpenseForm({
                                  title: `${ticket.ticket_number} Repair`,
                                  vendor: "",
                                  amount: estimate > 0 ? String(Math.max(0, estimate - committed) || estimate) : "",
                                  paymentMethod: "mobile_money",
                                  repairStage: "parts",
                                  description: ticket.issue_description,
                                  quoteUrl: "",
                                });
                              }}
                            >
                              <CircleDollarSign className="mr-1 h-3.5 w-3.5" />
                              Request Expense
                            </Button>
                          )}

                          {!isClosed && canRequestRepairExpense && (
                            <Button
                              variant="outline"
                              size="sm"
                              className="min-h-9 rounded-xl border-sky-300 bg-sky-50/70 text-sky-900 hover:bg-sky-100 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-200"
                              onClick={() => {
                                const first = supplies[0];
                                setSupplyTicket(ticket);
                                setSupplyForm({
                                  inventoryId: first?.id || "",
                                  quantity: "1",
                                  unit: first?.unit || "",
                                  notes: "",
                                });
                              }}
                            >
                              <PackageMinus className="mr-1 h-3.5 w-3.5" />
                              Deduct Stock
                            </Button>
                          )}

                          {!isClosed && !isInProgress && (
                            <Button
                              variant="outline"
                              size="sm"
                              className="min-h-9 rounded-xl border-orange-200 hover:bg-orange-50 dark:border-orange-700"
                              onClick={() => void updateTicket(ticket.id, { status: "in_progress" }, "Ticket marked In Progress")}
                            >
                              <Play className="mr-1 h-3.5 w-3.5 text-orange-600" />
                              Start Work
                            </Button>
                          )}

                          {!isClosed && (
                            <Button
                              variant="outline"
                              size="sm"
                              className="min-h-9 rounded-xl border-emerald-300 bg-emerald-50/70 text-emerald-800 hover:bg-emerald-100 dark:border-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-200"
                              onClick={() => void updateTicket(ticket.id, { status: "resolved" }, "Ticket marked as resolved")}
                            >
                              <CheckCircle2 className="mr-1 h-4 w-4" />
                              Resolve
                            </Button>
                          )}

                          {!ticket.verified_by && canVerify && (isClosed || committed > 0) && (
                            <Button
                              variant="outline"
                              size="sm"
                              className="min-h-9 rounded-xl border-blue-300 bg-blue-50/70 text-blue-900 hover:bg-blue-100 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-200"
                              onClick={() => {
                                setVerifyTicket(ticket);
                                setCompletionProofUrl(ticket.completion_proof_url || "");
                              }}
                            >
                              <ShieldCheck className="mr-1 h-4 w-4" />
                              Verify Work
                            </Button>
                          )}

                          {canReviseThisBudget && (
                            <Button
                              variant="outline"
                              size="sm"
                              className="min-h-9 rounded-xl border-orange-200 hover:bg-orange-50 dark:border-orange-700"
                              onClick={() => {
                                setBudgetTicket(ticket);
                                setBudgetForm({
                                  estimatedCost:
                                    ticket.estimated_cost !== null && ticket.estimated_cost !== undefined
                                      ? String(ticket.estimated_cost)
                                      : "",
                                  approvedBudget:
                                    ticket.approved_budget !== null && ticket.approved_budget !== undefined
                                      ? String(ticket.approved_budget)
                                      : "",
                                });
                              }}
                            >
                              <CircleDollarSign className="mr-1 h-3.5 w-3.5" />
                              {estimate > 0 ? "Revise Budget" : "Set Budget"}
                            </Button>
                          )}

                          {isClosed && (
                            <Button
                              variant="outline"
                              size="sm"
                              className="min-h-9 rounded-xl"
                              onClick={() => void updateTicket(ticket.id, { status: "open" }, "Ticket reopened")}
                            >
                              <RotateCcw className="mr-1 h-3.5 w-3.5" />
                              Reopen
                            </Button>
                          )}

                          {canAssignTickets && (meta?.assignableStaff?.length ?? 0) > 0 && !isClosed && (
                            <Select
                              value={ticket.assigned_to || "__unassigned__"}
                              onValueChange={(assigneeId) =>
                                void updateTicket(
                                  ticket.id,
                                  { assignedTo: assigneeId === "__unassigned__" ? null : assigneeId },
                                  "Ticket assignee updated",
                                )
                              }
                            >
                              <SelectTrigger className="h-9 w-44 rounded-xl text-xs">
                                <SelectValue placeholder="Reassign..." />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="__unassigned__">Unassigned</SelectItem>
                                {meta?.assignableStaff.map((staff) => (
                                  <SelectItem key={staff.id} value={staff.id}>
                                    {staff.name} ({staff.role})
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          )}

                          <Button
                            variant="ghost"
                            size="sm"
                            className="min-h-9 rounded-xl text-xs"
                            onClick={() => {
                              if (editingNotesId === ticket.id) {
                                setEditingNotesId(null);
                              } else {
                                setEditingNotesId(ticket.id);
                                setNotesDraft(ticket.notes || "");
                              }
                            }}
                          >
                            {ticket.notes ? "Edit Note" : "+ Note"}
                          </Button>

                          {canDeleteTickets && Number(ticket.expense_count ?? 0) === 0 && !isClosed && (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="min-h-9 rounded-xl text-xs text-destructive hover:bg-destructive/10"
                              onClick={() => void deleteTicket(ticket)}
                            >
                              <Trash2 className="mr-1 h-3.5 w-3.5" />
                              Delete
                            </Button>
                          )}
                        </div>
                      </div>

                      {!ticket.verified_by && (isClosed || committed > 0) && !canVerify && (
                        <div className="rounded-xl border border-amber-300/80 bg-amber-50/75 px-3 py-2 text-xs text-amber-950 dark:border-amber-800/70 dark:bg-amber-950/30 dark:text-amber-100">
                          <span className="font-semibold">Independent Verification Lock: </span>
                          {isAssignee && isExpenseRequester
                            ? "You are both assigned to this ticket and requested its expense."
                            : isAssignee
                              ? "You are assigned to this ticket, so four-eyes control requires an independent reviewer."
                              : "You submitted a repair expense on this ticket, so another manager/admin must sign off."}{" "}
                          {eligibleVerifiers.length > 0 ? (
                            <span>
                              Eligible sign-off account(s):{" "}
                              <strong>{eligibleVerifiers.map((v) => v.name).join(", ")}</strong>.
                            </span>
                          ) : (
                            <span>An independent Admin or Hotel Manager must sign off.</span>
                          )}
                        </div>
                      )}

                      {linkedExpenses.length > 0 && (
                        <div className="rounded-xl border border-orange-200/70 bg-orange-50/40 p-2.5 text-xs dark:border-orange-800/60 dark:bg-gray-900/40">
                          <p className="mb-1.5 font-semibold text-orange-900 dark:text-orange-200">
                            Linked Repair Expenses ({linkedExpenses.length})
                          </p>
                          <div className="space-y-1">
                            {linkedExpenses.map((exp) => (
                              <div key={exp.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white/80 px-2.5 py-1.5 dark:bg-gray-800/70">
                                <span>
                                  <span className="font-medium">{exp.title}</span> · Vendor:{" "}
                                  <span className="font-medium">{exp.vendor || "N/A"}</span> ·{" "}
                                  <span className="uppercase">{(exp.payment_method || "cash").replace("_", " ")}</span> ·{" "}
                                  <span className="font-semibold">GHS {Number(exp.amount).toFixed(2)}</span>
                                  {exp.requester_name ? ` (Req: ${exp.requester_name})` : ""}
                                </span>
                                <span className="flex items-center gap-2">
                                  {(exp.receipt_url || exp.quote_url) && (
                                    <a
                                      href={exp.receipt_url || exp.quote_url || "#"}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="inline-flex items-center gap-1 text-orange-700 underline dark:text-orange-300"
                                    >
                                      <Paperclip className="h-3 w-3" />
                                      {exp.receipt_url ? "Receipt" : "Quote"}
                                    </a>
                                  )}
                                  <Badge variant={exp.status === "paid" ? "default" : exp.status === "rejected" || exp.status === "cancelled" ? "destructive" : "secondary"}>
                                    {exp.status}
                                  </Badge>
                                  {exp.status === "submitted" && (exp.requested_by === currentUserId || meta?.currentUser?.role === "admin") && (
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      className="h-6 px-2 text-[11px]"
                                      onClick={() => void withdrawRepairExpense(ticket.id, exp.id)}
                                    >
                                      Withdraw
                                    </Button>
                                  )}
                                </span>
                                {exp.status === "approved" && Number(exp.amount) > 100 && !exp.receipt_url && (
                                  <p className="w-full text-[11px] font-medium text-amber-800 dark:text-amber-200">
                                    Approved — awaiting vendor receipt upload &amp; payout settlement
                                    {canViewFinanceLink ? (
                                      <>
                                        {" "}in{" "}
                                        <Link href="/expenses" className="underline">
                                          Repair Expenses
                                        </Link>
                                      </>
                                    ) : "."}
                                  </p>
                                )}
                                {exp.status === "rejected" && exp.rejection_reason && (
                                  <p className="w-full text-[11px] font-medium text-red-700 dark:text-red-300">
                                    Rejection reason: {exp.rejection_reason}
                                  </p>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {linkedSupplies.length > 0 && (
                        <div className="rounded-xl border border-sky-200/70 bg-sky-50/40 p-2.5 text-xs dark:border-sky-800/60 dark:bg-sky-950/20">
                          <p className="mb-1.5 font-semibold text-sky-900 dark:text-sky-200">
                            Issued In-House Parts / Supplies ({linkedSupplies.length})
                          </p>
                          <div className="space-y-1">
                            {linkedSupplies.map((mv) => (
                              <div key={mv.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white/80 px-2.5 py-1.5 dark:bg-gray-800/70">
                                <span>
                                  <span className="font-medium">{mv.item_name}</span> · Deducted{" "}
                                  <span className="font-semibold">{Math.abs(Number(mv.quantity_delta))} {mv.stock_unit}</span>
                                  {mv.actor_name ? ` · By ${mv.actor_name}` : ""}
                                </span>
                                <span className="text-muted-foreground">{mv.reason || "Maintenance issue"}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {editingNotesId === ticket.id && (
                        <div className="mt-2 flex flex-col gap-2 border-t border-orange-200/60 pt-3 sm:flex-row sm:items-center dark:border-orange-800/60">
                          <Input
                            value={notesDraft}
                            onChange={(e) => setNotesDraft(e.target.value)}
                            placeholder="Add technician progress or resolution notes..."
                            className="h-9 flex-1 rounded-xl bg-background text-sm"
                          />
                          <div className="flex gap-2">
                            <Button
                              size="sm"
                              className="rounded-xl bg-orange-500 text-white hover:bg-orange-600"
                              onClick={() => void updateTicket(ticket.id, { notes: notesDraft.trim() || null }, "Ticket notes saved")}
                            >
                              Save Note
                            </Button>
                            <Button size="sm" variant="outline" className="rounded-xl" onClick={() => setEditingNotesId(null)}>
                              Cancel
                            </Button>
                          </div>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Create Maintenance Ticket Dialog */}
        <Dialog open={showNewTicketDialog} onOpenChange={setShowNewTicketDialog}>
          <DialogContent className="unit-selector-scroll-viewport w-[calc(100vw-1.25rem)] sm:w-full max-h-[90dvh] sm:max-w-xl overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Create Maintenance Ticket</DialogTitle>
              <DialogDescription>Report a repair or technical issue across hotel rooms, kitchen, or shared areas.</DialogDescription>
            </DialogHeader>
            <div className="grid gap-4">
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Label htmlFor="operations-room">Room Number / Facility Area</Label>
                    <button
                      type="button"
                      onClick={() => void loadRooms()}
                      className="inline-flex items-center gap-1 rounded-md border border-orange-200 bg-white/80 px-2 py-0.5 text-[11px] font-medium text-orange-700 hover:bg-orange-50 dark:border-orange-800 dark:bg-gray-800/80 dark:text-orange-300"
                      title="Refresh hotel rooms list"
                    >
                      <RotateCcw className={`h-3 w-3 ${roomsLoading ? "animate-spin" : ""}`} />
                      {roomsLoading ? "Loading..." : `Refresh (${activeRooms.length} rooms)`}
                    </button>
                  </div>
                  {ticketForm.roomNumber && (
                    <Badge variant="outline" className="border-orange-300 bg-orange-50 text-orange-800 dark:border-orange-700 dark:bg-orange-950/50 dark:text-orange-200">
                      Selected: {isSharedSelection ? SHARED_AREAS[ticketForm.roomNumber] || "Shared Area" : `Room ${ticketForm.roomNumber}`}
                    </Badge>
                  )}
                </div>

                <select
                  id="operations-room"
                  value={ticketForm.roomNumber}
                  onChange={(event) => selectLocation(event.target.value)}
                  className="h-10 w-full rounded-lg border border-orange-200 bg-background px-3 text-sm dark:border-orange-800"
                >
                  <option value="">Select a room or facility area</option>
                  <optgroup label={`Available Hotel Rooms (${availableRooms.length})`}>
                    {availableRooms.map((room) => (
                      <option key={room.id} value={room.room_number}>
                        Room {room.room_number}{room.room_type_name ? ` — ${room.room_type_name}` : ""} (Available)
                      </option>
                    ))}
                  </optgroup>
                  {otherExistingRooms.length > 0 && (
                    <optgroup label={`Occupied / Other Hotel Rooms (${otherExistingRooms.length})`}>
                      {otherExistingRooms.map((room) => (
                        <option key={room.id} value={room.room_number}>
                          Room {room.room_number}{room.room_type_name ? ` — ${room.room_type_name}` : ""} ({room.status})
                        </option>
                      ))}
                    </optgroup>
                  )}
                  <optgroup label="Restaurant & Shared Facilities">
                    <option value="shared:Kitchen Equipment & Prep">Kitchen Equipment &amp; Prep Area</option>
                    <option value="shared:Restaurant Dining & Bar">Restaurant Dining &amp; Bar</option>
                    <option value="shared:Event Hall & Grounds">Event Hall &amp; Grounds</option>
                    <option value="shared:Generator / Electrical">Generator / Electrical / Power</option>
                    <option value="shared:Plumbing / Water Supply">Plumbing / Water Supply</option>
                    <option value="shared">General Shared Area</option>
                  </optgroup>
                </select>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      { id: "all", label: `All (${activeRooms.length + Object.keys(SHARED_AREAS).length})` },
                      { id: "available", label: `Available Rooms (${availableRooms.length})` },
                      { id: "rooms", label: `All Rooms (${activeRooms.length})` },
                      { id: "shared", label: "Shared Facilities (6)" },
                    ].map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setLocationTab(tab.id as "all" | "available" | "rooms" | "shared")}
                        className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                          locationTab === tab.id
                            ? "bg-orange-500 text-white shadow-sm"
                            : "border border-orange-200 bg-white/80 text-muted-foreground hover:bg-orange-50 dark:border-orange-800 dark:bg-gray-800/80"
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                  <div className="relative w-full sm:w-44">
                    <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                    <input
                      type="text"
                      value={locationSearch}
                      onChange={(e) => setLocationSearch(e.target.value)}
                      placeholder="Filter room # or area..."
                      className="h-8 w-full rounded-lg border border-orange-200 bg-background pl-8 pr-2.5 text-xs dark:border-orange-800"
                    />
                  </div>
                </div>

                <div
                  role="listbox"
                  aria-label="Scrollable Room Number and Facility Area list"
                  className="unit-selector-scroll-viewport max-h-56 overflow-y-scroll rounded-xl border border-orange-200/80 bg-white/70 p-2 pr-1.5 shadow-inner dark:border-orange-800/80 dark:bg-gray-900/50"
                >
                  <div className="space-y-2">
                    {locationTab !== "shared" && (
                      <div className="space-y-1">
                        <p className="px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                          Available Hotel Rooms ({availableRooms.length})
                        </p>
                        {availableRooms
                          .filter((room) => {
                            const q = locationSearch.trim().toLowerCase();
                            if (!q) return true;
                            return `room ${room.room_number} ${room.room_type_name || ""} floor ${room.floor ?? ""} ${room.building ?? ""}`.toLowerCase().includes(q);
                          })
                          .map((room) => {
                            const isSelected = ticketForm.roomNumber === room.room_number;
                            const openCount = openTicketsByRoom.get(room.room_number)?.length ?? 0;
                            return (
                              <button
                                key={room.id}
                                type="button"
                                role="option"
                                aria-selected={isSelected}
                                onClick={() => selectLocation(room.room_number)}
                                className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
                                  isSelected
                                    ? "bg-orange-500 font-semibold text-white"
                                    : "hover:bg-orange-100/70 dark:hover:bg-orange-950/40"
                                }`}
                              >
                                <span>
                                  Room {room.room_number}
                                  {room.room_type_name ? ` · ${room.room_type_name}` : ""}
                                  {room.floor ? ` (Floor ${room.floor})` : ""}
                                </span>
                                <span className="flex items-center gap-1.5">
                                  {openCount > 0 && (
                                    <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium ${isSelected ? "bg-white/25 text-white" : "bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300"}`}>
                                      {openCount} open
                                    </span>
                                  )}
                                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${isSelected ? "bg-white/20 text-white" : "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"}`}>
                                    Available
                                  </span>
                                </span>
                              </button>
                            );
                          })}
                        {availableRooms.length === 0 && (
                          <p className="px-2 py-1 text-xs text-muted-foreground">
                            {roomsLoading ? "Loading hotel rooms…" : "No available rooms right now."}
                          </p>
                        )}
                      </div>
                    )}

                    {(locationTab === "all" || locationTab === "rooms") && otherExistingRooms.length > 0 && (
                      <div className="space-y-1 pt-1">
                        <p className="px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-orange-700 dark:text-orange-400">
                          Occupied / Other Existing Rooms ({otherExistingRooms.length})
                        </p>
                        {otherExistingRooms
                          .filter((room) => {
                            const q = locationSearch.trim().toLowerCase();
                            if (!q) return true;
                            return `room ${room.room_number} ${room.room_type_name || ""} ${room.status} floor ${room.floor ?? ""} ${room.building ?? ""}`.toLowerCase().includes(q);
                          })
                          .map((room) => {
                            const isSelected = ticketForm.roomNumber === room.room_number;
                            const openCount = openTicketsByRoom.get(room.room_number)?.length ?? 0;
                            return (
                              <button
                                key={room.id}
                                type="button"
                                role="option"
                                aria-selected={isSelected}
                                onClick={() => selectLocation(room.room_number)}
                                className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
                                  isSelected
                                    ? "bg-orange-500 font-semibold text-white"
                                    : "hover:bg-orange-100/70 dark:hover:bg-orange-950/40"
                                }`}
                              >
                                <span>
                                  Room {room.room_number}
                                  {room.room_type_name ? ` · ${room.room_type_name}` : ""}
                                  {room.floor ? ` (Floor ${room.floor})` : ""}
                                </span>
                                <span className="flex items-center gap-1.5">
                                  {openCount > 0 && (
                                    <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium ${isSelected ? "bg-white/25 text-white" : "bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300"}`}>
                                      {openCount} open
                                    </span>
                                  )}
                                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium capitalize ${isSelected ? "bg-white/20 text-white" : "bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-300"}`}>
                                    {room.status}
                                  </span>
                                </span>
                              </button>
                            );
                          })}
                      </div>
                    )}

                    {(locationTab === "all" || locationTab === "shared") && (
                      <div className="space-y-1 pt-1">
                        <p className="px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                          Restaurant &amp; Shared Facilities
                        </p>
                        {Object.entries(SHARED_AREAS)
                          .filter(([, label]) => {
                            const q = locationSearch.trim().toLowerCase();
                            return !q || label.toLowerCase().includes(q);
                          })
                          .map(([key, label]) => {
                            const isSelected = ticketForm.roomNumber === key;
                            return (
                              <button
                                key={key}
                                type="button"
                                role="option"
                                aria-selected={isSelected}
                                onClick={() => selectLocation(key)}
                                className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
                                  isSelected
                                    ? "bg-orange-500 font-semibold text-white"
                                    : "hover:bg-orange-100/70 dark:hover:bg-orange-950/40"
                                }`}
                              >
                                <span>{label}</span>
                                <span className={`rounded-full px-2 py-0.5 text-[10px] ${isSelected ? "bg-white/20 text-white" : "bg-muted text-muted-foreground"}`}>
                                  Facility
                                </span>
                              </button>
                            );
                          })}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <Label htmlFor="operations-issue">Issue Description</Label>
                  <span className="text-[11px] text-muted-foreground">Quick templates:</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_ISSUE_TEMPLATES.map((tpl) => (
                    <button
                      key={tpl.label}
                      type="button"
                      onClick={() =>
                        setTicketForm((prev) => ({
                          ...prev,
                          issueDescription: prev.issueDescription.trim()
                            ? `${prev.issueDescription.trim()} — ${tpl.text}`
                            : tpl.text,
                          severity: tpl.severity,
                          markRoomMaintenance:
                            Boolean(prev.roomNumber) &&
                            !prev.roomNumber.startsWith("shared") &&
                            ["urgent", "high"].includes(tpl.severity),
                        }))
                      }
                      className="rounded-lg border border-orange-200 bg-orange-50/70 px-2.5 py-1 text-xs font-medium text-orange-900 transition-colors hover:bg-orange-100 dark:border-orange-800 dark:bg-orange-950/40 dark:text-orange-200"
                    >
                      + {tpl.label}
                    </button>
                  ))}
                </div>
                <textarea
                  id="operations-issue"
                  value={ticketForm.issueDescription}
                  onChange={(event) => setTicketForm({ ...ticketForm, issueDescription: event.target.value })}
                  className="min-h-24 w-full rounded-lg border bg-background px-3 py-2 text-sm"
                  placeholder="Describe the repair or technical issue..."
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label htmlFor="operations-severity">Severity</Label>
                  <select
                    id="operations-severity"
                    value={ticketForm.severity}
                    onChange={(event) => {
                      const nextSeverity = event.target.value;
                      setTicketForm((prev) => ({
                        ...prev,
                        severity: nextSeverity,
                        markRoomMaintenance:
                          Boolean(prev.roomNumber) &&
                          !prev.roomNumber.startsWith("shared") &&
                          ["urgent", "high"].includes(nextSeverity),
                      }));
                    }}
                    className="h-10 w-full rounded-lg border bg-background px-3 text-sm"
                  >
                    <option value="low">Low</option>
                    <option value="normal">Normal</option>
                    <option value="high">High</option>
                    <option value="urgent">Urgent</option>
                  </select>
                </div>

                <div>
                  <Label htmlFor="operations-estimate">Estimated Repair Cost (GHS, optional)</Label>
                  <Input
                    id="operations-estimate"
                    type="number"
                    min="0"
                    step="0.01"
                    value={ticketForm.estimatedCost}
                    onChange={(e) => setTicketForm({ ...ticketForm, estimatedCost: e.target.value })}
                    placeholder="e.g. 250.00 (caps expense claims)"
                  />
                </div>
              </div>

              {canAssignTickets && (meta?.assignableStaff?.length ?? 0) > 0 && (
                <div>
                  <Label htmlFor="operations-assignee">Assign To (optional — defaults to {meta?.hasActiveOperationsManager ? "Operations Manager" : "General Manager"})</Label>
                  <select
                    id="operations-assignee"
                    value={ticketForm.assignedTo}
                    onChange={(e) => setTicketForm({ ...ticketForm, assignedTo: e.target.value })}
                    className="h-10 w-full rounded-lg border bg-background px-3 text-sm"
                  >
                    <option value="">
                      Auto-route ({meta?.hasActiveOperationsManager ? "Operations Manager" : "General Manager — Acting Ops"})
                    </option>
                    {meta?.assignableStaff.map((staff) => (
                      <option key={staff.id} value={staff.id}>
                        {staff.name} ({staff.role})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {ticketForm.roomNumber && !isSharedSelection && (
                <div className="space-y-2">
                  <label className="flex items-center gap-2 rounded-lg border border-orange-200 bg-orange-50/60 px-3 py-2 text-sm dark:border-orange-800 dark:bg-orange-950/30">
                    <input
                      type="checkbox"
                      checked={ticketForm.markRoomMaintenance}
                      onChange={(e) => setTicketForm({ ...ticketForm, markRoomMaintenance: e.target.checked })}
                    />
                    <span>Place Room {ticketForm.roomNumber} in Maintenance status until resolved</span>
                  </label>
                  {selectedRoomObj?.status === "occupied" && (
                    <p className="rounded-lg border border-amber-300 bg-amber-50/80 px-3 py-1.5 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                      Note: Room {ticketForm.roomNumber} is currently occupied. Please coordinate access timing with Front Desk before entering.
                    </p>
                  )}
                  {selectedRoomOpenTickets.length > 0 && (
                    <div className="rounded-lg border border-red-200 bg-red-50/80 px-3 py-2 text-xs text-red-900 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">
                      <p className="font-semibold">
                        Existing Open Ticket{selectedRoomOpenTickets.length > 1 ? "s" : ""} on Room {ticketForm.roomNumber}:
                      </p>
                      <ul className="mt-1 list-disc space-y-0.5 pl-4">
                        {selectedRoomOpenTickets.slice(0, 3).map((openTicket) => (
                          <li key={openTicket.id}>
                            <span className="font-medium">{openTicket.ticket_number}:</span> {openTicket.issue_description} ({openTicket.status.replace("_", " ")})
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              <div>
                <Label htmlFor="operations-notes">Technician / Handover Notes</Label>
                <textarea
                  id="operations-notes"
                  value={ticketForm.notes}
                  onChange={(event) => setTicketForm({ ...ticketForm, notes: event.target.value })}
                  className="min-h-20 w-full rounded-lg border bg-background px-3 py-2 text-sm"
                  placeholder="Parts needed, access instructions, or contractor details..."
                />
              </div>
            </div>
            <div className="flex justify-end gap-3 pt-4">
              <Button variant="outline" onClick={() => setShowNewTicketDialog(false)}>Cancel</Button>
              <Button onClick={createTicket} disabled={savingTicket} className="rounded-2xl bg-gradient-to-r from-orange-500 via-amber-500 to-yellow-500 hover:from-orange-600 hover:via-amber-600 hover:to-yellow-600 text-white shadow-md font-semibold">
                {savingTicket ? "Creating…" : "Create Ticket"}
              </Button>
            </div>
          </DialogContent>
        </Dialog>

        {/* Request Ticket-Linked Repair Expense Dialog */}
        <Dialog open={Boolean(expenseTicket)} onOpenChange={(open) => { if (!open) setExpenseTicket(null); }}>
          <DialogContent className="w-[calc(100vw-1.25rem)] sm:max-w-lg max-h-[90dvh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Request Repair Expense ({expenseTicket?.ticket_number})</DialogTitle>
              <DialogDescription>
                Every repair claim is locked to this ticket and reviewed by Finance / General Manager. Cash payouts are capped at GHS 200; claims over GHS 100 require a quote or receipt attachment.
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-3">
              <div>
                <Label htmlFor="repair-exp-title">Repair / Parts Item</Label>
                <Input
                  id="repair-exp-title"
                  value={expenseForm.title}
                  onChange={(e) => setExpenseForm({ ...expenseForm, title: e.target.value })}
                  placeholder="e.g. Split AC capacitor & refrigerant refill"
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label htmlFor="repair-exp-vendor">Vendor / Technician Payee</Label>
                  <Input
                    id="repair-exp-vendor"
                    value={expenseForm.vendor}
                    onChange={(e) => setExpenseForm({ ...expenseForm, vendor: e.target.value })}
                    placeholder="Supplier or technician name"
                  />
                </div>
                <div>
                  <Label htmlFor="repair-exp-amount">Amount (GHS)</Label>
                  <Input
                    id="repair-exp-amount"
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={expenseForm.amount}
                    onChange={(e) => setExpenseForm({ ...expenseForm, amount: e.target.value })}
                  />
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label>Disbursement Method</Label>
                  <Select value={expenseForm.paymentMethod} onValueChange={(v) => setExpenseForm({ ...expenseForm, paymentMethod: v })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="mobile_money">Mobile Money (Vendor Direct)</SelectItem>
                      <SelectItem value="bank_transfer">Bank Transfer (Vendor Direct)</SelectItem>
                      <SelectItem value="card">Corporate Card</SelectItem>
                      <SelectItem value="cash">Petty Cash (Max GHS 200)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label>Repair Stage</Label>
                  <Select value={expenseForm.repairStage} onValueChange={(v) => setExpenseForm({ ...expenseForm, repairStage: v })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="parts">Spare Parts / Materials</SelectItem>
                      <SelectItem value="labour">Technician Labour</SelectItem>
                      <SelectItem value="estimate">Pro-forma / Deposit</SelectItem>
                      <SelectItem value="final_completion">Final Settlement</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div>
                <Label htmlFor="repair-exp-file">Quote / Receipt Attachment (JPG, PNG, WebP, PDF)</Label>
                <Input
                  id="repair-exp-file"
                  type="file"
                  accept="image/jpeg,image/png,image/webp,application/pdf"
                  disabled={uploadingEvidence}
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    setUploadingEvidence(true);
                    const url = await uploadAttachment(file, "quote");
                    setUploadingEvidence(false);
                    if (url) setExpenseForm((prev) => ({ ...prev, quoteUrl: url }));
                  }}
                />
                {expenseForm.quoteUrl && (
                  <p className="mt-1 text-xs text-emerald-700 dark:text-emerald-300">
                    Attachment uploaded cleanly.
                  </p>
                )}
              </div>
              <div>
                <Label htmlFor="repair-exp-notes">Justification &amp; Scope</Label>
                <textarea
                  id="repair-exp-notes"
                  value={expenseForm.description}
                  onChange={(e) => setExpenseForm({ ...expenseForm, description: e.target.value })}
                  className="min-h-20 w-full rounded-lg border bg-background px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div className="flex justify-end gap-3 pt-2">
              <Button variant="outline" onClick={() => setExpenseTicket(null)}>Cancel</Button>
              <Button onClick={submitRepairExpense} disabled={savingExpense || uploadingEvidence}>
                {savingExpense ? "Submitting…" : uploadingEvidence ? "Uploading…" : "Submit for Approval"}
              </Button>
            </div>
          </DialogContent>
        </Dialog>

        {/* Independent Completion Verification Dialog */}
        <Dialog open={Boolean(verifyTicket)} onOpenChange={(open) => { if (!open) setVerifyTicket(null); }}>
          <DialogContent className="w-[calc(100vw-1.25rem)] sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Verify Repair Completion ({verifyTicket?.ticket_number})</DialogTitle>
              <DialogDescription>
                Independent sign-off confirms the repaired asset works physically before closing financial audit checks.
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-3">
              <div>
                <Label htmlFor="verify-proof-file">After-Repair Photo Proof (optional)</Label>
                <Input
                  id="verify-proof-file"
                  type="file"
                  accept="image/jpeg,image/png,image/webp,application/pdf"
                  disabled={uploadingProof}
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    setUploadingProof(true);
                    const url = await uploadAttachment(file, "completion");
                    setUploadingProof(false);
                    if (url) setCompletionProofUrl(url);
                  }}
                />
                {completionProofUrl && (
                  <p className="mt-1 text-xs text-emerald-700 dark:text-emerald-300">
                    Verification photo attached.
                  </p>
                )}
              </div>
            </div>
            <div className="flex justify-end gap-3 pt-2">
              <Button variant="outline" onClick={() => setVerifyTicket(null)}>Cancel</Button>
              <Button onClick={submitCompletionVerification} disabled={verifyingTicket || uploadingProof}>
                {verifyingTicket ? "Saving…" : "Confirm Physical Completion"}
              </Button>
            </div>
          </DialogContent>
        </Dialog>

        {/* Deduct In-House Maintenance Stock / Spare Parts Dialog */}
        <Dialog open={Boolean(supplyTicket)} onOpenChange={(open) => { if (!open) setSupplyTicket(null); }}>
          <DialogContent className="w-[calc(100vw-1.25rem)] sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Deduct Maintenance Stock ({supplyTicket?.ticket_number})</DialogTitle>
              <DialogDescription>
                Issue existing in-house spare parts or operational supplies directly from Inventory without creating duplicate cash expenses.
              </DialogDescription>
            </DialogHeader>
            {supplies.length === 0 ? (
              <p className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
                No operational, maintenance, or shared supplies are currently listed in Inventory. Ask Inventory / Restaurant Manager to stock operational supply items first.
              </p>
            ) : (
              <div className="grid gap-3">
                <div>
                  <Label htmlFor="maint-supply-item">Supply / Spare Part Item</Label>
                  <select
                    id="maint-supply-item"
                    value={supplyForm.inventoryId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      const picked = supplies.find((s) => s.id === nextId);
                      setSupplyForm((prev) => ({
                        ...prev,
                        inventoryId: nextId,
                        unit: picked?.unit || "",
                      }));
                    }}
                    className="h-10 w-full rounded-lg border bg-background px-3 text-sm"
                  >
                    <option value="">Select stock item...</option>
                    {supplies.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} — {Number(s.quantity)} {s.unit} ({s.department_scope || "shared"})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <Label htmlFor="maint-supply-qty">Quantity Used</Label>
                    <Input
                      id="maint-supply-qty"
                      type="number"
                      min="0.01"
                      step="0.01"
                      value={supplyForm.quantity}
                      onChange={(e) => setSupplyForm((prev) => ({ ...prev, quantity: e.target.value }))}
                    />
                  </div>
                  <div>
                    <Label htmlFor="maint-supply-unit">Unit</Label>
                    <Input
                      id="maint-supply-unit"
                      value={supplyForm.unit}
                      onChange={(e) => setSupplyForm((prev) => ({ ...prev, unit: e.target.value }))}
                      placeholder="e.g. unit, pack, litre"
                    />
                  </div>
                </div>
                <div>
                  <Label htmlFor="maint-supply-notes">Usage Note (optional)</Label>
                  <Input
                    id="maint-supply-notes"
                    value={supplyForm.notes}
                    onChange={(e) => setSupplyForm((prev) => ({ ...prev, notes: e.target.value }))}
                    placeholder="e.g. Replaced 2 ceiling LED bulbs"
                  />
                </div>
              </div>
            )}
            <div className="flex justify-end gap-3 pt-2">
              <Button variant="outline" onClick={() => setSupplyTicket(null)}>Cancel</Button>
              <Button onClick={submitSupplyDeduction} disabled={deductingSupply || supplies.length === 0 || !supplyForm.inventoryId}>
                {deductingSupply ? "Deducting…" : "Confirm Stock Deduction"}
              </Button>
            </div>
          </DialogContent>
        </Dialog>

        {/* Set / Revise Maintenance Ticket Budget Dialog */}
        <Dialog open={Boolean(budgetTicket)} onOpenChange={(open) => { if (!open) setBudgetTicket(null); }}>
          <DialogContent className="w-[calc(100vw-1.25rem)] sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Update Ticket Budget ({budgetTicket?.ticket_number})</DialogTitle>
              <DialogDescription>
                Set an estimate and approved budget ceiling. Committed claims currently total GHS{" "}
                {Number(budgetTicket?.committed_expense_total ?? 0).toFixed(2)}.
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-3">
              <div>
                <Label htmlFor="maint-budget-est">Estimated Cost (GHS)</Label>
                <Input
                  id="maint-budget-est"
                  type="number"
                  min="0"
                  step="0.01"
                  value={budgetForm.estimatedCost}
                  onChange={(e) => setBudgetForm((prev) => ({ ...prev, estimatedCost: e.target.value }))}
                  placeholder="e.g. 300.00"
                />
              </div>
              <div>
                <Label htmlFor="maint-budget-app">Approved Budget Ceiling (GHS)</Label>
                <Input
                  id="maint-budget-app"
                  type="number"
                  min="0"
                  step="0.01"
                  value={budgetForm.approvedBudget}
                  onChange={(e) => setBudgetForm((prev) => ({ ...prev, approvedBudget: e.target.value }))}
                  placeholder="e.g. 350.00"
                />
              </div>
            </div>
            <div className="flex justify-end gap-3 pt-2">
              <Button variant="outline" onClick={() => setBudgetTicket(null)}>Cancel</Button>
              <Button onClick={submitBudgetUpdate} disabled={savingBudget}>
                {savingBudget ? "Saving…" : "Save Budget"}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>
    </main>
  );
}

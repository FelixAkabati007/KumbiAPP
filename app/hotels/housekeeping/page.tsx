"use client";

import { Suspense, useEffect, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Plus, CheckCircle2, ArrowLeft, SprayCan, PackageMinus, Play, Wrench, Home } from "lucide-react";
import { RoleGuard } from "@/components/role-guard";
import { LogoDisplay } from "@/components/logo-display";
import { PropertyClock } from "@/components/property-clock";
import { useAuth } from "@/components/auth-provider";
import { LiveSyncToolbar, useHotelLiveSync } from "@/components/hotels/live-sync";

const HousekeepingSuppliesPanel = dynamic(
  () => import("@/components/hotels/housekeeping-supplies-panel").then((m) => m.HousekeepingSuppliesPanel),
  { ssr: false },
);

interface HousekeepingTask {
  id: string;
  room_number: string;
  task_type: string;
  status: string;
  priority: string;
  assigned_to?: string | null;
  assigned_to_name?: string;
  supplies_logged_count?: number;
  notes?: string;
  created_at: string;
}

interface MaintenanceTicket {
  id: string;
  ticket_number: string;
  room_number: string | null;
  issue_description: string;
  severity: string;
  status: string;
  assigned_to_name?: string;
  notes?: string;
  created_at: string;
}

interface RoomOption {
  id: string;
  room_number: string;
  status: string;
}

interface HousekeepingStaff {
  id: string;
  name: string;
  email: string;
}

function readTaskNotes(notes?: string) {
  if (!notes) return { details: "", shiftLabel: "", shiftStart: "", shiftEnd: "" };
  try {
    const parsed = JSON.parse(notes);
    if (parsed && typeof parsed === "object") return parsed;
  } catch {
    // Preserve legacy plain-text notes.
  }
  return { details: notes, shiftLabel: "", shiftStart: "", shiftEnd: "" };
}

function HousekeepingPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user } = useAuth();
  const isHousekeeping = user?.role === "housekeeping";
  const canManageMaintenanceTickets = [
    "admin",
    "manager",
    "operationsManager",
    "hotelManager",
  ].includes(user?.role || "");
  const [tasks, setTasks] = useState<HousekeepingTask[]>([]);
  const [taskViewFilter, setTaskViewFilter] = useState<"active" | "mine" | "completed">("active");
  const [loading, setLoading] = useState(true);
  const [rooms, setRooms] = useState<RoomOption[]>([]);
  const [staff, setStaff] = useState<HousekeepingStaff[]>([]);
  const [advancedMode, setAdvancedMode] = useState(false);
  const [selectedTaskForSupplies, setSelectedTaskForSupplies] = useState<HousekeepingTask | null>(null);
  const [completeTaskAfterDeduct, setCompleteTaskAfterDeduct] = useState(false);
  const initialTabParam = searchParams.get("tab");
  const [activeHkTab, setActiveHkTab] = useState(
    initialTabParam === "maintenance"
      ? "maintenance"
      : initialTabParam === "supplies"
        ? "supplies"
        : "cleaning",
  );
  useEffect(() => {
    const requestedTab = searchParams.get("tab");
    if (requestedTab === "maintenance" || requestedTab === "supplies" || requestedTab === "cleaning") {
      setActiveHkTab(requestedTab);
    }
  }, [searchParams]);
  const [showNewTaskDialog, setShowNewTaskDialog] = useState(false);
  const [savingTask, setSavingTask] = useState(false);
  const [formData, setFormData] = useState({
    roomNumber: "",
    taskType: "room_cleaning",
    priority: "normal",
    assignedTo: "",
    shiftStart: new Date().toISOString().slice(0, 10),
    shiftEnd: new Date().toISOString().slice(0, 10),
    shiftLabel: "Day shift",
    notes: "",
  });

  const [tickets, setTickets] = useState<MaintenanceTicket[]>([]);
  const [loadingTickets, setLoadingTickets] = useState(true);
  const [showNewTicketDialog, setShowNewTicketDialog] = useState(false);
  const [savingTicket, setSavingTicket] = useState(false);
  const [ticketFilters, setTicketFilters] = useState({ status: "", severity: "", roomId: "" });
  const [ticketForm, setTicketForm] = useState({
    roomNumber: "",
    issueDescription: "",
    severity: "normal",
    notes: "",
  });

  const { toast } = useToast();

  const fetchTasks = async () => {
    try {
      const response = await fetch("/api/hotels/housekeeping?includeCompleted=true", { cache: "no-store" });
      if (!response.ok) throw new Error("Failed to fetch housekeeping tasks");
      const data = await response.json();
      setTasks(data);
    } catch (error) {
      console.error("Error fetching housekeeping tasks:", error);
      toast({
        title: "Error",
        description: "Failed to load housekeeping tasks",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  const fetchTickets = async () => {
    try {
      const params = new URLSearchParams();
      if (ticketFilters.status) params.set("status", ticketFilters.status);
      if (ticketFilters.severity) params.set("severity", ticketFilters.severity);
      if (ticketFilters.roomId) params.set("roomId", ticketFilters.roomId);
      const response = await fetch(`/api/hotels/maintenance?${params.toString()}`, { cache: "no-store" });
      if (!response.ok) throw new Error("Failed to fetch maintenance tickets");
      const data = await response.json();
      setTickets(data);
    } catch (error) {
      console.error("Error fetching maintenance tickets:", error);
      toast({
        title: "Error",
        description: "Failed to load maintenance tickets",
        variant: "destructive",
      });
    } finally {
      setLoadingTickets(false);
    }
  };

  const fetchRooms = async () => {
    try {
      const response = await fetch("/api/hotels/rooms", { cache: "no-store" });
      if (!response.ok) throw new Error("Failed to fetch rooms");
      setRooms(await response.json());
    } catch (error) {
      console.error("Error fetching rooms:", error);
    }
  };

  const fetchStaff = async () => {
    try {
      const response = await fetch("/api/hotels/housekeeping/staff", { cache: "no-store" });
      if (!response.ok) throw new Error("Failed to fetch housekeeping staff");
      setStaff(await response.json());
    } catch (error) {
      console.error("Error fetching housekeeping staff:", error);
    }
  };

  useEffect(() => {
    const loadHousekeepingMode = async () => {
      try {
        const response = await fetch("/api/feature-toggles", { cache: "no-store" });
        if (!response.ok) throw new Error("Failed to load feature toggles");
        const data = await response.json();
        setAdvancedMode(data.toggles?.housekeeping_advanced === true);
      } catch {
        setAdvancedMode(false);
      }
    };

    void loadHousekeepingMode();
    const handleToggleSync = () => {
      void loadHousekeepingMode();
      void fetchTasks();
    };
    window.addEventListener("featureTogglesUpdated", handleToggleSync);
    return () => window.removeEventListener("featureTogglesUpdated", handleToggleSync);
  }, []);

  useEffect(() => {
    if (ticketFilters.status || ticketFilters.severity || ticketFilters.roomId) fetchTickets();
  }, [ticketFilters.status, ticketFilters.severity, ticketFilters.roomId]);

  useEffect(() => {
    fetchTasks();
    fetchTickets();
    fetchRooms();
    fetchStaff();
    const refreshHousekeeping = () => {
      fetchTasks();
      fetchTickets();
      fetchRooms();
      fetchStaff();
    };
    window.addEventListener("housekeepingUpdated", refreshHousekeeping);
    window.addEventListener("roomStatusUpdated", refreshHousekeeping);
    window.addEventListener("reservationUpdated", refreshHousekeeping);
    return () => {
      window.removeEventListener("housekeepingUpdated", refreshHousekeeping);
      window.removeEventListener("roomStatusUpdated", refreshHousekeeping);
      window.removeEventListener("reservationUpdated", refreshHousekeeping);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const findRoomId = (roomNumber: string) =>
    rooms.find((r) => r.room_number === roomNumber)?.id;

  const getPriorityColor = (priority: string) => {
    switch (priority) {
      case "urgent":
        return "bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300";
      case "high":
        return "bg-orange-100 text-orange-800 dark:bg-orange-900/30 dark:text-orange-300";
      case "normal":
        return "bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-300";
      case "low":
        return "bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300";
      default:
        return "bg-gray-100 text-gray-800 dark:bg-gray-900/30 dark:text-gray-300";
    }
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case "pending":
      case "open":
        return "bg-gray-100 text-gray-800 dark:bg-gray-900/30 dark:text-gray-300";
      case "in_progress":
        return "bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300";
      case "completed":
      case "resolved":
        return "bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300";
      case "on_hold":
        return "bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-300";
      default:
        return "bg-gray-100 text-gray-800 dark:bg-gray-900/30 dark:text-gray-300";
    }
  };

  const taskStats = {
    pending: tasks.filter((t) => t.status === "pending").length,
    inProgress: tasks.filter((t) => t.status === "in_progress").length,
    completed: tasks.filter((t) => t.status === "completed").length,
  };

  const ticketStats = {
    open: tickets.filter((t) => t.status === "open").length,
    inProgress: tickets.filter((t) => t.status === "in_progress").length,
    resolved: tickets.filter((t) => t.status === "resolved").length,
  };

  const visibleTasks = tasks.filter((t) => {
    if (taskViewFilter === "completed") return t.status === "completed";
    if (taskViewFilter === "mine") {
      return t.status !== "completed" && (!t.assigned_to || t.assigned_to === user?.id);
    }
    return t.status !== "completed";
  });

  const isLockedToOtherHousekeeper = (task: HousekeepingTask) =>
    isHousekeeping && Boolean(task.assigned_to && task.assigned_to !== user?.id);

  const handleStartTask = async (task: HousekeepingTask) => {
    try {
      const response = await fetch(`/api/hotels/housekeeping/${task.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "in_progress" }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(payload?.error || "Failed to start task");
      }
      toast({ title: `Started cleaning Room ${task.room_number}` });
      window.dispatchEvent(new Event("housekeepingUpdated"));
      window.dispatchEvent(new Event("roomStatusUpdated"));
      await fetchTasks();
    } catch (error) {
      toast({
        title: "Action failed",
        description: error instanceof Error ? error.message : "Failed to start task",
        variant: "destructive",
      });
    }
  };

  const handleCreateTask = async () => {
    if (!formData.roomNumber || !formData.taskType) {
      toast({
        title: "Error",
        description: "Please fill in room number and task type",
        variant: "destructive",
      });
      return;
    }

    const roomId = findRoomId(formData.roomNumber);
    if (!roomId) {
      toast({
        title: "Room not found",
        description: `No room with number "${formData.roomNumber}" exists.`,
        variant: "destructive",
      });
      return;
    }

    setSavingTask(true);
    try {
      const response = await fetch("/api/hotels/housekeeping", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          roomId,
          taskType: formData.taskType,
          priority: formData.priority,
          assignedTo: formData.assignedTo || null,
          notes: JSON.stringify({
            details: formData.notes || "",
            shiftStart: formData.shiftStart,
            shiftEnd: formData.shiftEnd,
            shiftLabel: formData.shiftLabel,
          }),
        }),
      });

      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.error || "Failed to create task");

      toast({
        title: "Success",
        description: `Task created for Room ${formData.roomNumber}`,
      });
      window.dispatchEvent(new Event("housekeepingUpdated"));
      window.dispatchEvent(new Event("roomStatusUpdated"));
      setShowNewTaskDialog(false);
      setFormData({ roomNumber: "", taskType: "room_cleaning", priority: "normal", assignedTo: "", shiftStart: new Date().toISOString().slice(0, 10), shiftEnd: new Date().toISOString().slice(0, 10), shiftLabel: "Day shift", notes: "" });
      await fetchTasks();
    } catch (error) {
      console.error("Error creating housekeeping task:", error);
      toast({
        title: "Error",
        description: error instanceof Error ? error.message : "Failed to create housekeeping task",
        variant: "destructive",
      });
    } finally {
      setSavingTask(false);
    }
  };

  const handleMarkTaskDone = async (task: HousekeepingTask) => {
    if (advancedMode && Number(task.supplies_logged_count ?? 0) === 0) {
      toast({
        title: "Use supplies before marking done",
        description: `Advanced Housekeeping requires deducting room supplies for Room ${task.room_number} before completing this task.`,
      });
      setSelectedTaskForSupplies(task);
      setCompleteTaskAfterDeduct(true);
      setActiveHkTab("supplies");
      return;
    }
    try {
      const response = await fetch(`/api/hotels/housekeeping/${task.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "completed" }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        if (payload?.code === "SUPPLIES_REQUIRED") {
          setSelectedTaskForSupplies(task);
          setCompleteTaskAfterDeduct(true);
          setActiveHkTab("supplies");
        }
        throw new Error(payload?.error || "Failed to update task");
      }
      toast({ title: "Task marked as completed" });
      window.dispatchEvent(new Event("housekeepingUpdated"));
      window.dispatchEvent(new Event("roomStatusUpdated"));
      await fetchTasks();
    } catch (error) {
      console.error("Error updating task:", error);
      toast({
        title: "Action required",
        description: error instanceof Error ? error.message : "Failed to update task",
        variant: "destructive",
      });
    }
  };

  const handleCreateTicket = async () => {
    if (!ticketForm.roomNumber || !ticketForm.issueDescription) {
      toast({
        title: "Error",
        description: "Please select a room/facility area and describe the issue",
        variant: "destructive",
      });
      return;
    }

    const isSharedArea = ticketForm.roomNumber === "__SHARED__";
    const roomId = isSharedArea ? null : findRoomId(ticketForm.roomNumber);
    if (!isSharedArea && !roomId) {
      toast({
        title: "Room not found",
        description: `No room with number "${ticketForm.roomNumber}" exists.`,
        variant: "destructive",
      });
      return;
    }

    setSavingTicket(true);
    try {
      const response = await fetch("/api/hotels/maintenance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          roomId,
          issueDescription: ticketForm.issueDescription,
          severity: ticketForm.severity,
          notes: ticketForm.notes || null,
        }),
      });

      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.error || "Failed to create ticket");

      toast({
        title: "Success",
        description: isSharedArea
          ? "Shared facility maintenance ticket created"
          : `Maintenance ticket created for Room ${ticketForm.roomNumber}`,
      });
      setShowNewTicketDialog(false);
      setTicketForm({ roomNumber: "", issueDescription: "", severity: "normal", notes: "" });
      await fetchTickets();
    } catch (error) {
      console.error("Error creating maintenance ticket:", error);
      toast({
        title: "Error",
        description: error instanceof Error ? error.message : "Failed to create maintenance ticket",
        variant: "destructive",
      });
    } finally {
      setSavingTicket(false);
    }
  };

  const handleResolveTicket = async (ticketId: string) => {
    try {
      const response = await fetch(`/api/hotels/maintenance/${ticketId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "resolved" }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.error || "Failed to update ticket");
      toast({ title: "Ticket marked as resolved" });
      await fetchTickets();
    } catch (error) {
      console.error("Error updating ticket:", error);
      toast({
        title: "Error",
        description: error instanceof Error ? error.message : "Failed to update ticket",
        variant: "destructive",
      });
    }
  };

  const liveSync = useHotelLiveSync(async () => {
    await Promise.all([fetchTasks(), fetchTickets(), fetchRooms()]);
  });

  return (
    <div className="flex min-h-screen w-full flex-col bg-gradient-to-br from-orange-50 via-amber-50 to-yellow-100 dark:from-orange-950 dark:via-amber-950 dark:to-yellow-950">
      <header className="workspace-navbar border-orange-200 bg-white/90 dark:border-orange-700 dark:bg-gray-900/90">
        <div className="workspace-navbar-inner">
          <div className="workspace-navbar-brand">
            <Button
              onClick={() => router.back()}
              variant="outline"
              size="icon"
              aria-label="Back to dashboard"
              className="h-10 w-10 shrink-0 rounded-full border-orange-200 hover:bg-orange-100 dark:border-orange-700 dark:hover:bg-orange-900/30"
            >
              <ArrowLeft className="h-4 w-4 text-orange-600 dark:text-orange-400" />
            </Button>
            <LogoDisplay size="sm" />
            <div className="min-w-0">
              <p className="hidden truncate text-[11px] font-semibold uppercase tracking-[0.14em] text-orange-700 dark:text-orange-300 sm:block">
                Hotel Operations
              </p>
              <h2 className="truncate text-base font-bold tracking-tight sm:text-xl md:text-2xl">Housekeeping</h2>
            </div>
          </div>
          <div className="workspace-navbar-actions">
            <Button asChild variant="outline" size="sm" className="h-9 rounded-full border-orange-200 text-xs dark:border-orange-700">
              <Link href="/hotels/rooms">
                <Home className="mr-1.5 h-3.5 w-3.5 text-orange-600" />
                Room Status
              </Link>
            </Button>
            <PropertyClock compact />
            <LiveSyncToolbar connected={liveSync.connected} refreshing={liveSync.refreshing} onRefresh={() => void liveSync.refresh()} />
          </div>
        </div>
      </header>

      <div className="workspace-page-container min-w-0 flex-1 space-y-4 overflow-x-clip p-3 pt-4 sm:p-4 md:p-8 md:pt-6">

      {!advancedMode && <div className="rounded-2xl border border-orange-200 bg-orange-50 p-4 text-sm text-orange-900">Simplified housekeeping operations active. Staff can mark room tasks done directly without logging supplies. Switch to Advanced Housekeeping in Settings → Operations when supply deduction is required.</div>}
      {advancedMode && <div className="rounded-2xl border border-amber-300 bg-amber-50/90 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">Advanced housekeeping operations active: staff must deduct room supplies used before marking a task done.</div>}
  <Tabs value={activeHkTab} onValueChange={setActiveHkTab} className="space-y-4">
        <TabsList className="flex w-full gap-1 overflow-x-auto sm:grid sm:grid-cols-3">
          <TabsTrigger value="cleaning">
            <SprayCan className="h-4 w-4 shrink-0 sm:mr-2" />
            <span className="sm:hidden">Cleaning</span><span className="hidden sm:inline">Cleaning Tasks</span>
          </TabsTrigger>
          {(advancedMode || !isHousekeeping) && (
            <TabsTrigger value="supplies">
              <PackageMinus className="h-4 w-4 shrink-0 sm:mr-2" />
              <span className="sm:hidden">Supplies</span><span className="hidden sm:inline">Room Supplies &amp; Kits</span>
            </TabsTrigger>
          )}
          <TabsTrigger value="maintenance">
            <Wrench className="h-4 w-4 shrink-0 sm:mr-2" />
            <span className="sm:hidden">Repairs</span><span className="hidden sm:inline">Maintenance Reports</span>
          </TabsTrigger>
        </TabsList>

        <TabsContent value="cleaning" className="space-y-4">
          {!isHousekeeping && (
            <div className="flex justify-stretch sm:justify-end">
              <Button
                onClick={() => setShowNewTaskDialog(true)}
                className="w-full rounded-2xl bg-gradient-to-r from-orange-500 via-amber-500 to-yellow-500 hover:from-orange-600 hover:via-amber-600 hover:to-yellow-600 text-white shadow-lg sm:w-auto"
              >
                <Plus className="h-4 w-4 mr-2" />
                New Task
              </Button>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4">
            <Card className="bg-white/70 dark:bg-gray-800/70 border-orange-200 dark:border-orange-700 rounded-2xl">
              <CardContent className="p-4 sm:pt-6">
                <div className="text-2xl font-bold text-orange-700 dark:text-orange-300">
                  {taskStats.pending}
                </div>
                <p className="text-xs text-muted-foreground">Pending Tasks</p>
              </CardContent>
            </Card>
            <Card className="bg-white/70 dark:bg-gray-800/70 border-orange-200 dark:border-orange-700 rounded-2xl">
              <CardContent className="p-4 sm:pt-6">
                <div className="text-2xl font-bold text-blue-700 dark:text-blue-300">
                  {taskStats.inProgress}
                </div>
                <p className="text-xs text-muted-foreground">In Progress</p>
              </CardContent>
            </Card>
            <Card className="bg-white/70 dark:bg-gray-800/70 border-orange-200 dark:border-orange-700 rounded-2xl">
              <CardContent className="p-4 sm:pt-6">
                <div className="text-2xl font-bold text-green-700 dark:text-green-300">
                  {taskStats.completed}
                </div>
                <p className="text-xs text-muted-foreground">Completed</p>
              </CardContent>
            </Card>
          </div>

          <Card className="bg-white/70 dark:bg-gray-800/70 backdrop-blur-sm border-orange-200 dark:border-orange-700 rounded-3xl">
            <CardHeader className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-6">
              <div>
                <CardTitle className="text-lg sm:text-xl">Housekeeping Tasks</CardTitle>
                <CardDescription>Room cleaning tasks and status progression</CardDescription>
              </div>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter housekeeping tasks">
                {(
                  [
                    { id: "active", label: `Active (${taskStats.pending + taskStats.inProgress})` },
                    ...(isHousekeeping ? [{ id: "mine", label: "My Tasks" }] : []),
                    { id: "completed", label: `Completed (${taskStats.completed})` },
                  ] as const
                ).map((tab) => (
                  <Button
                    key={tab.id}
                    type="button"
                    size="sm"
                    variant={taskViewFilter === tab.id ? "default" : "outline"}
                    className="h-8 rounded-full text-xs"
                    onClick={() => setTaskViewFilter(tab.id as "active" | "mine" | "completed")}
                  >
                    {tab.label}
                  </Button>
                ))}
              </div>
            </CardHeader>
            <CardContent>
              {loading ? (
                <div className="space-y-4">
                  {[...Array(5)].map((_, i) => (
                    <Skeleton key={i} className="h-12 w-full" />
                  ))}
                </div>
              ) : visibleTasks.length === 0 ? (
                <div className="text-center py-8 text-muted-foreground">
                  No housekeeping tasks in this view
                </div>
              ) : (
                <>
                <div
                  className="vertical-scroll-panel max-h-[min(62dvh,40rem)] space-y-3 pr-1.5 md:hidden"
                  aria-label="Housekeeping tasks list"
                >
                  {visibleTasks.map((task) => {
                    const locked = isLockedToOtherHousekeeper(task);
                    return (
                    <article key={task.id} className="rounded-2xl border border-orange-200 bg-background/70 p-4 shadow-sm dark:border-orange-700">
                      <div className="flex items-start justify-between gap-3">
                        <div><p className="font-semibold">Room {task.room_number}</p><p className="mt-1 text-sm capitalize text-muted-foreground">{task.task_type.replace(/_/g, " ")}</p></div>
                        {advancedMode && <span className={`shrink-0 rounded-full px-3 py-1 text-xs font-medium ${getPriorityColor(task.priority)}`}>{task.priority}</span>}
                      </div>
                      <div className="mt-3 flex flex-wrap gap-2 text-xs">
                        <span className={`rounded-full px-3 py-1 font-medium ${getStatusColor(task.status)}`}>{task.status.replace("_", " ")}</span>
                        <span className="rounded-full bg-muted px-3 py-1 text-muted-foreground">{task.assigned_to_name || "Unassigned"}</span>
                        {advancedMode && (
                          <span className={`rounded-full px-3 py-1 font-medium ${Number(task.supplies_logged_count ?? 0) > 0 ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-900"}`}>
                            {Number(task.supplies_logged_count ?? 0) > 0 ? `Supplies Logged (${task.supplies_logged_count})` : "Supplies Required"}
                          </span>
                        )}
                      </div>
                      <div className="mt-4 flex flex-wrap gap-2">
                        {task.status === "pending" && !locked && (
                          <Button
                            variant="outline"
                            className="min-h-11 flex-1 rounded-xl"
                            onClick={() => void handleStartTask(task)}
                          >
                            <Play className="mr-1.5 h-4 w-4 text-blue-600" />
                            Start Cleaning
                          </Button>
                        )}
                        {advancedMode && task.status !== "completed" && !locked && (
                          <Button
                            variant="outline"
                            className="min-h-11 flex-1 rounded-xl"
                            onClick={() => {
                              setSelectedTaskForSupplies(task);
                              setCompleteTaskAfterDeduct(false);
                              setActiveHkTab("supplies");
                            }}
                          >
                            <PackageMinus className="mr-1.5 h-4 w-4 text-orange-600" />
                            Use Supplies
                          </Button>
                        )}
                        <Button
                          variant="outline"
                          className="min-h-11 flex-1 rounded-xl"
                          disabled={task.status === "completed" || locked}
                          onClick={() => handleMarkTaskDone(task)}
                        >
                          <CheckCircle2 className="mr-2 h-4 w-4" />
                          {locked
                            ? `Assigned (${task.assigned_to_name || "Other"})`
                            : advancedMode && Number(task.supplies_logged_count ?? 0) === 0
                              ? "Log Supplies & Done"
                              : "Mark Done"}
                        </Button>
                      </div>
                    </article>
                    );
                  })}
                </div>
                <div
                  className="vertical-scroll-panel hidden max-h-[min(64dvh,42rem)] rounded-xl border border-orange-100 dark:border-orange-800 md:block"
                  aria-label="Housekeeping tasks table"
                >
                  <table className="w-full min-w-[720px] text-sm">
                    <thead className="sticky top-0 z-10 border-b bg-white/95 backdrop-blur dark:bg-gray-900/95">
                      <tr>
                        <th className="text-left py-2 px-4">Room</th>
                        <th className="text-left py-2 px-4">Task Type</th>
                        <th className="text-left py-2 px-4">Priority</th>
                        <th className="text-left py-2 px-4">Status</th>
                        <th className="text-left py-2 px-4">Assigned To</th>
                        <th className="text-left py-2 px-4">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {visibleTasks.map((task) => {
                        const locked = isLockedToOtherHousekeeper(task);
                        return (
                        <tr key={task.id} className="hover:bg-orange-50/50 dark:hover:bg-orange-900/20">
                          <td className="py-2 px-4 font-medium">{task.room_number}</td>
                          <td className="py-2 px-4 capitalize">{task.task_type.replace(/_/g, " ")}</td>
                          <td className="py-2 px-4">
                            <span
                              className={`inline-block px-3 py-1 rounded-full text-xs font-medium ${getPriorityColor(task.priority)}`}
                            >
                              {task.priority}
                            </span>
                          </td>
                          <td className="py-2 px-4">
                            <span
                              className={`inline-block px-3 py-1 rounded-full text-xs font-medium ${getStatusColor(task.status)}`}
                            >
                              {task.status.replace("_", " ")}
                            </span>
                            {advancedMode && (
                              <span className={`ml-1.5 inline-block px-2.5 py-0.5 rounded-full text-[11px] font-medium ${Number(task.supplies_logged_count ?? 0) > 0 ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-900"}`}>
                                {Number(task.supplies_logged_count ?? 0) > 0 ? `Supplies (${task.supplies_logged_count})` : "Supplies Required"}
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-4">
                            <div>{task.assigned_to_name || "Unassigned"}</div>
                            {(() => { const shift = readTaskNotes(task.notes); return shift.shiftLabel || shift.shiftStart ? <div className="text-xs text-muted-foreground">{shift.shiftLabel || "Shift"}{shift.shiftStart ? ` · ${shift.shiftStart}–${shift.shiftEnd || shift.shiftStart}` : ""}</div> : null; })()}
                          </td>
                          <td className="py-2 px-4">
                            <div className="flex flex-wrap gap-2">
                              {task.status === "pending" && !locked && (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  className="rounded-lg"
                                  onClick={() => void handleStartTask(task)}
                                >
                                  <Play className="h-4 w-4 mr-1 text-blue-600" />
                                  Start
                                </Button>
                              )}
                              {advancedMode && task.status !== "completed" && !locked && (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  className="rounded-lg"
                                  onClick={() => {
                                    setSelectedTaskForSupplies(task);
                                    setCompleteTaskAfterDeduct(false);
                                    setActiveHkTab("supplies");
                                  }}
                                >
                                  <PackageMinus className="h-4 w-4 mr-1 text-orange-600" />
                                  Use Supplies
                                </Button>
                              )}
                              <Button
                                variant="outline"
                                size="sm"
                                className="rounded-lg"
                                disabled={task.status === "completed" || locked}
                                onClick={() => handleMarkTaskDone(task)}
                              >
                                <CheckCircle2 className="h-4 w-4 mr-1" />
                                {locked
                                  ? "Assigned"
                                  : advancedMode && Number(task.supplies_logged_count ?? 0) === 0
                                    ? "Log Supplies & Done"
                                    : "Mark Done"}
                              </Button>
                            </div>
                          </td>
                        </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                </>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {(advancedMode || !isHousekeeping) && (
          <TabsContent value="supplies" className="space-y-4">
            <HousekeepingSuppliesPanel
              advancedMode={advancedMode}
              userRole={user?.role}
              tasks={tasks}
              selectedTaskForSupplies={selectedTaskForSupplies}
              completeTaskAfterDeduct={completeTaskAfterDeduct}
              onClearSelectedTask={() => {
                setSelectedTaskForSupplies(null);
                setCompleteTaskAfterDeduct(false);
              }}
              onSuppliesDeducted={async () => {
                await fetchTasks();
                setActiveHkTab("cleaning");
              }}
            />
          </TabsContent>
        )}

        <TabsContent value="maintenance" className="space-y-4">
          <div className="flex justify-stretch sm:justify-end">
            <Button
              onClick={() => setShowNewTicketDialog(true)}
              className="w-full rounded-2xl bg-gradient-to-r from-orange-500 via-amber-500 to-yellow-500 hover:from-orange-600 hover:via-amber-600 hover:to-yellow-600 text-white shadow-lg sm:w-auto"
            >
              <Plus className="h-4 w-4 mr-2" />
              Report Maintenance Issue
            </Button>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4">
            <Card className="bg-white/70 dark:bg-gray-800/70 border-orange-200 dark:border-orange-700 rounded-2xl">
              <CardContent className="p-4 sm:pt-6">
                <div className="text-2xl font-bold text-orange-700 dark:text-orange-300">
                  {ticketStats.open}
                </div>
                <p className="text-xs text-muted-foreground">Open Tickets</p>
              </CardContent>
            </Card>
            <Card className="bg-white/70 dark:bg-gray-800/70 border-orange-200 dark:border-orange-700 rounded-2xl">
              <CardContent className="p-4 sm:pt-6">
                <div className="text-2xl font-bold text-blue-700 dark:text-blue-300">
                  {ticketStats.inProgress}
                </div>
                <p className="text-xs text-muted-foreground">In Progress</p>
              </CardContent>
            </Card>
            <Card className="bg-white/70 dark:bg-gray-800/70 border-orange-200 dark:border-orange-700 rounded-2xl">
              <CardContent className="p-4 sm:pt-6">
                <div className="text-2xl font-bold text-green-700 dark:text-green-300">
                  {ticketStats.resolved}
                </div>
                <p className="text-xs text-muted-foreground">Resolved</p>
              </CardContent>
            </Card>
          </div>

          <Card className="bg-white/70 dark:bg-gray-800/70 backdrop-blur-sm border-orange-200 dark:border-orange-700 rounded-3xl">
            <CardHeader className="p-4 sm:p-6">
              <CardTitle className="text-lg sm:text-xl">Maintenance</CardTitle>
              <CardDescription>Manager and Admin ticket inbox with assignment, priority, status, and internal notes.</CardDescription>
              <div className="grid min-w-0 gap-2 pt-3 sm:grid-cols-3">
                <select aria-label="Ticket status" value={ticketFilters.status} onChange={(event) => setTicketFilters((current) => ({ ...current, status: event.target.value }))} className="h-9 rounded-md border bg-background px-2 text-sm">
                  <option value="">All statuses</option><option value="open">New</option><option value="assigned">Assigned</option><option value="in_progress">In Progress</option><option value="resolved">Resolved</option>
                </select>
                <select aria-label="Ticket priority" value={ticketFilters.severity} onChange={(event) => setTicketFilters((current) => ({ ...current, severity: event.target.value }))} className="h-9 rounded-md border bg-background px-2 text-sm">
                  <option value="">All priorities</option><option value="urgent">Urgent</option><option value="high">High</option><option value="normal">Normal</option><option value="low">Low</option>
                </select>
                <select aria-label="Ticket room" value={ticketFilters.roomId} onChange={(event) => setTicketFilters((current) => ({ ...current, roomId: event.target.value }))} className="h-9 rounded-md border bg-background px-2 text-sm">
                  <option value="">All rooms</option>{rooms.map((room) => <option key={room.id} value={room.id}>{room.room_number}</option>)}
                </select>
              </div>
            </CardHeader>
            <CardContent>
              {loadingTickets ? (
                <div className="space-y-4">
                  {[...Array(5)].map((_, i) => (
                    <Skeleton key={i} className="h-12 w-full" />
                  ))}
                </div>
              ) : tickets.length === 0 ? (
                <div className="text-center py-8 text-muted-foreground">
                  No maintenance tickets
                </div>
              ) : (
                <>
                <div
                  className="vertical-scroll-panel max-h-[min(62dvh,40rem)] space-y-3 pr-1.5 md:hidden"
                  aria-label="Housekeeping tasks list"
                >
                  {tickets.map((ticket) => (
                    <article key={ticket.id} className="rounded-2xl border border-orange-200 bg-background/70 p-4 shadow-sm dark:border-orange-700">
                      <div className="flex items-start justify-between gap-3"><div><p className="font-semibold">{ticket.ticket_number}</p><p className="mt-1 text-sm text-muted-foreground">{ticket.room_number ? `Room ${ticket.room_number}` : "Shared area"}</p></div><span className={`shrink-0 rounded-full px-3 py-1 text-xs font-medium ${getPriorityColor(ticket.severity)}`}>{ticket.severity}</span></div>
                      <p className="mt-3 text-sm leading-6">{ticket.issue_description}</p>
                      <div className="mt-3 flex flex-wrap gap-2 text-xs"><span className={`rounded-full px-3 py-1 font-medium ${getStatusColor(ticket.status)}`}>{ticket.status.replace("_", " ")}</span><span className="rounded-full bg-muted px-3 py-1 text-muted-foreground">{ticket.assigned_to_name || "Unassigned"}</span></div>
                      {canManageMaintenanceTickets && (
                        <Button variant="outline" className="mt-4 min-h-11 w-full rounded-xl" disabled={ticket.status === "resolved"} onClick={() => handleResolveTicket(ticket.id)}><CheckCircle2 className="mr-2 h-4 w-4" />Resolve</Button>
                      )}
                    </article>
                  ))}
                </div>
                <div className="hidden overflow-x-auto md:block">
                  <table className="w-full min-w-[820px] text-sm">
                    <thead className="border-b">
                      <tr>
                        <th className="text-left py-2 px-4">Ticket</th>
                        <th className="text-left py-2 px-4">Room</th>
                        <th className="text-left py-2 px-4">Issue</th>
                        <th className="text-left py-2 px-4">Severity</th>
                        <th className="text-left py-2 px-4">Status</th>
                        <th className="text-left py-2 px-4">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {tickets.map((ticket) => (
                        <tr key={ticket.id} className="hover:bg-orange-50/50 dark:hover:bg-orange-900/20">
                          <td className="py-2 px-4 font-medium">{ticket.ticket_number}</td>
                          <td className="py-2 px-4">{ticket.room_number || "N/A"}</td>
                          <td className="py-2 px-4 max-w-xs truncate">{ticket.issue_description}</td>
                          <td className="py-2 px-4">
                            <span
                              className={`inline-block px-3 py-1 rounded-full text-xs font-medium ${getPriorityColor(ticket.severity)}`}
                            >
                              {ticket.severity}
                            </span>
                          </td>
                          <td className="py-2 px-4">
                            <span
                              className={`inline-block px-3 py-1 rounded-full text-xs font-medium ${getStatusColor(ticket.status)}`}
                            >
                              {ticket.status.replace("_", " ")}
                            </span>
                          </td>
                          <td className="py-2 px-4">
                            {canManageMaintenanceTickets ? (
                              <Button
                                variant="outline"
                                size="sm"
                                className="rounded-lg"
                                disabled={ticket.status === "resolved"}
                                onClick={() => handleResolveTicket(ticket.id)}
                              >
                                <CheckCircle2 className="h-4 w-4 mr-1" />
                                Resolve
                              </Button>
                            ) : (
                              <span className="text-xs text-muted-foreground">Tracked by Operations</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                </>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* New Housekeeping Task Dialog */}
      {!isHousekeeping && <Dialog open={showNewTaskDialog} onOpenChange={setShowNewTaskDialog}>
        <DialogContent className="w-[calc(100vw-1.25rem)] sm:w-full sm:max-w-lg max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Create New Housekeeping Task</DialogTitle>
            <DialogDescription>Assign a new cleaning task</DialogDescription>
          </DialogHeader>

          <div className="grid gap-4">
            <div>
              <Label htmlFor="roomNumber">Room needing cleaning</Label>
              <select
                id="roomNumber"
                value={formData.roomNumber}
                onChange={(e) => setFormData({ ...formData, roomNumber: e.target.value })}
                className="w-full rounded-lg border border-gray-300 px-3 py-2 dark:border-gray-600 dark:bg-gray-700"
              >
                <option value="">Select a dirty room</option>
                {rooms.filter((room) => room.status === "dirty").map((room) => (
                  <option key={room.id} value={room.room_number}>Room {room.room_number} · {room.status}</option>
                ))}
              </select>
              {rooms.filter((room) => room.status === "dirty").length === 0 && <p className="mt-1 text-sm text-muted-foreground">No rooms currently need cleaning.</p>}
            </div>

            <div>
              <Label htmlFor="taskType">Task Type</Label>
              <select
                id="taskType"
                value={formData.taskType}
                onChange={(e) => setFormData({ ...formData, taskType: e.target.value })}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg dark:bg-gray-700 dark:border-gray-600"
              >
                <option value="">Select Task Type</option>
                <option value="room_cleaning">Room Cleaning</option>
                <option value="linen_change">Linen Change</option>
                <option value="bathroom_cleaning">Bathroom Cleaning</option>
                <option value="carpet_vacuum">Carpet Vacuum</option>
                <option value="window_cleaning">Window Cleaning</option>
              </select>
            </div>

            <div>
              <Label htmlFor="priority">Priority</Label>
              <select
                id="priority"
                value={formData.priority}
                onChange={(e) => setFormData({ ...formData, priority: e.target.value })}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg dark:bg-gray-700 dark:border-gray-600"
              >
                <option value="low">Low</option>
                <option value="normal">Normal</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </select>
            </div>

            <div>
              <Label htmlFor="assignedTo">Assign housekeeping staff</Label>
              <select id="assignedTo" value={formData.assignedTo} onChange={(e) => setFormData({ ...formData, assignedTo: e.target.value })} className="w-full rounded-lg border border-gray-300 px-3 py-2 dark:border-gray-600 dark:bg-gray-700">
                <option value="">Unassigned — any housekeeping staff</option>
                {staff.map((member) => <option key={member.id} value={member.id}>{member.name} ({member.email})</option>)}
              </select>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div><Label htmlFor="shiftStart">Shift starts</Label><Input id="shiftStart" type="date" value={formData.shiftStart} onChange={(e) => setFormData({ ...formData, shiftStart: e.target.value })} /></div>
              <div><Label htmlFor="shiftEnd">Shift ends</Label><Input id="shiftEnd" type="date" value={formData.shiftEnd} onChange={(e) => setFormData({ ...formData, shiftEnd: e.target.value })} /></div>
              <div><Label htmlFor="shiftLabel">Shift</Label><Input id="shiftLabel" value={formData.shiftLabel} onChange={(e) => setFormData({ ...formData, shiftLabel: e.target.value })} placeholder="Day shift" /></div>
            </div>

            <div>
              <Label htmlFor="notes">Notes</Label>
              <textarea
                id="notes"
                placeholder="Additional details..."
                value={formData.notes}
                onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg dark:bg-gray-700 dark:border-gray-600 min-h-24"
              />
            </div>
          </div>

          <div className="flex gap-3 justify-end pt-4">
            <Button
              variant="outline"
              onClick={() => setShowNewTaskDialog(false)}
              className="rounded-lg"
            >
              Cancel
            </Button>
            <Button
              onClick={handleCreateTask}
              disabled={savingTask}
              className="rounded-2xl bg-gradient-to-r from-orange-500 via-amber-500 to-yellow-500 hover:from-orange-600 hover:via-amber-600 hover:to-yellow-600 text-white"
            >
              Create Task
            </Button>
          </div>
  </DialogContent>
</Dialog>}

  {/* New Maintenance Ticket Dialog */}
      <Dialog open={showNewTicketDialog} onOpenChange={setShowNewTicketDialog}>
        <DialogContent className="w-[calc(100vw-1.25rem)] sm:w-full sm:max-w-lg max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Create Maintenance Ticket</DialogTitle>
            <DialogDescription>Report a room repair or maintenance issue</DialogDescription>
          </DialogHeader>

          <div className="grid gap-4">
            <div>
              <Label htmlFor="ticketRoomNumber">Room Number</Label>
              <select
                id="ticketRoomNumber"
                value={ticketForm.roomNumber}
                onChange={(e) => setTicketForm({ ...ticketForm, roomNumber: e.target.value })}
                disabled={rooms.length === 0}
                className="flex h-10 w-full rounded-lg border border-gray-300 bg-background px-3 py-2 text-sm dark:border-gray-600 dark:bg-gray-700"
              >
                <option value="">{rooms.length === 0 ? "No rooms available" : "Select a room or area"}</option>
                <option value="__SHARED__">Shared / Facility Area (Hallway, Lobby, Laundry)</option>
                {rooms
                  .filter((room) => room.status !== "inactive")
                  .sort((a, b) => a.room_number.localeCompare(b.room_number, undefined, { numeric: true }))
                  .map((room) => (
                    <option key={room.id} value={room.room_number}>
                      Room {room.room_number} ({room.status})
                    </option>
                  ))}
              </select>
            </div>

            <div>
              <Label htmlFor="issueDescription">Issue Description</Label>
              <textarea
                id="issueDescription"
                placeholder="Describe the issue..."
                value={ticketForm.issueDescription}
                onChange={(e) =>
                  setTicketForm({ ...ticketForm, issueDescription: e.target.value })
                }
                className="w-full px-3 py-2 border border-gray-300 rounded-lg dark:bg-gray-700 dark:border-gray-600 min-h-24"
              />
            </div>

            <div>
              <Label htmlFor="severity">Severity</Label>
              <select
                id="severity"
                value={ticketForm.severity}
                onChange={(e) => setTicketForm({ ...ticketForm, severity: e.target.value })}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg dark:bg-gray-700 dark:border-gray-600"
              >
                <option value="low">Low</option>
                <option value="normal">Normal</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </select>
            </div>

            <div>
              <Label htmlFor="ticketNotes">Notes</Label>
              <textarea
                id="ticketNotes"
                placeholder="Additional details..."
                value={ticketForm.notes}
                onChange={(e) => setTicketForm({ ...ticketForm, notes: e.target.value })}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg dark:bg-gray-700 dark:border-gray-600 min-h-24"
              />
            </div>
          </div>

          <div className="flex gap-3 justify-end pt-4">
            <Button
              variant="outline"
              onClick={() => setShowNewTicketDialog(false)}
              className="rounded-lg"
            >
              Cancel
            </Button>
            <Button
              onClick={handleCreateTicket}
              disabled={savingTicket}
              className="rounded-2xl bg-gradient-to-r from-orange-500 via-amber-500 to-yellow-500 hover:from-orange-600 hover:via-amber-600 hover:to-yellow-600 text-white"
            >
              Create Ticket
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      </div>
    </div>
  );
}

export default function HousekeepingPageGuarded() {
  return (
    <RoleGuard section="housekeeping">
      <Suspense fallback={null}>
        <HousekeepingPage />
      </Suspense>
    </RoleGuard>
  );
}

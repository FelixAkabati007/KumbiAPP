"use client";

import useSWR from "swr";
import { useEffect, useState } from "react";
import Link from "next/link";
import { Megaphone, Plus, Send, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAuth } from "@/components/auth-provider";
import { getRoleDisplayName, managementRoles, UserRole } from "@/lib/roles";

const fetcher = (url: string) => fetch(url).then((r) => r.json());
const audienceRoles: UserRole[] = ["manager", "restaurantManager", "hotelManager", "finance", "operationsManager", "staff", "kitchen", "frontDesk", "restaurantFrontDesk", "waiterWaitress", "housekeeping"];
type Recipient = { id: string; name?: string | null; email: string; role: string };

export function AnnouncementCard({ variant = "dashboard" }: { variant?: "dashboard" | "page" }) {
  const isPage = variant === "page";
  const { user } = useAuth();
  const { data, mutate } = useSWR<{ announcements: Array<{ id: string; title: string; message: string; priority: string; created_by_name: string; created_by_role: string; created_at: string; archived_at: string | null; is_read: boolean }> }>("/api/announcements", fetcher, { refreshInterval: 60000, refreshWhenHidden: false, revalidateOnFocus: true });
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  const [priority, setPriority] = useState("normal");
  const [audienceType, setAudienceType] = useState("all");
  const [audienceRole, setAudienceRole] = useState("staff");
  const [recipients, setRecipients] = useState<Recipient[]>([]);
  const [recipientId, setRecipientId] = useState("all");
  const [loadingRecipients, setLoadingRecipients] = useState(false);
  const [sending, setSending] = useState(false);
  const [publishError, setPublishError] = useState("");
  const [publishResult, setPublishResult] = useState("");
  const canPublish = !!user && managementRoles.includes(user.role as UserRole);
  const announcements = data?.announcements ?? [];

  useEffect(() => {
    if (!open || audienceType !== "roles") return;
    setRecipientId("all");
    setLoadingRecipients(true);
    fetch(`/api/announcements/recipients?role=${encodeURIComponent(audienceRole)}`)
      .then((response) => response.ok ? response.json() : { users: [] })
      .then((result) => setRecipients(Array.isArray(result.users) ? result.users : []))
      .catch(() => setRecipients([]))
      .finally(() => setLoadingRecipients(false));
  }, [open, audienceRole, audienceType]);

  async function setHidden(id: string, hidden: boolean) {
    const response = await fetch("/api/announcements", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, hidden }) });
    if (!response.ok) return;
    await mutate();
  }

  async function publish() {
    if (!title.trim() || !message.trim()) {
      setPublishError("Add a title and message before publishing.");
      return;
    }
    setPublishError("");
    setPublishResult("");
    setSending(true);
    try {
      const response = await fetch("/api/announcements", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title, message, priority, audienceType, audienceRoles: audienceType === "roles" ? [audienceRole] : [], audienceUserId: audienceType === "roles" && recipientId !== "all" ? recipientId : null }) });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new Error(result?.error || "The announcement could not be published.");
      setTitle(""); setMessage(""); setPublishError(""); setOpen(false);
      setPublishResult(`Published to ${result?.recipientCount ?? 0} active recipient${result?.recipientCount === 1 ? "" : "s"}.`);
      await mutate();
    } catch (error) {
      setPublishError(error instanceof Error ? error.message : "The announcement could not be published. Try again.");
    } finally {
      setSending(false);
    }
  }

  return (
    <Card className={isPage ? "border-0 bg-transparent shadow-none" : "hover:shadow-xl transition-all duration-300 bg-white/70 dark:bg-gray-800/70 backdrop-blur-sm border border-orange-200 dark:border-orange-700 rounded-3xl md:hover:scale-105 relative overflow-hidden"}>{!isPage && <div className="absolute inset-0 bg-gradient-to-br from-orange-100/20 via-amber-100/20 to-yellow-100/20 dark:from-orange-900/20 dark:via-amber-900/20 dark:to-yellow-900/20" />}
      <CardHeader className={isPage ? "flex flex-col gap-3 border-b border-orange-100 px-0 pb-4 dark:border-orange-800 sm:flex-row sm:items-center sm:justify-between" : "relative z-10 flex flex-row items-start justify-between gap-3 rounded-t-3xl bg-gradient-to-r from-orange-500/10 via-amber-500/10 to-yellow-500/10 pb-3 dark:from-orange-400/10 dark:via-amber-400/10 dark:to-yellow-400/10"}>
        <div className="flex items-start gap-3">
          <div className="rounded-xl bg-orange-100 p-2 text-orange-700 dark:bg-orange-950 dark:text-orange-300"><Megaphone className="size-5" aria-hidden="true" /></div>
          <div>
            <CardTitle className="text-base">{isPage ? "Announcements" : "Announcement"}</CardTitle>
            <CardDescription>
              {canPublish
                ? isPage
                  ? "Publish, review, and manage updates for your operational teams."
                  : "Publish important updates for your operational teams."
                : isPage
                  ? "Read announcements and service briefings posted by management."
                  : "View operational updates and briefings from management."}
            </CardDescription>
          </div>
        </div>
        {isPage && canPublish && <Dialog open={open} onOpenChange={(nextOpen) => { setOpen(nextOpen); if (nextOpen) setPublishError(""); }}><DialogTrigger asChild><Button size="sm" className="shrink-0"><Plus data-icon="inline-start" />Post</Button></DialogTrigger><DialogContent className="max-h-[90dvh] overflow-y-auto"><DialogHeader><DialogTitle>Publish announcement</DialogTitle><DialogDescription>Send a clear update to eligible staff below your role in the hierarchy. Management recipients can be included when selected.</DialogDescription><p className="rounded-lg border bg-muted/40 p-3 text-sm text-muted-foreground">{audienceType === "all" ? "All active staff, including your own management team, will be notified." : `Only active ${getRoleDisplayName(audienceRole)} staff will be notified.`}</p>{publishError && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">{publishError}</p>}</DialogHeader><div className="flex flex-col gap-4"><div className="flex flex-col gap-2"><Label htmlFor="announcement-title">Title</Label><Input id="announcement-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Weekend service briefing" maxLength={160} /></div><div className="flex flex-col gap-2"><Label htmlFor="announcement-message">Message</Label><Textarea id="announcement-message" value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Write the announcement for your team..." rows={5} maxLength={5000} /></div><div className="grid gap-4 sm:grid-cols-2"><div className="flex flex-col gap-2"><Label>Priority</Label><Select value={priority} onValueChange={setPriority}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="normal">Normal</SelectItem><SelectItem value="important">Important</SelectItem><SelectItem value="urgent">Urgent</SelectItem></SelectContent></Select></div><div className="flex flex-col gap-2"><Label>Audience</Label><Select value={audienceType} onValueChange={setAudienceType}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All staff</SelectItem><SelectItem value="roles">One role</SelectItem></SelectContent></Select></div></div>{audienceType === "roles" && <div className="flex flex-col gap-2"><Label>Role</Label><Select value={audienceRole} onValueChange={setAudienceRole}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{audienceRoles.filter((role) => (role === user?.role || role === "staff" || role === "kitchen" || role === "frontDesk" || role === "restaurantFrontDesk" || role === "waiterWaitress" || role === "housekeeping" || user?.role === "admin")).map((role) => <SelectItem key={role} value={role}>{getRoleDisplayName(role)}</SelectItem>)}</SelectContent></Select></div>}</div>{audienceType === "roles" && <div className="flex flex-col gap-2 rounded-lg border bg-muted/30 p-3"><Label htmlFor="announcement-recipient">Existing user (optional)</Label><Select value={recipientId} onValueChange={setRecipientId} disabled={loadingRecipients}><SelectTrigger id="announcement-recipient"><SelectValue placeholder={loadingRecipients ? "Loading users..." : "All users in selected role"} /></SelectTrigger><SelectContent><SelectItem value="all">All users in selected role</SelectItem>{recipients.map((recipient) => <SelectItem key={recipient.id} value={recipient.id}>{recipient.name || recipient.email} ({recipient.email})</SelectItem>)}</SelectContent></Select>{!loadingRecipients && recipients.length === 0 && <p className="text-xs text-muted-foreground">No active users found for this role.</p>}</div>}<DialogFooter><Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button><Button onClick={() => void publish()} disabled={sending || !title.trim() || !message.trim()}><Send data-icon="inline-start" />{sending ? "Publishing…" : "Publish announcement"}</Button></DialogFooter></DialogContent></Dialog>}
      </CardHeader>
      {publishResult && <p role="status" className="mb-3 rounded-lg border border-primary/30 bg-primary/5 p-3 text-sm text-primary">{publishResult}</p>}<CardContent className={isPage ? "flex flex-col gap-3 px-0 pt-4" : "relative z-10 flex flex-col gap-3 pt-0"}>
        <div className={isPage ? "announcement-scroll-area flex max-h-[min(68vh,48rem)] min-h-0 flex-col gap-3 overflow-y-auto pr-1 overscroll-contain [scrollbar-width:thin]" : "announcement-scroll-area flex max-h-[min(60vh,38rem)] flex-col gap-3 overflow-y-auto pr-1"}>
        {isPage && (announcements.length === 0 ? <div className="flex items-center gap-3 rounded-xl border border-dashed p-4 text-sm text-muted-foreground"><ShieldAlert className="size-4" />No active announcements.</div> : announcements.map((item) => <article key={item.id} className="rounded-xl border bg-background/70 p-3"><div className="flex items-start justify-between gap-3"><span className="text-xs font-medium text-muted-foreground">{item.archived_at ? "Hidden" : "Visible"}</span>{canPublish && <Button type="button" variant="outline" size="sm" onClick={() => setHidden(item.id, !item.archived_at)}>{item.archived_at ? "Unhide" : "Hide"}</Button>}</div><div className="flex items-start justify-between gap-3"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><h3 className="font-semibold">{item.title}</h3>{item.priority !== "normal" && <Badge variant={item.priority === "urgent" ? "destructive" : "secondary"}>{item.priority}</Badge>}</div><p className="mt-1 line-clamp-2 text-sm leading-6 text-muted-foreground">{item.message}</p></div>{!item.is_read && <span className="mt-1 size-2 shrink-0 rounded-full bg-primary" aria-label="Unread announcement" />}</div><div className="mt-2 text-xs text-muted-foreground">{item.created_by_name} · {getRoleDisplayName(item.created_by_role)} · {new Date(item.created_at).toLocaleString()}</div></article>))}
        {!isPage && <Link href="/announcements" className="inline-flex min-h-10 w-full items-center justify-center rounded-2xl bg-gradient-to-r from-orange-500 via-amber-500 to-yellow-500 px-4 py-2 text-sm font-semibold text-white shadow-lg transition hover:from-orange-600 hover:via-amber-600 hover:to-yellow-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 focus-visible:ring-offset-2">Open announcements</Link>}
        </div>
      </CardContent>
    </Card>
  );
}

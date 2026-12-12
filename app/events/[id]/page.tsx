import EventDetailWorkspace from "@/components/events/event-detail-workspace";
import { RoleGuard } from "@/components/role-guard";

export default async function EventDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ print?: string }>;
}) {
  const { id } = await params;
  const { print } = await searchParams;
  return (
    <RoleGuard section="events">
      <EventDetailWorkspace eventId={id} autoPrint={print === "mock"} />
    </RoleGuard>
  );
}

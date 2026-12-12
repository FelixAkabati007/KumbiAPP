import { NextResponse } from "next/server";
import { z } from "zod";
import { requirePermission } from "@/lib/api-auth";
import { query } from "@/lib/db";

const refundSchema = z.object({
  payment_intent_id: z.string().trim().min(1),
  amount: z.number().finite().positive().optional(),
  reason: z.enum(["duplicate", "fraudulent", "requested_by_customer"]).optional(),
});

/**
 * POST /api/edge/process-refund
 * Issues a Stripe refund when STRIPE_SECRET_KEY is configured and records an audit log entry.
 */
export async function POST(req: Request) {
  try {
    const { session, error } = await requirePermission("refunds");
    if (error) return error;

    const stripeSecretKey = process.env.STRIPE_SECRET_KEY;
    if (!stripeSecretKey) {
      return NextResponse.json(
        { error: "Stripe refunds are not configured on this server" },
        { status: 501 },
      );
    }

    const rawBody = await req.json().catch(() => null);
    const parsed = refundSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Missing or invalid payment_intent_id", details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const { payment_intent_id, amount, reason } = parsed.data;
    const formBody = new URLSearchParams({ payment_intent: payment_intent_id });
    if (amount !== undefined) {
      formBody.set("amount", String(Math.round(amount * 100)));
    }
    if (reason) {
      formBody.set("reason", reason);
    }

    const stripeRes = await fetch("https://api.stripe.com/v1/refunds", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${stripeSecretKey}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: formBody.toString(),
    });

    const payload = await stripeRes.json().catch(() => null);
    if (!stripeRes.ok || !payload?.id) {
      return NextResponse.json(
        { error: payload?.error?.message || "Stripe refund failed" },
        { status: stripeRes.status >= 400 ? stripeRes.status : 502 },
      );
    }

    await query(
      `INSERT INTO transaction_logs
       (transaction_id, amount, currency, status, payment_method, metadata)
       VALUES ($1, $2, $3, $4, 'card', $5::jsonb)`,
      [
        payload.id,
        typeof payload.amount === "number" ? payload.amount / 100 : amount ?? 0,
        String(payload.currency || "ghs").toUpperCase(),
        payload.status || "refunded",
        JSON.stringify({
          type: "stripe_refund",
          paymentIntentId: payment_intent_id,
          reason: reason || null,
          processedBy: session?.id || null,
        }),
      ],
    ).catch((err) => {
      console.warn("[edge/process-refund] Failed to persist refund log:", err);
    });

    return NextResponse.json({
      success: true,
      refundId: payload.id,
      status: payload.status,
    });
  } catch (err: unknown) {
    console.error("process-refund error", err);
    return NextResponse.json(
      { error: "Failed to process refund" },
      { status: 500 },
    );
  }
}

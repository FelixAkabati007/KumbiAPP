import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { query } from "@/lib/db";

const SIGNATURE_TOLERANCE_SECONDS = 300;

function verifyStripeSignature(rawBody: string, header: string, secret: string): boolean {
  const parts = header.split(",").map((part) => part.trim());
  const timestamp = parts.find((p) => p.startsWith("t="))?.slice(2);
  const signatures = parts.filter((p) => p.startsWith("v1=")).map((p) => p.slice(3));

  if (!timestamp || signatures.length === 0) return false;
  const tsNum = Number(timestamp);
  if (!Number.isFinite(tsNum) || Math.abs(Date.now() / 1000 - tsNum) > SIGNATURE_TOLERANCE_SECONDS) {
    return false;
  }

  const expected = crypto
    .createHmac("sha256", secret)
    .update(`${timestamp}.${rawBody}`, "utf8")
    .digest("hex");
  const expectedBuf = Buffer.from(expected, "hex");

  return signatures.some((sig) => {
    if (!/^[0-9a-f]+$/i.test(sig) || sig.length !== expected.length) return false;
    return crypto.timingSafeEqual(expectedBuf, Buffer.from(sig, "hex"));
  });
}

/**
 * POST /api/edge/stripe-webhook
 * Verifies Stripe webhook signatures using STRIPE_WEBHOOK_SECRET before handling events.
 */
export async function POST(req: Request) {
  try {
    const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
    if (!webhookSecret) {
      return NextResponse.json(
        { error: "Stripe webhook secret is not configured on this server" },
        { status: 501 },
      );
    }

    const sig = req.headers.get("stripe-signature");
    if (!sig) {
      return NextResponse.json({ error: "Missing stripe-signature" }, { status: 400 });
    }

    const rawBody = await req.text();
    if (!verifyStripeSignature(rawBody, sig, webhookSecret)) {
      return NextResponse.json({ error: "Invalid stripe-signature" }, { status: 400 });
    }

    const event = JSON.parse(rawBody) as {
      type?: string;
      data?: { object?: { id?: string; metadata?: Record<string, string> } };
    };

    if (event.type === "payment_intent.succeeded" && event.data?.object?.id) {
      const orderRef = event.data.object.metadata?.orderId || event.data.object.id;
      await query(
        `UPDATE orders SET status = 'paid', updated_at = NOW() WHERE id::text = $1 OR order_number = $1`,
        [orderRef],
      ).catch((err) => {
        console.warn("[edge/stripe-webhook] Order status update skipped:", err);
      });
    }

    return NextResponse.json({ received: true });
  } catch (err: unknown) {
    console.error("stripe-webhook error", err);
    return NextResponse.json({ error: "Webhook handler failed" }, { status: 400 });
  }
}

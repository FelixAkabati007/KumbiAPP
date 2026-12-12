import { NextResponse } from "next/server";
import { z } from "zod";
import { requirePermission } from "@/lib/api-auth";

const createIntentSchema = z.object({
  amount: z.number().finite().positive(),
  currency: z.string().trim().min(3).max(10).default("ghs"),
});

/**
 * POST /api/edge/create-payment-intent
 * Creates a Stripe PaymentIntent when STRIPE_SECRET_KEY is configured, or fails closed.
 */
export async function POST(req: Request) {
  try {
    const { error } = await requirePermission("payments");
    if (error) return error;

    const stripeSecretKey = process.env.STRIPE_SECRET_KEY;
    if (!stripeSecretKey) {
      return NextResponse.json(
        { error: "Stripe payments are not configured on this server" },
        { status: 501 },
      );
    }

    const rawBody = await req.json().catch(() => null);
    const parsed = createIntentSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Valid positive amount is required", details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    const { amount, currency } = parsed.data;
    const minorUnits = Math.round(amount * 100);
    const formBody = new URLSearchParams({
      amount: String(minorUnits),
      currency: currency.toLowerCase(),
    });

    const stripeRes = await fetch("https://api.stripe.com/v1/payment_intents", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${stripeSecretKey}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: formBody.toString(),
    });

    const payload = await stripeRes.json().catch(() => null);
    if (!stripeRes.ok || !payload?.client_secret || !payload?.id) {
      return NextResponse.json(
        { error: payload?.error?.message || "Stripe payment intent creation failed" },
        { status: stripeRes.status >= 400 ? stripeRes.status : 502 },
      );
    }

    return NextResponse.json({
      clientSecret: payload.client_secret,
      id: payload.id,
    });
  } catch (err: unknown) {
    console.error("create-payment-intent error", err);
    return NextResponse.json(
      { error: "Failed to create payment intent" },
      { status: 500 },
    );
  }
}

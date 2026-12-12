"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { LogoDisplay } from "@/components/logo-display";

interface TrackedItem {
  name: string;
  quantity: number;
  price: number;
}

interface TrackedOrder {
  orderNumber: string;
  status: string;
  orderType: string;
  total: number;
  date: string;
  items: TrackedItem[];
}

interface TrackOrderPageProps {
  params?: Promise<{ orderNumber?: string; [key: string]: unknown }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}

export default function TrackOrderPage({ params }: TrackOrderPageProps) {
  const [order, setOrder] = useState<TrackedOrder | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [orderNumber, setOrderNumber] = useState<string>("");

  useEffect(() => {
    let canceled = false;
    setLoading(true);
    setErrorMessage(null);

    const resolveParams = async () => {
      const resolved = await params;
      const orderNum =
        typeof resolved?.orderNumber === "string" ? resolved.orderNumber.trim() : "";

      if (!canceled) {
        setOrderNumber(orderNum);
      }

      if (!orderNum) {
        if (!canceled) {
          setOrder(null);
          setLoading(false);
        }
        return;
      }

      try {
        const res = await fetch(`/api/public/track/${encodeURIComponent(orderNum)}`, {
          cache: "no-store",
        });
        if (!res.ok) {
          if (!canceled) {
            if (res.status >= 500) {
              setErrorMessage("Order tracking is temporarily unavailable. Please try again.");
            }
            setOrder(null);
            setLoading(false);
          }
          return;
        }
        const data = (await res.json()) as TrackedOrder;
        if (!canceled) {
          setOrder(data);
          setLoading(false);
        }
      } catch {
        if (!canceled) {
          setErrorMessage("Unable to reach the tracking service.");
          setOrder(null);
          setLoading(false);
        }
      }
    };

    void resolveParams();

    return () => {
      canceled = true;
    };
  }, [params]);

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen">
        <span className="text-gray-400 text-lg">Loading...</span>
      </div>
    );
  }

  if (!order) {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen p-4">
        <Card className="max-w-md w-full p-6 text-center">
          <CardHeader>
            <CardTitle>{errorMessage ? "Tracking Unavailable" : "Order Not Found"}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="mb-4 text-sm text-muted-foreground">
              {errorMessage ? (
                errorMessage
              ) : (
                <>
                  No order found for{" "}
                  <span className="font-mono bg-orange-100 px-2 py-1 rounded">
                    {orderNumber || ""}
                  </span>
                  .
                </>
              )}
            </p>
            <Link href="/login">
              <Button variant="outline">Back to Sign In</Button>
            </Link>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center min-h-screen bg-gradient-to-br from-orange-50 via-amber-50 to-yellow-100 dark:from-orange-950 dark:via-amber-950 dark:to-yellow-950 p-4">
      <Card className="max-w-lg w-full mt-8">
        <CardHeader className="flex flex-col items-center">
          <LogoDisplay size="sm" />
          <CardTitle>Order Tracking</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="mb-4 flex flex-col gap-2 text-sm">
            <div>
              <span className="font-semibold">Order Number:</span>{" "}
              <span className="font-mono">{order.orderNumber}</span>
            </div>
            <div>
              <span className="font-semibold">Status:</span>{" "}
              <span className="capitalize font-medium">{order.status}</span>
            </div>
            <div>
              <span className="font-semibold">Date:</span>{" "}
              {new Date(order.date).toLocaleDateString()}{" "}
              <span className="ml-2 font-semibold">Time:</span>{" "}
              {new Date(order.date).toLocaleTimeString()}
            </div>
            <div>
              <span className="font-semibold">Order Type:</span>{" "}
              {order.orderType}
            </div>
            <div>
              <span className="font-semibold">Total:</span> ₵
              {order.total.toFixed(2)}
            </div>
          </div>
          {order.items.length > 0 && (
            <>
              <div className="mb-2 font-semibold">Items:</div>
              <ul className="mb-4 space-y-1">
                {order.items.map((item, idx) => (
                  <li
                    key={`${item.name}-${idx}`}
                    className="flex justify-between text-xs border-b border-orange-100 py-1"
                  >
                    <span>
                      {item.name} x{item.quantity}
                    </span>
                    <span>₵{(item.price * item.quantity).toFixed(2)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
          <Link href="/login">
            <Button variant="outline">Back to Sign In</Button>
          </Link>
        </CardContent>
      </Card>
    </div>
  );
}

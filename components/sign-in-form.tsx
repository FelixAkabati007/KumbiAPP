"use client";

import { useState } from "react";
import Link from "next/link";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { loginSchema, type LoginInput } from "@/lib/validations/auth";
import { Button } from "@/components/ui/button";
import { AuthShell, AuthSpinner } from "@/components/auth-shell";
import { Input } from "@/components/ui/input";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Eye, EyeOff, Lock, Mail } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { useLoading } from "@/components/loading-provider";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";

export function SignInForm() {
  const { login, isDatabaseReady } = useAuth();
  const { showLoading, hideLoading, isLoading } = useLoading();
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [errorCode, setErrorCode] = useState<string | undefined>(undefined);

  const form = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
    defaultValues: {
      email: "",
      password: "",
    },
  });

  const onSubmit = async (data: LoginInput) => {
    setError("");
    setErrorCode(undefined);
    showLoading("Signing in...");

    try {
      const result = await login(data.email, data.password);

      if (result.success) {
        let targetPath = "/";
        if (typeof window !== "undefined") {
          const fromParam = new URLSearchParams(window.location.search).get("from") || "";
          if (
            fromParam.startsWith("/") &&
            !fromParam.startsWith("//") &&
            !fromParam.startsWith("/login")
          ) {
            targetPath = fromParam;
          }
        }
        // Replace the login document so the new auth cookie is read by middleware and server components.
        window.location.replace(targetPath);
      } else {
        setErrorCode(result.code);
        setError(result.error || "Invalid email or password. Please try again.");
      }
    } catch (err) {
      console.error("Sign in error:", err);
      setError("Sign in is temporarily unavailable. Please try again.");
    } finally {
      hideLoading();
    }
  };

  const isDatabaseOutage =
    errorCode === "database_quota_exceeded" || errorCode === "database_unavailable";

  return (
    <AuthShell
      title="Sign into Sales Terminal"
      description={
        <>
          Enter your credentials to access the sales terminal
          {!isDatabaseReady && (
            <span className="mt-2 block text-xs text-amber-600 dark:text-amber-400">
              Connecting to database. Please wait...
            </span>
          )}
        </>
      }
    >
      {error && (
        <Alert
          className={
            isDatabaseOutage
              ? "border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/30 rounded-2xl"
              : "border-red-200 dark:border-red-700 bg-red-50 dark:bg-red-900/20 rounded-2xl"
          }
        >
          <AlertDescription
            className={
              isDatabaseOutage
                ? "text-amber-900 dark:text-amber-200 text-sm"
                : "text-red-700 dark:text-red-300 text-sm"
            }
          >
            {error}
          </AlertDescription>
        </Alert>
      )}

      <Form {...form}>
        <form
          method="post"
          noValidate
          autoComplete="on"
          onSubmit={form.handleSubmit(onSubmit)}
          className="space-y-4"
        >
          <FormField
            control={form.control}
            name="email"
            render={({ field }) => (
              <FormItem>
                <FormLabel className="text-sm font-medium text-gray-700 dark:text-gray-300">
                  Email Address
                </FormLabel>
                <FormControl>
                  <div className="relative">
                    <Mail className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-gray-400" />
                    <Input
                      placeholder="Enter your email address"
                      type="email"
                      autoComplete="email"
                      inputMode="email"
                      className="min-h-11 rounded-2xl border-orange-200 bg-white/50 pl-10 dark:border-orange-700 dark:bg-gray-800/50 focus:border-orange-500 dark:focus:border-orange-400"
                      disabled={isLoading || form.formState.isSubmitting}
                      {...field}
                    />
                  </div>
                </FormControl>
                <FormMessage className="text-xs text-red-600 dark:text-red-400" />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="password"
            render={({ field }) => (
              <FormItem>
                <FormLabel className="text-sm font-medium text-gray-700 dark:text-gray-300">
                  Password
                </FormLabel>
                <FormControl>
                  <div className="relative">
                    <Lock className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-gray-400" />
                    <Input
                      type={showPassword ? "text" : "password"}
                      autoComplete="current-password"
                      placeholder="Enter your password"
                      className="min-h-11 rounded-2xl border-orange-200 bg-white/50 pl-10 pr-10 dark:border-orange-700 dark:bg-gray-800/50 focus:border-orange-500 dark:focus:border-orange-400"
                      disabled={isLoading || form.formState.isSubmitting || !isDatabaseReady}
                      {...field}
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="absolute right-0 top-0 h-full min-w-11 px-3 py-2 hover:bg-transparent"
                      onClick={() => setShowPassword(!showPassword)}
                      aria-label={showPassword ? "Hide password" : "Show password"}
                      disabled={isLoading}
                    >
                      {showPassword ? (
                        <EyeOff className="h-4 w-4 text-gray-400" />
                      ) : (
                        <Eye className="h-4 w-4 text-gray-400" />
                      )}
                      <span className="sr-only">
                        {showPassword ? "Hide password" : "Show password"}
                      </span>
                    </Button>
                  </div>
                </FormControl>
                <FormMessage className="text-xs text-red-600 dark:text-red-400" />
              </FormItem>
            )}
          />

          <div className="flex justify-end">
            <Link
              href="/forgot-password"
              className="text-xs font-normal text-orange-600 hover:underline dark:text-orange-400"
            >
              Forgot password?
            </Link>
          </div>

          <Button
            type="submit"
            className="min-h-12 w-full rounded-2xl bg-gradient-to-r from-orange-500 via-amber-500 to-yellow-500 px-4 py-3 text-base font-medium text-white shadow-lg transition-colors duration-150 hover:from-orange-600 hover:via-amber-600 hover:to-yellow-600 sm:min-h-14 sm:text-lg"
            disabled={isLoading || form.formState.isSubmitting || !isDatabaseReady}
          >
            {isLoading ? <AuthSpinner label="Signing in..." /> : "Sign In"}
          </Button>
        </form>
      </Form>
    </AuthShell>
  );
}

import type { Instrumentation } from "next";
import * as Sentry from "@sentry/nextjs";
import { getProductionConfigurationIssues } from "@/lib/production-config";

export function register() {
  const dsn = process.env.SENTRY_DSN;
  if (dsn && !dsn.startsWith("your-")) {
    Sentry.init({
      dsn,
      tracesSampleRate: process.env.NODE_ENV === "production" ? 0.1 : 1.0,
      environment: process.env.NODE_ENV ?? "development",
    });
  }
  const issues = getProductionConfigurationIssues();
  if (issues.length > 0) {
    console.error("Production configuration is incomplete.", issues);
  }
}

export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  Sentry.captureRequestError(error, request, context);
};

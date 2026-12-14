type PaystackApiResponse<T> = {
  status: boolean;
  message?: string;
  data: T;
};

export type PaystackTransaction = {
  status: string;
  reference: string;
  amount: number;
  currency: string;
  metadata?: Record<string, unknown> | string;
  customer?: { email?: string };
};

function getSecretKey() {
  const secretKey = process.env.PAYSTACK_SECRET_KEY;
  if (!secretKey) throw new Error("Paystack checkout is not configured.");
  return secretKey;
}

async function paystackRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`https://api.paystack.co/${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${getSecretKey()}`,
      "Content-Type": "application/json",
      ...init?.headers,
    },
    signal: AbortSignal.timeout(10_000),
    cache: "no-store",
  });
  const result = await response.json().catch(() => null) as PaystackApiResponse<T> | null;
  if (!response.ok || !result?.status) {
    throw new Error(result?.message || "Paystack could not complete the payment request.");
  }
  return result.data;
}

export function initializePaystackTransaction(input: {
  email: string;
  amountKobo: number;
  reference: string;
  callbackUrl: string;
  metadata: Record<string, string | number>;
}) {
  return paystackRequest<{ authorization_url: string; reference: string }>("transaction/initialize", {
    method: "POST",
    body: JSON.stringify({
      email: input.email,
      amount: input.amountKobo,
      currency: "NGN",
      reference: input.reference,
      callback_url: input.callbackUrl,
      metadata: input.metadata,
    }),
  });
}

export function verifyPaystackTransaction(reference: string) {
  return paystackRequest<PaystackTransaction>(`transaction/verify/${encodeURIComponent(reference)}`);
}

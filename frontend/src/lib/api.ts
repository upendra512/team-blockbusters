import type {
  ShipmentIntent, CarrierQuote, LiveMarketData,
  NegotiationResult, EscrowInfo, DeliverResponse,
  VerifyReleaseResponse, NegotiationMessage,
} from "./types";

const BASE = "/api";
const REQUEST_TIMEOUT_MS = 15_000;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;
const isPositiveNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value > 0;

const isMarketData = (value: unknown): value is LiveMarketData =>
  isRecord(value) && isPositiveNumber(value.distance_km) && isPositiveNumber(value.algo_inr_rate);
const isCarrierQuotes = (value: unknown): value is CarrierQuote[] =>
  Array.isArray(value) && value.length > 0 && value.every((quote) =>
    isRecord(quote) && typeof quote.carrier_id === "string" && isPositiveNumber(quote.price_inr)
  );
const isNegotiationMessage = (value: unknown): value is NegotiationMessage =>
  isRecord(value) &&
  ["buyer", "seller", "system"].includes(String(value.sender)) &&
  ["offer", "counter", "accept", "info"].includes(String(value.status)) &&
  typeof value.content === "string";
// SSE bypasses the Next.js rewrite proxy directly to avoid response buffering issues.
const SSE_BASE =
  typeof window !== "undefined"
    ? `${(process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:8000").replace(/\/$/, "")}/api`
    : "/api";

async function responseError(res: Response): Promise<Error> {
  const fallback = `Request failed with status ${res.status}`;
  const body = await res.text();
  if (!body) return new Error(fallback);
  try {
    const parsed: unknown = JSON.parse(body);
    if (isRecord(parsed)) {
      const message = [parsed.detail, parsed.error, parsed.message]
        .find((value): value is string => typeof value === "string" && value.trim().length > 0);
      if (message) return new Error(message.trim().slice(0, 300));
    }
    return new Error(fallback);
  } catch {
    const message = body.replace(/\s+/g, " ").trim().slice(0, 300);
    return new Error(message || fallback);
  }
}

export async function sendChatMessage(message: string, sessionId: string) {
  const res = await fetch(`${BASE}/chat/message`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message, session_id: sessionId }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) throw await responseError(res);
  const data: unknown = await res.json();
  if (
    !isRecord(data) ||
    typeof data.reply !== "string" ||
    typeof data.session_id !== "string" ||
    typeof data.shipment_ready !== "boolean" ||
    (data.shipment_ready && !isRecord(data.shipment_intent))
  ) {
    throw new Error("Chat service returned an invalid response");
  }
  return data as unknown as {
    reply: string;
    session_id: string;
    shipment_ready: boolean;
    shipment_intent?: ShipmentIntent;
  };
}

export async function fetchQuotes(intent: ShipmentIntent) {
  const res = await fetch(`${BASE}/freight/quotes`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(intent),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) throw await responseError(res);
  const data: unknown = await res.json();
  if (
    !isRecord(data) ||
    !Array.isArray(data.quotes) ||
    !isRecord(data.market_data) ||
    typeof data.buyer_analysis !== "string"
  ) {
    throw new Error("Quote service returned an invalid response");
  }
  return data as unknown as {
    quotes: CarrierQuote[];
    market_data: LiveMarketData;
    buyer_analysis: string;
  };
}

export function startNegotiationStream(
  intent: ShipmentIntent,
  onMarket: (m: LiveMarketData) => void,
  onQuotes: (q: CarrierQuote[]) => void,
  onMessage: (m: NegotiationMessage) => void,
  onDone: () => void,
  onError: (e: Event) => void,
): EventSource {
  const params = new URLSearchParams({
    origin_pincode: intent.origin_pincode,
    destination_pincode: intent.destination_pincode,
    weight_kg: String(intent.weight_kg),
    max_budget_inr: String(intent.max_budget_inr),
    pickup_date: intent.pickup_date,
    length_cm: String(intent.length_cm),
    width_cm: String(intent.width_cm),
    height_cm: String(intent.height_cm),
    package_type: intent.package_type,
    user_type: intent.user_type,
    delivery_priority: intent.delivery_priority ?? "cheapest",
  });

  const es = new EventSource(`${SSE_BASE}/freight/negotiate/stream?${params}`);
  const parseEvent = <T>(
    event: Event,
    validator: (value: unknown) => value is T,
    handler: (value: T) => void,
  ) => {
    try {
      const value: unknown = JSON.parse((event as MessageEvent<string>).data);
      if (!validator(value)) throw new Error("Invalid negotiation event");
      handler(value);
    } catch {
      es.close();
      onError(new Event("error"));
    }
  };
  es.addEventListener("market", (e) => parseEvent(e, isMarketData, onMarket));
  es.addEventListener("quotes", (e) => parseEvent(e, isCarrierQuotes, onQuotes));
  es.addEventListener("message", (e) => parseEvent(e, isNegotiationMessage, onMessage));
  es.addEventListener("done", () => { es.close(); onDone(); });
  es.onerror = (e) => { es.close(); onError(e); };
  return es;
}

export async function createEscrow(
  sessionId: string,
  negotiationResult: NegotiationResult,
  shipmentIntent: ShipmentIntent,
): Promise<EscrowInfo> {
  const res = await fetch(`${BASE}/freight/escrow/create`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      session_id: sessionId,
      negotiation_result: negotiationResult,
      shipment_intent: shipmentIntent,
    }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) throw await responseError(res);
  const data: unknown = await res.json();
  if (
    !isRecord(data) ||
    typeof data.app_id !== "number" || !Number.isSafeInteger(data.app_id) || data.app_id <= 0 ||
    typeof data.amount_algo !== "number" || !Number.isFinite(data.amount_algo) || data.amount_algo <= 0 ||
    typeof data.status !== "string"
  ) {
    throw new Error("Escrow service returned an invalid response");
  }
  return data as unknown as EscrowInfo;
}

export async function submitDelivery(
  appId: number,
  carrierId: string,
  shipmentIntent: ShipmentIntent,
  negotiationResult: NegotiationResult,
): Promise<DeliverResponse> {
  const res = await fetch(`${BASE}/freight/escrow/${appId}/deliver`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      app_id: appId,
      carrier_id: carrierId,
      shipment_intent: shipmentIntent,
      negotiation_result: negotiationResult,
    }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) throw await responseError(res);
  const data: unknown = await res.json();
  if (
    !isRecord(data) ||
    !isRecord(data.delivery_receipt) ||
    typeof data.delivery_receipt.truck_number !== "string" ||
    typeof data.delivery_receipt.driver_name !== "string" ||
    typeof data.delivery_hash !== "string" || !data.delivery_hash ||
    typeof data.tx_id !== "string" || !data.tx_id
  ) {
    throw new Error("Delivery service returned an invalid response");
  }
  return data as unknown as DeliverResponse;
}

export async function verifyAndRelease(
  appId: number,
  deliveryReceipt: DeliverResponse["delivery_receipt"],
  shipmentIntent: ShipmentIntent,
  negotiationResult: NegotiationResult,
  marketData: LiveMarketData,
): Promise<VerifyReleaseResponse> {
  const res = await fetch(`${BASE}/freight/escrow/${appId}/verify-release`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      app_id: appId,
      delivery_receipt: deliveryReceipt,
      shipment_intent: shipmentIntent,
      negotiation_result: negotiationResult,
      market_data: marketData,
    }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) throw await responseError(res);
  const data: unknown = await res.json();
  const verification = isRecord(data) && data.verification;
  if (
    !isRecord(data) ||
    !isRecord(verification) ||
    typeof verification.passed !== "boolean" ||
    typeof verification.score !== "number" || !Number.isSafeInteger(verification.score) ||
    !Array.isArray(verification.checks) ||
    typeof data.released !== "boolean" ||
    (data.release_tx_id !== undefined && typeof data.release_tx_id !== "string") ||
    (data.refund_tx_id !== undefined && typeof data.refund_tx_id !== "string")
  ) {
    throw new Error("Verification service returned an invalid response");
  }
  return data as unknown as VerifyReleaseResponse;
}

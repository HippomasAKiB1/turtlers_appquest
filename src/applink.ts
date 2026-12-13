// Applink client written from the published API contract (dev.applink.com.bd).
// Server-side only: it holds the application password.

const env = (name: string) => process.env[name]?.trim() || undefined;

function required(name: string): string {
  const v = env(name);
  if (!v) throw new Error(`Missing env ${name}. Copy .env.example to .env.`);
  return v;
}

const APP_ID = required("APPLINK_APP_ID");
const PASSWORD = required("APPLINK_PASSWORD");

// One URL per provisioned service; unset = not enabled on our application.
const URLS = {
  sms: env("APPLINK_SMS_SEND_URL"),
  ussd: env("APPLINK_USSD_SEND_URL"),
  subscription: env("APPLINK_SUBSCRIPTION_SEND_URL"),
  queryBase: env("APPLINK_SUBSCRIPTION_QUERY_BASE_URL"),
  otpRequest: env("APPLINK_OTP_REQUEST_URL"),
  otpVerify: env("APPLINK_OTP_VERIFY_URL"),
};
type Service = keyof typeof URLS;

export const enabledServices = () => (Object.keys(URLS) as Service[]).filter((s) => URLS[s]);

export class ApplinkError extends Error {
  code: string;
  constructor(code: string, detail: string, service: string) {
    super(`[applink] ${service} failed: ${code} ${detail}`);
    this.code = code;
  }
}

type Res = { statusCode: string; statusDetail?: string; [k: string]: unknown };

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

async function post(service: Service, body: Record<string, unknown>): Promise<Res> {
  const url = URLS[service];
  if (!url) throw new Error(`[applink] ${service} is not configured (API not enabled or URL missing).`);
  const u = new URL(url);
  if (u.protocol !== "https:" && !LOOPBACK.has(u.hostname)) {
    throw new Error(`[applink] refusing plain HTTP to ${u.hostname}: credentials would leak`);
  }
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json;charset=utf-8" },
    body: JSON.stringify({ applicationId: APP_ID, password: PASSWORD, ...body }),
    signal: AbortSignal.timeout(15_000),
  });
  const data = (await res.json()) as Res;
  // Applink answers HTTP 200 for failures too: statusCode is the only truth.
  if (data.statusCode !== "S1000") throw new ApplinkError(data.statusCode, String(data.statusDetail ?? ""), service);
  return data;
}

/** Normalise any local/intl form to tel:880XXXXXXXXXX. Masked tel: values pass through untouched. */
export function toTel(msisdn: string): string {
  const t = (msisdn ?? "").trim();
  if (!t) throw new Error("empty address");
  if (/^tel:/i.test(t)) return t; // may be a masked subscriberId: opaque, never edit it
  let d = t.replace(/[\s()-]/g, "").replace(/^\+/, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (d.startsWith("0")) d = `880${d.slice(1)}`;
  return `tel:${d}`;
}

/** For logs only. */
export const mask = (tel: string) => {
  const b = tel.replace(/^tel:/i, "");
  return b.length <= 6 ? "tel:***" : `tel:${b.slice(0, 3)}***${b.slice(-3)}`;
};

/** `report`: ask for a delivery report (only where we act on it: alerts). */
export function sendSms(to: string[], message: string, report = false) {
  const dest = to.map(toTel);
  // tel:all would text every subscriber; this app only ever writes to named people.
  if (dest.some((d) => d.toLowerCase() === "tel:all")) throw new Error("[applink] tel:all broadcast is not allowed");
  return post("sms", { version: "1.0", message, destinationAddresses: dest, ...(report && { deliveryStatusRequest: "1" }) });
}

export const sendUssd = (sessionId: string, to: string, message: string, op: "mt-init" | "mt-cont" | "mt-fin") =>
  post("ussd", { version: "1.0", message, sessionId, ussdOperation: op, destinationAddress: toTel(to), encoding: "440" });

export const requestOtp = (subscriber: string) => post("otpRequest", { subscriberId: toTel(subscriber) });

export const verifyOtp = (referenceNo: string, otp: string) => post("otpVerify", { referenceNo, otp });

export const unregister = (subscriberId: string) => post("subscription", { subscriberId: toTel(subscriberId), action: "0" });

export const queryBase = async () => Number.parseInt(String((await post("queryBase", {})).baseSize ?? "0"), 10);

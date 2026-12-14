// The live setting while Applink's USSD is paused: the same end-to-end story with the morning question by SMS.
process.env.E2E_CHANNEL = "sms";
await import("./e2e.test.ts");

export function createProviderPacing() {
  if (Deno.env.get("LLM_SHARED_LIMITS_ENABLED") !== "true") return undefined;
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

  function rpc(name: string, body: object, deadline: number) {
    const timeout = Math.min(2000, Math.floor(deadline - performance.now()));
    if (!url || !key || timeout < 1) {
      throw Error("LLM pacing store unavailable");
    }
    return fetch(new URL("/rest/v1/rpc/" + name, url), {
      method: "POST",
      headers: {
        apikey: key,
        Authorization: "Bearer " + key,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeout),
      redirect: "error",
    });
  }

  return {
    async claim(provider: string, deadline: number): Promise<number> {
      const configured = Deno.env.get(
        provider.toUpperCase() + "_REQUESTS_PER_MINUTE",
      );
      const rpm = configured === undefined
        ? (provider === "gemini" ? 12 : 0)
        : Number(configured);
      if (!Number.isInteger(rpm) || rpm < 0 || rpm > 60_000) {
        throw Error("Invalid LLM provider rate");
      }
      const result = await rpc("claim_llm_provider", {
        p_provider: provider,
        p_interval_ms: rpm ? Math.ceil(60_000 / rpm) : 0,
      }, deadline);
      if (!result.ok) throw Error("LLM pacing claim failed");
      const seconds: unknown = await result.json();
      if (
        typeof seconds !== "number" || !Number.isSafeInteger(seconds) ||
        seconds < 0
      ) {
        throw Error("Invalid LLM pacing claim");
      }
      return seconds;
    },
    async cooldown(provider: string, seconds: number, deadline: number) {
      const result = await rpc("cooldown_llm_provider", {
        p_provider: provider,
        p_seconds: seconds,
      }, deadline);
      if (!result.ok) throw Error("LLM pacing cooldown failed");
    },
  };
}

export function providerRetryAfter(value: string | null): number {
  if (!value?.trim()) return 60;
  const seconds = /^\d+$/.test(value)
    ? Number(value)
    : Math.ceil((Date.parse(value) - Date.now()) / 1000);
  if (!Number.isFinite(seconds)) return 60;
  return Math.min(2_147_483_647, Math.max(1, seconds));
}

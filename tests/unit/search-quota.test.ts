import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  checkSearchQuota,
  consumeSearchQuota,
  markSearchProviderExhausted,
  resetSearchQuota,
  SEARCH_LIMITS,
  SEARCH_LIMIT_NOTE,
  SEARCH_QUOTA_NOTE,
} from "@/lib/ai/rate-limit";
import { searchWeb } from "@/lib/ai/web-search";

beforeEach(() => {
  resetSearchQuota();
  delete process.env.WEB_SEARCH_PROVIDER;
  delete process.env.BOCHA_API_KEY;
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.WEB_SEARCH_PROVIDER;
  delete process.env.BOCHA_API_KEY;
  resetSearchQuota();
});

describe("联网检索额度", () => {
  it("单个任务用满 6 次后拒绝，并给出等待提示", () => {
    // Arrange：跑满单任务额度
    for (let index = 0; index < SEARCH_LIMITS.perTaskHits; index += 1) {
      consumeSearchQuota("task-a");
    }

    // Act
    const decision = checkSearchQuota("task-a");

    // Assert
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toBe("task");
    expect(decision.retryAfterMs).toBeGreaterThan(0);
    expect(SEARCH_LIMIT_NOTE).toContain("请等待一下重试");
  });

  it("全局一分钟内超过 20 次后拒绝，即使换任务也拦", () => {
    for (let index = 0; index < SEARCH_LIMITS.globalHits; index += 1) {
      consumeSearchQuota(`task-${index}`);
    }

    const decision = checkSearchQuota("task-fresh");

    expect(decision.allowed).toBe(false);
    expect(decision.reason).toBe("global");
  });

  it("额度用完后进入冷却，期间直接拒绝", () => {
    markSearchProviderExhausted(30_000);

    const decision = checkSearchQuota("task-b");

    expect(decision.allowed).toBe(false);
    expect(decision.reason).toBe("cooldown");
    expect(decision.retryAfterMs).toBeLessThanOrEqual(30_000);
    expect(SEARCH_QUOTA_NOTE).toContain("请等待一下重试");
  });

  it("未超限时放行，且不同任务互不影响", () => {
    consumeSearchQuota("task-c");

    expect(checkSearchQuota("task-c").allowed).toBe(true);
    expect(checkSearchQuota("task-d").allowed).toBe(true);
  });

  it("被限流时不发起网络请求，直接返回提示文案", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    for (let index = 0; index < SEARCH_LIMITS.perTaskHits; index += 1) {
      consumeSearchQuota("task-e");
    }

    const outcome = await searchWeb("居民医保缴费标准查询", { taskId: "task-e" });

    expect(outcome.used).toBe(false);
    expect(outcome.limited).toBe("task");
    expect(outcome.note).toBe(SEARCH_LIMIT_NOTE);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("同一任务换着查询连发 6 次后，第 7 次被拒绝", async () => {
    process.env.BOCHA_API_KEY = "test-key";
    process.env.WEB_SEARCH_PROVIDER = "bocha";
    const fetchMock = vi.fn(async () => new Response(
      JSON.stringify({ data: { webPages: { value: [] } } }),
      { status: 200, headers: { "content-type": "application/json" } },
    ));
    vi.stubGlobal("fetch", fetchMock);

    for (let index = 0; index < SEARCH_LIMITS.perTaskHits; index += 1) {
      await searchWeb(`城乡居民医保缴费标准 变更${index}`, { taskId: "task-g" });
    }
    const outcome = await searchWeb("城乡居民医保缴费标准 第六次变更", { taskId: "task-g" });

    expect(outcome.limited).toBe("task");
    expect(outcome.note).toBe(SEARCH_LIMIT_NOTE);
    expect(fetchMock).toHaveBeenCalledTimes(SEARCH_LIMITS.perTaskHits);
  });

  it("博查返回 403 时进入冷却，并提示额度已用完", async () => {
    process.env.BOCHA_API_KEY = "test-key";
    process.env.WEB_SEARCH_PROVIDER = "bocha";
    vi.stubGlobal("fetch", vi.fn(async () => new Response(
      JSON.stringify({ message: "You do not have enough money or package quota", code: "403" }),
      { status: 403, headers: { "content-type": "application/json" } },
    )));

    const outcome = await searchWeb("某省 居民医保 缴费标准", { taskId: "task-f" });

    expect(outcome.limited).toBe("cooldown");
    expect(outcome.note).toContain("额度已用完");
    expect(checkSearchQuota("task-f").reason).toBe("cooldown");
  });
});

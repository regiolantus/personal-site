// a stand-in for the workers ai binding, answering as llama guard would.
// give it to freshEnv as AI; each test can change what it answers.

export interface AiCall {
  model: string;
  input: { messages: { role: string; content: string }[] } & Record<string, unknown>;
}

type Answer = unknown | ((call: AiCall) => unknown);

export interface FakeAi {
  run(model: string, input: unknown): Promise<unknown>;
  calls: AiCall[];
  /** what every later call answers; a function is called with the call, and may throw. */
  answer(next: Answer): void;
}

export const SAFE = { response: { safe: true, categories: [] } };

/** llama guard's object answer for the given hazard categories. */
export function unsafe(...categories: string[]) {
  return { response: { safe: false, categories } };
}

export function fakeAi(initial: Answer = SAFE): FakeAi {
  let current = initial;
  const calls: AiCall[] = [];
  return {
    calls,
    answer(next) {
      current = next;
    },
    async run(model, input) {
      const call = { model, input: input as AiCall["input"] };
      calls.push(call);
      return typeof current === "function" ? (current as (c: AiCall) => unknown)(call) : current;
    },
  };
}

// A scripted stand-in for client.beta.messages: each call returns the next scripted assistant message.
// It emits the stream events the SDK does (message_start with the input usage, content deltas,
// message_delta with the output usage), so partial usage can be measured like with the real stream.
export type ScriptedTurn = {
  text?: string;
  tools?: { name: string; input: object }[];
  /** defaults: 'tool_use' with tools, else 'end_turn' */
  stop_reason?: string;
  stop_details?: object;
  model?: string;
  usage?: object;
  /**
   * The stream breaks after message_start and the text: `error` rejects with `error` (default
   * "Connection error."); `hang` waits until the request is aborted.
   */
  fail?: 'error' | 'hang';
  error?: string;
  /** Waits this long before the round's message arrives (e2e: a reply that takes a while). */
  delayMs?: number;
  /** The request is refused before the reply starts (no message_start): finalMessage rejects with this (an API error). */
  reject?: unknown;
  /** The response id (default msg_<n>, n counting the calls from 1). */
  id?: string;
  /** Waits this long after each tool block is written (e2e: a reply whose edits arrive one by one). */
  blockGapMs?: number;
  /** The stream breaks after this many tool blocks were written (the round is lost: its edits are never applied). */
  breakAfterBlocks?: number;
  /**
   * Waits for this after each tool block is written (it gets how many were written so far), like a model that is still
   * writing its next edit. Tests wait here on what they assert (a step that was sent), never on a fixed time: the
   * check behind a step takes as long as the machine needs.
   */
  afterBlock?: (written: number) => unknown;
  /** Waits for this before the round's message arrives (with delayMs), e.g. until a step was sent. */
  before?: () => unknown;
};

/**
 * Resolves once `cond()` holds, or after `timeoutMs` (then the test's own assertion says what is missing). For a
 * scripted round that must wait on something the turn does in the background, such as a step's check.
 */
export async function until(cond: () => boolean, timeoutMs = 15_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!cond() && Date.now() < end) await new Promise((r) => setTimeout(r, 5));
}

/**
 * A gate a scripted round waits behind until the test opens it (`before: g.wait`): for "the model is still at work
 * while the person does X", the test does X and then opens the gate, whatever X takes on the machine.
 */
export function gate() {
  let open!: () => void;
  const opened = new Promise<void>((r) => { open = r; });
  return { open: () => open(), wait: () => opened };
}

export function fakeClient(script: ScriptedTurn[]) {
  let i = 0;
  const calls: any[] = [];
  return {
    calls,
    stream(params: any, opts?: { signal?: AbortSignal }) {
      if (opts?.signal?.aborted) throw new Error('aborted');
      calls.push(JSON.parse(JSON.stringify(params)));   // snapshot: the messages array keeps growing
      const turn = script[Math.min(i++, script.length - 1)];
      const content = [
        ...(turn.text ? [{ type: 'text', text: turn.text }] : []),
        ...(turn.tools ?? []).map((t, k) => ({ type: 'tool_use', id: `tu_${i}_${k}`, name: t.name, input: t.input })),
      ];
      const usage: any = turn.usage ?? { input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
      const message = {
        id: turn.id ?? `msg_${i}`,
        model: turn.model ?? params.model,
        content,
        stop_reason: turn.stop_reason ?? (turn.tools?.length ? 'tool_use' : 'end_turn'),
        stop_details: turn.stop_details ?? null,
        usage,
      };
      const handlers: Record<string, ((...a: any[]) => void)[]> = {};
      const fire = (ev: string, ...a: any[]) => { for (const h of handlers[ev] ?? []) h(...a); };
      return {
        on(ev: string, cb: (...a: any[]) => void) { (handlers[ev] ??= []).push(cb); return this; },
        finalMessage: async () => {
          if (turn.reject !== undefined) throw turn.reject;
          const snapshot: any = { id: message.id, model: message.model, content: [], usage: { ...usage, output_tokens: 1 } };
          const event = (e: any) => fire('streamEvent', e, snapshot);
          event({ type: 'message_start', message: snapshot });
          if (turn.text) {
            event({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: turn.text } });
            fire('text', turn.text);
          }
          if (turn.before) await turn.before();
          if (turn.delayMs) await new Promise((r) => setTimeout(r, turn.delayMs));
          if (turn.fail === 'error') throw new Error(turn.error ?? 'Connection error.');
          if (turn.fail === 'hang') {
            await new Promise((_, reject) => {
              const stop = () => reject(new Error('Request was aborted.'));
              if (opts?.signal?.aborted) stop();
              opts?.signal?.addEventListener('abort', stop, { once: true });
            });
          }
          let written = 0;
          for (const [k, b] of message.content.entries()) {
            if (b.type !== 'tool_use') continue;
            if (turn.breakAfterBlocks !== undefined && written >= turn.breakAfterBlocks) throw new Error(turn.error ?? 'Connection error.');
            // a tool block as the API streams it: its start (the tool's name), its input as JSON, its end
            event({ type: 'content_block_start', index: k, content_block: { type: 'tool_use', id: (b as any).id, name: (b as any).name, input: {} } });
            event({ type: 'content_block_delta', index: k, delta: { type: 'input_json_delta', partial_json: JSON.stringify((b as any).input) } });
            event({ type: 'content_block_stop', index: k });
            written++;
            if (turn.afterBlock) {
              await turn.afterBlock(written);
              if (opts?.signal?.aborted) throw new Error('Request was aborted.');
            }
            if (turn.blockGapMs) {
              await new Promise((r) => setTimeout(r, turn.blockGapMs));
              if (opts?.signal?.aborted) throw new Error('Request was aborted.');
            }
          }
          if (turn.breakAfterBlocks !== undefined && written >= turn.breakAfterBlocks) throw new Error(turn.error ?? 'Connection error.');
          snapshot.usage.output_tokens = usage.output_tokens;
          event({ type: 'message_delta', delta: { stop_reason: message.stop_reason }, usage: { output_tokens: usage.output_tokens } });
          event({ type: 'message_stop' });
          return message;
        },
      };
    },
  };
}

/**
 * Reads a chat's event stream as it arrives and counts the steps in it, so a scripted round can wait until the page
 * has got one (`stepsSent(n)`, for `before` and `afterBlock`). `read` returns the whole stream's text when it ends.
 */
export function watchSteps() {
  const w = {
    steps: 0,
    stepsSent: (n: number) => () => until(() => w.steps >= n),
    async read(res: Response | Promise<Response>): Promise<string> {
      const body = (await res).body;
      if (!body) return '';
      const reader = body.getReader();
      const decoder = new TextDecoder();
      let text = '';
      let line = '';
      for (;;) {
        const { value, done } = await reader.read();
        const chunk = done ? decoder.decode() : decoder.decode(value, { stream: true });
        text += chunk;
        const lines = (line + chunk).split('\n');
        line = lines.pop() ?? '';
        for (const l of lines) if (l.startsWith('data: ') && JSON.parse(l.slice(6))?.type === 'step') w.steps++;
        if (done) return text;
      }
    },
  };
  return w;
}

import {
  AGENT_SOURCE,
  PANEL_SOURCE,
  PROTOCOL_VERSION,
  isMessage,
  type CommandName,
  type Commands,
  type Message,
  type PushMessage,
  type RequestMessage,
  type ResponseMessage,
  type Topic,
} from './protocol';

/**
 * A bidirectional message pipe. The agent and the panel only ever see this,
 * so the same panel runs inside the Chrome extension (runtime ports), as an
 * in-page inspector (in-memory channel), or against a page over postMessage.
 */
export interface Transport {
  send(message: Message): void;
  onMessage(listener: (message: Message) => void): () => void;
  close?(): void;
}

/** Two connected in-memory transports; messages are delivered asynchronously like real ports. */
export function createChannel(): [Transport, Transport] {
  const make = (): Transport & {
    peer?: Set<(m: Message) => void>;
    own: Set<(m: Message) => void>;
  } => {
    const own = new Set<(m: Message) => void>();
    return {
      own,
      send(message) {
        // structuredClone: catches anything that would fail over a real port.
        const copy = structuredClone(message);
        queueMicrotask(() => {
          for (const l of this.peer ?? []) l(copy);
        });
      },
      onMessage(listener) {
        own.add(listener);
        return () => own.delete(listener);
      },
    };
  };
  const a = make();
  const b = make();
  a.peer = b.own;
  b.peer = a.own;
  return [a, b];
}

/**
 * Same-window postMessage transport. `self` is the side this end speaks for;
 * only messages from the other side, from this very window, are accepted.
 */
export function windowTransport(win: Window, self: 'agent' | 'panel'): Transport {
  const peerSource = self === 'agent' ? PANEL_SOURCE : AGENT_SOURCE;
  const listeners = new Set<(m: Message) => void>();
  const onMessage = (event: MessageEvent) => {
    if (event.source !== win || !isMessage(event.data, peerSource)) return;
    for (const l of listeners) l(event.data);
  };
  win.addEventListener('message', onMessage);
  return {
    send: (message) =>
      win.postMessage(message, win.location.origin === 'null' ? '*' : win.location.origin),
    onMessage(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    close: () => win.removeEventListener('message', onMessage),
  };
}

/** Typed request/response client for the panel side. */
export class DevToolsClient {
  private nextId = 1;
  private pending = new Map<
    number,
    { resolve(v: unknown): void; reject(e: Error): void; timer: ReturnType<typeof setTimeout> }
  >();
  private topics = new Map<Topic, Set<(data: unknown) => void>>();
  private readonly off: () => void;

  constructor(
    private readonly transport: Transport,
    private readonly timeout = 5000,
  ) {
    this.off = transport.onMessage((m) => this.receive(m));
  }

  call<K extends CommandName>(cmd: K, args: Commands[K]['args']): Promise<Commands[K]['result']> {
    const id = this.nextId++;
    const message: RequestMessage = {
      source: PANEL_SOURCE,
      v: PROTOCOL_VERSION,
      kind: 'request',
      id,
      cmd,
      args,
    };
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`DevTools agent did not answer "${cmd}" (is WalkLoom on this page?)`));
      }, this.timeout);
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
      this.transport.send(message);
    });
  }

  on(topic: Topic, listener: (data: unknown) => void): () => void {
    let set = this.topics.get(topic);
    if (!set) this.topics.set(topic, (set = new Set()));
    set.add(listener);
    return () => set.delete(listener);
  }

  private receive(message: Message): void {
    if (message.v !== PROTOCOL_VERSION) return;
    if (message.kind === 'response') {
      const p = this.pending.get(message.id);
      if (!p) return;
      this.pending.delete(message.id);
      clearTimeout(p.timer);
      if (message.ok) p.resolve(message.result);
      else p.reject(new Error(message.error ?? 'DevTools command failed'));
    } else if (message.kind === 'push') {
      for (const l of this.topics.get(message.topic) ?? []) l(message.data);
    }
  }

  dispose(): void {
    this.off();
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(new Error('DevTools client closed'));
    }
    this.pending.clear();
  }
}

export function response(id: number, ok: boolean, payload: unknown): ResponseMessage {
  return ok
    ? { source: AGENT_SOURCE, v: PROTOCOL_VERSION, kind: 'response', id, ok, result: payload }
    : {
        source: AGENT_SOURCE,
        v: PROTOCOL_VERSION,
        kind: 'response',
        id,
        ok,
        error: String(payload),
      };
}

export function push(topic: Topic, data: unknown): PushMessage {
  return { source: AGENT_SOURCE, v: PROTOCOL_VERSION, kind: 'push', topic, data };
}

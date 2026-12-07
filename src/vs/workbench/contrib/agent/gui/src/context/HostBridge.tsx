import { ChatMessage, IDE, PromptLog } from "core";
import type {
  FromWebviewProtocol,
  ToCoreProtocol,
  ToWebviewProtocol,
} from "core/protocol";
import { Message } from "core/protocol/messenger";
import { MessageIde } from "core/protocol/messenger/messageIde";
import {
  GeneratorReturnType,
  GeneratorYieldType,
  WebviewProtocolGeneratorMessage,
  WebviewSingleMessage,
  WebviewSingleProtocolMessage,
} from "core/protocol/util";
import { createContext } from "react";
import { v4 as uuidv4 } from "uuid";

interface vscode {
  postMessage(message: any): vscode;
}

declare const vscode: any;

// Generic streams: fail fast if the host stops responding.
const STREAM_IDLE_TIMEOUT_MS = 90_000;
// Chat/reasoning can go minutes between tokens; do not kill long-horizon agent work.
const LLM_STREAM_IDLE_TIMEOUT_MS = 600_000;
const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;
/** Builds, test runs, and large repo reads can exceed 30s. */
const AGENT_TOOL_REQUEST_TIMEOUT_MS = 600_000;
const ASSEMBLE_CHAT_REQUEST_TIMEOUT_MS = 120_000;

const REQUEST_TIMEOUT_MS_BY_TYPE: Partial<
  Record<keyof FromWebviewProtocol, number>
> = {
  "tools/call": AGENT_TOOL_REQUEST_TIMEOUT_MS,
  "llm/assembleChat": ASSEMBLE_CHAT_REQUEST_TIMEOUT_MS,
};

function resolveRequestTimeoutMs<T extends keyof FromWebviewProtocol>(
  messageType: T,
  overrideMs?: number,
): number {
  if (overrideMs !== undefined) {
    return overrideMs;
  }
  return REQUEST_TIMEOUT_MS_BY_TYPE[messageType] ?? DEFAULT_REQUEST_TIMEOUT_MS;
}

export interface IHostBridge {
  post<T extends keyof FromWebviewProtocol>(
    messageType: T,
    data: FromWebviewProtocol[T][0],
    messageId?: string,
    attempt?: number,
  ): void;

  respond<T extends keyof ToWebviewProtocol>(
    messageType: T,
    data: ToWebviewProtocol[T][1],
    messageId: string,
  ): void;

  request<T extends keyof FromWebviewProtocol>(
    messageType: T,
    data: FromWebviewProtocol[T][0],
    options?: { timeoutMs?: number; signal?: AbortSignal },
  ): Promise<WebviewSingleProtocolMessage<T>>;

  streamRequest<T extends keyof FromWebviewProtocol>(
    messageType: T,
    data: FromWebviewProtocol[T][0],
    cancelToken?: AbortSignal,
    options?: { idleTimeoutMs?: number },
  ): AsyncGenerator<
    GeneratorYieldType<FromWebviewProtocol[T][1]>[],
    GeneratorReturnType<FromWebviewProtocol[T][1]> | undefined
  >;

  llmStreamChat(
    msg: ToCoreProtocol["llm/streamChat"][0],
    cancelToken: AbortSignal,
  ): AsyncGenerator<ChatMessage[], PromptLog | undefined>;

  ide: IDE;
}

export class HostBridge implements IHostBridge {
  ide: IDE;

  constructor() {
    this.ide = new MessageIde(
      async (messageType, data) => {
        const result = await this.request(messageType, data);
        if (result.status === "error") {
          throw new Error(result.error);
        }
        return result.content;
      },
      () => {},
    );
  }

  private _postToIde(
    messageType: string,
    data: any,
    messageId: string = uuidv4(),
  ) {
    if (typeof vscode === "undefined") {
      console.log(
        "Unable to send message: vscode is undefined",
        messageType,
        data,
      );
      return;
    }

    const msg: Message = {
      messageId,
      messageType,
      data,
    };

    vscode.postMessage(msg);
  }

  post<T extends keyof FromWebviewProtocol>(
    messageType: T,
    data: FromWebviewProtocol[T][0],
    messageId?: string,
    attempt: number = 0,
  ) {
    try {
      this._postToIde(messageType, data, messageId);
    } catch (error) {
      if (attempt < 5) {
        console.log(`Attempt ${attempt} failed. Retrying...`);
        setTimeout(
          () => this.post(messageType, data, messageId, attempt + 1),
          Math.pow(2, attempt) * 1000,
        );
      } else {
        console.error(
          "Max attempts reached. Message could not be sent.",
          error,
        );
      }
    }
  }

  respond<T extends keyof ToWebviewProtocol>(
    messageType: T,
    data: ToWebviewProtocol[T][1],
    messageId: string,
  ) {
    this._postToIde(messageType, data, messageId);
  }

  request<T extends keyof FromWebviewProtocol>(
    messageType: T,
    data: FromWebviewProtocol[T][0],
    options?: { timeoutMs?: number; signal?: AbortSignal },
  ): Promise<WebviewSingleMessage<T>> {
    const messageId = uuidv4();
    const timeoutMs = resolveRequestTimeoutMs(messageType, options?.timeoutMs);

    return new Promise((resolve, reject) => {
      const signal = options?.signal;
      const cleanup = () => {
        clearTimeout(timeout);
        window.removeEventListener("message", handler);
        signal?.removeEventListener("abort", abort);
      };
      const abort = () => {
        cleanup();
        reject(signal?.reason ?? new DOMException("Request cancelled", "AbortError"));
      };
      const handler = (event: MessageEvent) => {
        if (event.data.messageId === messageId) {
          cleanup();
          resolve(event.data.data as WebviewSingleMessage<T>);
        }
      };
      const timeout = setTimeout(() => {
        cleanup();
        reject(
          new Error(
            `The agent request timed out while waiting for ${String(messageType)}.`,
          ),
        );
      }, timeoutMs);
      if (signal?.aborted) {
        abort();
        return;
      }
      signal?.addEventListener("abort", abort, { once: true });
      window.addEventListener("message", handler);

      this.post(messageType, data, messageId);
    });
  }

  /**
   * Because of weird type stuff, we're actually yielding an array of the things
   * that are streamed. For example, if the return type here says
   * AsyncGenerator<ChatMessage>, then it's actually AsyncGenerator<ChatMessage[]>.
   * This needs to be handled by the caller.
   *
   * Using unknown for now to make this more explicit
   */
  async *streamRequest<T extends keyof FromWebviewProtocol>(
    messageType: T,
    data: FromWebviewProtocol[T][0],
    cancelToken?: AbortSignal,
    options?: { idleTimeoutMs?: number },
  ): AsyncGenerator<
    GeneratorYieldType<FromWebviewProtocol[T][1]>[],
    GeneratorReturnType<FromWebviewProtocol[T][1]> | undefined
  > {
    const messageId = uuidv4();

    this.post(messageType, data, messageId);

    const buffer: GeneratorYieldType<FromWebviewProtocol[T][1]>[] = [];
    let index = 0;
    let done = false;
    let returnVal: GeneratorReturnType<FromWebviewProtocol[T][1]> | undefined =
      undefined;
    let error: string | null = null;
    let idleTimeout: ReturnType<typeof setTimeout> | undefined;
    const idleTimeoutMs =
      options?.idleTimeoutMs ?? STREAM_IDLE_TIMEOUT_MS;

    const armIdleTimeout = () => {
      if (idleTimeout) {
        clearTimeout(idleTimeout);
      }
      idleTimeout = setTimeout(() => {
        if (done || error) {
          return;
        }
        error =
          "The agent stream stopped receiving data. The model connection may have been interrupted.";
        this.post("abort", messageId);
        notifyStreamWaiter();
      }, idleTimeoutMs);
    };

    let resolveWake: (() => void) | null = null;
    const notifyStreamWaiter = () => {
      resolveWake?.();
      resolveWake = null;
    };

    // This handler receieves individual WebviewMessengerResults
    // And pushes them to buffer
    const handler = (event: {
      data: Message<WebviewProtocolGeneratorMessage<T>>;
    }) => {
      if (event.data.messageId === messageId) {
        armIdleTimeout();
        const responseData = event.data.data;
        if ("error" in responseData) {
          error = responseData.error || "The agent stream failed.";
          notifyStreamWaiter();
          return;
        }
        if (responseData.done) {
          window.removeEventListener("message", handler);
          done = true;
          returnVal = responseData.content;
          notifyStreamWaiter();
        } else {
          // Hosts may coalesce worker chunks into one batched message
          // (`contents`); buffer each logical chunk in arrival order.
          const batched = (responseData as { contents?: unknown[] }).contents;
          if (Array.isArray(batched)) {
            buffer.push(
              ...(batched as GeneratorYieldType<FromWebviewProtocol[T][1]>[]),
            );
          } else {
            buffer.push(responseData.content);
          }
          notifyStreamWaiter();
        }
      }
    };
    window.addEventListener("message", handler);
    armIdleTimeout();

    const handleAbort = () => {
      if (done) {
        return;
      }
      // Do not wait for the extension host to acknowledge a user cancellation.
      // The host may be unavailable or may already have torn down the stream.
      // Marking the generator complete lets the UI settle immediately while
      // the best-effort abort message is sent in the background.
      done = true;
      this.post("abort", messageId);
      notifyStreamWaiter();
    };
    if (cancelToken?.aborted) {
      handleAbort();
    } else {
      cancelToken?.addEventListener("abort", handleAbort);
    }

    try {
      while (!done) {
        if (error) {
          throw new Error(error);
        }
        if (buffer.length > index) {
          const chunks = buffer.slice(index);
          index = buffer.length;
          yield chunks;
          continue;
        }
        if (done) {
          break;
        }
        await new Promise<void>((resolve) => {
          resolveWake = resolve;
        });
      }

      if (buffer.length > index) {
        const chunks = buffer.slice(index);
        yield chunks;
      }

      if (!returnVal) {
        return undefined;
      }
      return returnVal;
    } catch (e) {
      throw e;
    } finally {
      window.removeEventListener("message", handler);
      if (idleTimeout) {
        clearTimeout(idleTimeout);
      }
      cancelToken?.removeEventListener("abort", handleAbort);
    }
  }

  async *llmStreamChat(
    msg: ToCoreProtocol["llm/streamChat"][0],
    cancelToken: AbortSignal,
  ): AsyncGenerator<ChatMessage[], PromptLog | undefined> {
    const gen = this.streamRequest("llm/streamChat", msg, cancelToken, {
      idleTimeoutMs: LLM_STREAM_IDLE_TIMEOUT_MS,
    });

    let next = await gen.next();
    while (!next.done) {
      yield next.value;
      next = await gen.next();
    }
    return next.value;
  }
}

export const HostBridgeContext = createContext<IHostBridge>(
  new HostBridge(),
);

export const HostBridgeProvider: React.FC<{
  children: React.ReactNode;
  messenger?: IHostBridge;
}> = ({ children, messenger = new HostBridge() }) => {
  return (
    <HostBridgeContext.Provider value={messenger}>
      {children}
    </HostBridgeContext.Provider>
  );
};

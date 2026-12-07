import type {
  ChatMessage,
  ContextItem,
  MessageContent,
  MessagePart,
  TextMessagePart,
} from "../index.js";

export function stripImages(messageContent: MessageContent): string {
  if (typeof messageContent === "string") {
    return messageContent;
  }

  return messageContent
    .filter((part) => part.type === "text")
    .map((part) => (part as TextMessagePart).text)
    .join("\n");
}

export function renderChatMessage(message: ChatMessage): string {
  switch (message?.role) {
    case "user":
    case "assistant":
    case "thinking":
    case "system":
      return stripImages(message.content);
    case "tool":
      return message.content;
    default:
      return "";
  }
}

const NON_WHITESPACE = /\S/;

/**
 * Whether `renderChatMessage(message).trim()` would be non-empty, without
 * building the joined string or allocating a trimmed copy. Render loops call
 * this per history row per streamed chunk; the rendered-text check is only
 * ever used for its emptiness.
 */
export function chatMessageHasText(message: ChatMessage): boolean {
  switch (message?.role) {
    case "user":
    case "assistant":
    case "thinking":
    case "system": {
      const content = message.content;
      if (typeof content === "string") {
        return NON_WHITESPACE.test(content);
      }
      return content.some(
        (part) =>
          part.type === "text" &&
          NON_WHITESPACE.test((part as TextMessagePart).text ?? ""),
      );
    }
    case "tool":
      return NON_WHITESPACE.test(message.content ?? "");
    default:
      return false;
  }
}

export function renderContextItems(contextItems: ContextItem[]): string {
  return contextItems.map((item) => item.content).join("\n\n");
}

export function renderContextItemsWithStatus(contextItems: any[]): string {
  return contextItems
    .map((item) => {
      let result = item.content;

      // If this item has a status, append it directly after the content
      if (item.status) {
        result += `\n[Status: ${item.status}]`;
      }

      return result;
    })
    .join("\n\n");
}

export function normalizeToMessageParts(message: ChatMessage): MessagePart[] {
  switch (message.role) {
    case "user":
    case "assistant":
    case "thinking":
    case "system":
      return Array.isArray(message.content)
        ? message.content
        : [{ type: "text", text: message.content }];
    case "tool":
      return [{ type: "text", text: message.content }];
    default: {
      const exhaustiveCheck: never = message;
      return exhaustiveCheck;
    }
  }
}

import { ContextProviderDescription, SlashCommandSource } from "workbench/runtime/core/index.js";

export type ComboBoxItemType =
  | "contextProvider"
  | "slashCommand"
  | "file"
  | "code"
  | "query"
  | "folder"
  | "action";

export interface ComboBoxSubAction {
  label: string;
  icon: string;
  action: (item: ComboBoxItem) => void;
}

export interface ComboBoxItem {
  title: string;
  description: string;
  id?: string;
  content?: string;
  type: ComboBoxItemType;
  contextProvider?: ContextProviderDescription;
  query?: string;
  label?: string;
  icon?: string;
  action?: () => void;
  subActions?: ComboBoxSubAction[];
  /** Slash command origin — preferred over legacy `source`. */
  slashCommandSource?: SlashCommandSource;
  /** @deprecated Prefer slashCommandSource */
  source?: SlashCommandSource;
}

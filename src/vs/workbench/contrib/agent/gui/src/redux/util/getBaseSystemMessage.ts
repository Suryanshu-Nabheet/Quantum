import { ModelDescription, Tool } from "workbench/runtime/core/index.js";
import {
	getBaseSystemMessage as getBaseSystemMessageShared,
	type ProviderPresentationEntry,
} from "workbench/runtime/core/llm/prompting";
import { PROVIDER_PRESENTATION_ENTRIES } from "../../util/providerPresentation";

export const NO_TOOL_WARNING =
	"\n\nTHE USER HAS NOT PROVIDED ANY TOOLS, DO NOT ATTEMPT TO USE ANY TOOLS. STOP AND LET THE USER KNOW THAT THERE ARE NO TOOLS AVAILABLE. The user can enable tools under Settings → Agent and Settings → MCP.";

export function getBaseSystemMessage(
	messageMode: string,
	model: ModelDescription,
	activeTools?: Tool[],
	currentUserPrompt = "",
): string {
	return getBaseSystemMessageShared(
		messageMode,
		model,
		activeTools,
		currentUserPrompt,
		PROVIDER_PRESENTATION_ENTRIES,
	);
}

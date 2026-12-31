import { getMarkdownLanguageTagForFile } from "agent/runtime/core/util";
import StyledMarkdownPreview from "../../../components/StyledMarkdownPreview";

interface CreateFileToolCallProps {
  relativeFilepath: string;
  fileContents: string;
  historyIndex: number;
}

export function CreateFile(props: CreateFileToolCallProps) {
  if (!props.relativeFilepath) {
    return null;
  }

  const lang = getMarkdownLanguageTagForFile(props.relativeFilepath);
  const src = `\`\`\`${lang} ${props.relativeFilepath}\n${props.fileContents ?? ""}\n\`\`\``;

  return (
    <StyledMarkdownPreview
      isRenderingInStepContainer
      disableManualApply
      source={src}
      itemIndex={props.historyIndex}
    />
  );
}

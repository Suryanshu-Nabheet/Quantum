import { ToolImpl } from ".";
import { throwIfFileIsSecurityConcern } from "../../indexing/ignore";
import { resolveOutputPath } from "../../util/pathResolver";
import { getCleanUriPath, getUriPathBasename } from "../../util/uri";
import { getStringArg } from "../parseArgs";
import { AgentError, AgentErrorReason } from "../../util/errors";

export const createNewFileImpl: ToolImpl = async (args, extras) => {
  const filepath = getStringArg(args, "filepath");
  const contents = getStringArg(args, "contents", true);

  const resolvedPath = await resolveOutputPath(extras.ide, filepath);
  const resolvedFileUri = resolvedPath.uri;
  throwIfFileIsSecurityConcern(getCleanUriPath(resolvedFileUri));
  const exists = await extras.ide.fileExists(resolvedFileUri);
  if (exists) {
    throw new AgentError(
      AgentErrorReason.FileAlreadyExists,
      `File ${filepath} already exists. Use the edit tool to edit this file`,
    );
  }
  await extras.ide.writeFile(resolvedFileUri, contents);
  await extras.ide.openFile(resolvedFileUri);
  await extras.ide.saveFile(resolvedFileUri);
  return [
    {
      name: getUriPathBasename(resolvedFileUri),
      description: getCleanUriPath(resolvedFileUri),
      content: "File created successfuly",
      uri: {
        type: "file",
        value: resolvedFileUri,
      },
    },
  ];
};

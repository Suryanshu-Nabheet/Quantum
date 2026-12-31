import { createContext, useState } from "react";
import { useWebviewListener } from "../hooks/useWebviewListener";
import { parseHexColor } from "../styles/utils";

const hljsToTextMate: Record<string, string[]> = {
  ".hljs-comment": ["comment", "comment.line", "comment.block"],
  ".hljs-quote": ["comment"],
  ".hljs-tag": ["punctuation.definition.tag", "entity.name.tag", "tag"],
  ".hljs-name": ["entity.name.tag", "tag", "constant"],

  ".hljs-doctag": ["keyword", "keyword.control", "storage.type"],
  ".hljs-keyword": ["keyword", "keyword.control", "storage.type", "storage"],
  ".hljs-meta .hljs-keyword": ["keyword", "storage.type", "meta.tag"],
  ".hljs-template-tag": ["keyword", "storage.type"],
  ".hljs-template-variable": ["variable", "keyword"],
  ".hljs-type": ["entity.name.type", "support.type", "storage.type", "keyword"],
  ".hljs-variable.language_": ["variable.language", "keyword"],

  ".hljs-title": ["entity.name.function", "entity.name.class", "title", "function", "class"],
  ".hljs-title.class_": ["entity.name.type", "entity.name.class", "support.class", "class"],
  ".hljs-title.class_.inherited__": ["entity.name.type", "entity.name.class", "support.class"],
  ".hljs-title.function_": ["entity.name.function", "support.function", "function"],
  ".hljs-section": ["entity.name.tag", "entity.name.function", "keyword"],

  ".hljs-built_in": ["support.function", "entity.name.function", "support.type"],

  ".hljs-attr": ["entity.other.attribute-name", "attribute", "support.type.property-name", "variable.other.property"],
  ".hljs-attribute": ["support.type.property-name", "variable.other.property", "entity.other.attribute-name", "attribute"],
  ".hljs-property": ["variable.other.property", "support.type.property-name", "meta.object-literal.key"],
  ".hljs-literal": ["constant.language.boolean", "constant.language", "constant"],
  ".hljs-meta": ["meta.tag", "entity.name.tag", "variable", "operator"],
  ".hljs-number": ["constant.numeric", "number", "constant"],
  ".hljs-operator": ["keyword.operator", "operator", "punctuation"],
  ".hljs-variable": ["variable.other", "variable", "support.variable"],
  ".hljs-selector-tag": ["entity.name.tag", "entity.name.tag.css", "keyword"],
  ".hljs-selector-attr": ["entity.other.attribute-name", "attribute"],
  ".hljs-selector-class": ["entity.other.attribute-name.class", "entity.other.attribute-name", "entity.name.type"],
  ".hljs-selector-id": ["entity.other.attribute-name.id", "entity.other.attribute-name", "entity.name.function"],
  ".hljs-selector-pseudo": ["entity.other.attribute-name.pseudo-class", "entity.other.attribute-name"],

  ".hljs-regexp": ["string.regexp", "string.regex", "string"],
  ".hljs-string": ["string", "string.quoted", "string.quoted.double", "string.quoted.single"],
  ".hljs-meta .hljs-string": ["string", "string.quoted", "string.quoted.double"],
  ".hljs-symbol": ["constant.other", "constant"],

  ".hljs-params": ["variable.parameter", "variable", "support.variable"],
};

function resolveScopeColor(
  scope: string,
  tokenToForeground: Record<string, string>,
  entries: [string, string][],
): string | undefined {
  if (tokenToForeground[scope]) {
    return tokenToForeground[scope];
  }
  const prefix = `${scope}.`;
  for (const [token, fg] of entries) {
    if (token.startsWith(prefix)) {
      return fg;
    }
  }
  return undefined;
}

function constructTheme(
  tmTheme: typeof window.fullColorTheme,
): Record<string, string> {
  const rules = tmTheme?.["rules"] || [];

  const tokenToForeground: Record<string, string> = {};
  rules.forEach(({ token, foreground }) => {
    if (!foreground || !token) {
      return;
    }
    tokenToForeground[token] = foreground.startsWith("#") ? foreground : `#${foreground}`;
  });

  const entries = Object.entries(tokenToForeground);
  const theme: Record<string, string> = {};
  Object.keys(hljsToTextMate).forEach((className) => {
    const tokens = hljsToTextMate[className];
    for (const scope of tokens) {
      const color = resolveScopeColor(scope, tokenToForeground, entries);
      if (color) {
        theme[className] = color;
        break;
      }
    }
  });

  if (Object.keys(theme).length === 0) {
    return fallbackTheme();
  }

  return theme;
}

function fallbackTheme() {
  const styles = getComputedStyle(document.body);
  const backgroundColor = styles.getPropertyValue("--vscode-editor-background");
  const { r, g, b } = parseHexColor(backgroundColor);
  const avg = (r + g + b) / 3;

  return avg >= 128
    ? {
        ".hljs-comment": "#008000",
        ".hljs-doctag": "#0000ff",
        ".hljs-keyword": "#0000ff",
        ".hljs-meta .hljs-keyword": "#0000ff",
        ".hljs-template-tag": "#0000ff",
        ".hljs-template-variable": "#0000ff",
        ".hljs-type": "#0000ff",
        ".hljs-variable.language_": "#0000ff",
        ".hljs-title.class_": "#001080",
        ".hljs-title.class_.inherited__": "#001080",
        ".hljs-title.function_": "#795E26",
        ".hljs-built_in": "#795E26",
        ".hljs-attr": "#001080",
        ".hljs-attribute": "#001080",
        ".hljs-literal": "#001080",
        ".hljs-meta": "#001080",
        ".hljs-number": "#098658",
        ".hljs-operator": "#001080",
        ".hljs-variable": "#001080",
        ".hljs-selector-attr": "#001080",
        ".hljs-selector-class": "#001080",
        ".hljs-selector-id": "#001080",
        ".hljs-regexp": "#a31515",
        ".hljs-string": "#a31515",
        ".hljs-meta .hljs-string": "#a31515",
        ".hljs-params": "#001080",
      }
    : {
        ".hljs-comment": "#6A9955",
        ".hljs-doctag": "#569cd6",
        ".hljs-keyword": "#569cd6",
        ".hljs-meta .hljs-keyword": "#569cd6",
        ".hljs-template-tag": "#569cd6",
        ".hljs-template-variable": "#569cd6",
        ".hljs-type": "#569cd6",
        ".hljs-variable.language_": "#569cd6",
        ".hljs-title.class_": "#9CDCFE",
        ".hljs-title.class_.inherited__": "#9CDCFE",
        ".hljs-title.function_": "#DCDCAA",
        ".hljs-built_in": "#DCDCAA",
        ".hljs-attr": "#9CDCFE",
        ".hljs-attribute": "#9CDCFE",
        ".hljs-literal": "#9CDCFE",
        ".hljs-meta": "#9CDCFE",
        ".hljs-number": "#b5cea8",
        ".hljs-operator": "#9CDCFE",
        ".hljs-variable": "#9CDCFE",
        ".hljs-selector-attr": "#9CDCFE",
        ".hljs-selector-class": "#9CDCFE",
        ".hljs-selector-id": "#9CDCFE",
        ".hljs-regexp": "#ce9178",
        ".hljs-string": "#ce9178",
        ".hljs-meta .hljs-string": "#ce9178",
        ".hljs-params": "#9CDCFE",
      };
}

interface VscThemeContextType {
  theme: Record<string, string>;
}

const initialVscThemeContext: VscThemeContextType = {
  theme: constructTheme(window.fullColorTheme || {}),
};
export const VscThemeContext = createContext<VscThemeContextType>(
  initialVscThemeContext,
);

export const VscThemeProvider = ({
  children,
}: {
  children: React.ReactNode;
}) => {
  const [theme, setTheme] = useState<Record<string, string>>(
    initialVscThemeContext.theme,
  );

  useWebviewListener("setTheme", async (data) => {
    window.fullColorTheme = data.theme;
    setTheme(constructTheme(data.theme));
  });

  return (
    <VscThemeContext.Provider value={{ theme }}>
      {children}
    </VscThemeContext.Provider>
  );
};

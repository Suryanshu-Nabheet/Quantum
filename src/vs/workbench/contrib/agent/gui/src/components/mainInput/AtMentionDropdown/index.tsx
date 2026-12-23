import {
  ArrowRightIcon,
  AtSymbolIcon,
  ChatBubbleLeftIcon,
  PlusIcon,
} from "@heroicons/react/24/outline";
import type { Editor } from "@tiptap/react";
import type { RangeInFile } from "workbench/runtime/core/index.js";
import {
  forwardRef,
  useContext,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { useDispatch } from "react-redux";
import styled from "styled-components";
import {
  defaultBorderRadius,
  lightGray,
  vscForeground,
  vscListActiveBackground,
  vscListActiveForeground,
  vscQuickInputBackground,
} from "../..";
import { HostBridgeContext } from "../../../context/HostBridge";
import { useAppSelector } from "../../../redux/hooks";
import AddPromptDialog from "../../dialogs/AddPromptDialog";
import AddRuleDialog from "../../dialogs/AddRuleDialog";
import { setDialogMessage, setShowDialog } from "../../../redux/slices/uiSlice";
import { fontSize } from "../../../util";
import FileIcon from "../../FileIcon";
import SafeImg from "../../SafeImg";
import HeaderButtonWithToolTip from "../../gui/HeaderButtonWithToolTip";
import { Button } from "../../ui";
import { NAMED_ICONS } from "../icons";
import type { ComboBoxItem, ComboBoxItemType } from "../types";
import { TextShimmer } from "../../core/text-shimmer";

export function getIconFromDropdownItem(
  id: string | undefined,
  type: ComboBoxItemType,
) {
  const typeIcon =
    type === "contextProvider" ? AtSymbolIcon : ChatBubbleLeftIcon;
  return id ? (NAMED_ICONS[id] ?? typeIcon) : typeIcon;
}

function DropdownIcon(props: { className?: string; item?: ComboBoxItem }) {
  if (!props.item) return null;
  if (props.item.type === "action") {
    return <PlusIcon className={props.className + " h-3 w-3"} />;
  }

  const provider =
    props.item.type === "contextProvider" || props.item.type === "slashCommand"
      ? props.item.id
      : props.item.type;

  const IconComponent = getIconFromDropdownItem(provider, props.item.type);

  const fallbackIcon = (
    <IconComponent
      className={`${props.className} flex-shrink-0`}
      height="1.2em"
      width="1.2em"
    />
  );

  if (!props.item.icon) {
    return fallbackIcon;
  }

  return (
    <SafeImg
      className="flex-shrink-0 pr-2"
      src={props.item.icon}
      height="18em"
      width="18em"
      fallback={fallbackIcon}
    />
  );
}

const ItemsDiv = styled.div`
  border-radius: ${defaultBorderRadius};
  box-shadow:
    0 0 0 1px rgba(0, 0, 0, 0.05),
    0px 10px 20px rgba(0, 0, 0, 0.1);
  font-size: ${fontSize(-2)};
  overflow-x: hidden;
  overflow-y: auto;
  max-height: 330px;
  min-width: 240px;
  width: min(420px, calc(100vw - 24px));
  box-sizing: border-box;
  padding: 0.2rem;
  position: relative; // absolute to test tippy.js bug

  background-color: ${vscQuickInputBackground};
  /* backdrop-filter: blur(12px); */
`;

const ItemDiv = styled.div`
  background: transparent;
  border: 1px solid transparent;
  border-radius: 0.4rem;
  display: block;
  margin: 0;
  padding: 2px 4px;
  text-align: left;
  width: 100%;
  color: ${vscForeground};
  font-size: ${fontSize(-2)};

  &.is-selected {
    background-color: ${vscListActiveBackground};
    color: ${vscListActiveForeground};
  }
`;

const QueryInput = styled.textarea`
  background-color: #fff1;
  border: 1px solid ${lightGray};
  border-radius: ${defaultBorderRadius};
  overflow: hidden;

  padding: 0.2rem 0.4rem;
  width: 240px;

  color: ${vscForeground};

  &:focus {
    outline: none;
  }

  font-family: inherit;
  resize: none;
`;

interface AtMentionDropdownProps {
  items: ComboBoxItem[];
  command: (item: any) => void;

  editor: Editor;
  enterSubmenu?: (editor: Editor, providerId: string) => void | Promise<void>;
  onClose: () => void;
}

const formatFileSize = (fileSize: number) => {
  const KB = 1000;
  const MB = 1000_000;
  const GB = 1000_000_000;

  if (fileSize > GB) {
    return `${(fileSize / GB).toFixed(1)} GB`;
  } else if (fileSize > MB) {
    return `${(fileSize / MB).toFixed(1)} MB`;
  } else if (fileSize > KB) {
    return `${(fileSize / KB).toFixed(1)} KB`;
  }

  return `${fileSize} byte${fileSize > 1 ? "s" : ""}`;
};

const AtMentionDropdown = forwardRef((props: AtMentionDropdownProps, ref) => {
  const dispatch = useDispatch();

  const hostBridge = useContext(HostBridgeContext);
  const isInAgentMode = useAppSelector(
    (store) => store.session.mode === "agent",
  );

  const [selectedIndex, setSelectedIndex] = useState(0);

  const [subMenuTitle, setSubMenuTitle] = useState<string | undefined>(
    undefined,
  );
  const [querySubmenuItem, setQuerySubmenuItem] = useState<
    ComboBoxItem | undefined
  >(undefined);
  const [loadingSubmenuItem, setLoadingSubmenuItem] = useState<
    ComboBoxItem | undefined
  >(undefined);

  const [allItems, setAllItems] = useState<ComboBoxItem[]>([]);
  const [queryValue, setQueryValue] = useState("");

  async function isItemTooBig(
    name: string,
    query: string,
  ): Promise<[boolean, number]> {
    const selectedCode: RangeInFile[] = [];
    // Get context item from core
    const contextResult = await hostBridge.request(
      "context/getContextItems",
      {
        name,
        query,
        fullInput: "",
        selectedCode,
        isInAgentMode,
      },
    );

    if (contextResult.status === "error") {
      return [false, -1];
    }

    const item = contextResult.content[0];

    // Check if the context item exceeds the context length of the selected model
    const result = await hostBridge.request("isItemTooBig", {
      item,
    });

    if (result.status === "error") {
      return [false, -1];
    }

    const size = new Blob([item.content]).size;

    return [result.content, size];
  }

  function handleItemTooBig(
    fileExceeds: boolean,
    fileSize: number,
    item: ComboBoxItem,
  ) {
    if (fileExceeds) {
      // Trigger warning toast but don't delete text or block addition
      void hostBridge.ide.showToast(
        "warning",
        `'${item.title}' is very large (${formatFileSize(fileSize)}) and may be truncated.`,
      );
    }
    // Always allow the command to proceed
    props.command({ ...item, itemType: item.type });
  }

  useEffect(() => {
    const items = [...props.items];
    if (subMenuTitle === "Mention rules") {
      items.push(
        {
          title: "Add rule",
          type: "action",
          action: () => {
            dispatch(setShowDialog(true));
            dispatch(setDialogMessage(<AddRuleDialog />));
            const { tr } = props.editor.view.state;
            const text = tr.doc.textBetween(0, tr.selection.from);
            const start = text.lastIndexOf("@");
            if (start !== -1) {
              props.editor.view.dispatch(
                tr.delete(start, tr.selection.from).scrollIntoView(),
              );
            }
            props.onClose();
          },
          description: "Create a rule in Settings",
        },
        {
          title: "Add prompt",
          type: "action",
          action: () => {
            dispatch(setShowDialog(true));
            dispatch(setDialogMessage(<AddPromptDialog />));
            const { tr } = props.editor.view.state;
            const text = tr.doc.textBetween(0, tr.selection.from);
            const start = text.lastIndexOf("@");
            if (start !== -1) {
              props.editor.view.dispatch(
                tr.delete(start, tr.selection.from).scrollIntoView(),
              );
            }
            props.onClose();
          },
          description: "Create a slash-command prompt",
        },
      );
    }
    setLoadingSubmenuItem(items.find((item) => item.id === "loading"));
    setAllItems(items.filter((item) => item.id !== "loading"));
  }, [subMenuTitle, props.items, props.editor]);

  const queryInputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (queryInputRef.current) {
      queryInputRef.current.focus();
    }
  }, [querySubmenuItem, queryInputRef]);

  const selectItem = (index: number) => {
    const item = allItems[index];
    if (!item) {
      return;
    }

    if (item.type === "action" && item.action) {
      item.action();
      return;
    }

    if (
      item.type === "contextProvider" &&
      item.contextProvider?.type === "submenu"
    ) {
      setSubMenuTitle(item.description);
      if (item.id) {
        props.enterSubmenu?.(props.editor, item.id);
      }
      return;
    }

    if (item.contextProvider?.type === "query") {
      // update editor to complete context provider title
      const { tr } = props.editor.view.state;
      const text = tr.doc.textBetween(0, tr.selection.from);
      const partialText = text.slice(text.lastIndexOf("@") + 1);
      const remainingText = item.title.slice(partialText.length);
      props.editor.view.dispatch(
        tr.insertText(remainingText, tr.selection.from),
      );

      setSubMenuTitle(item.description);
      setQueryValue("");
      setQuerySubmenuItem(item);
      return;
    }

    if (item) {
      if (item.type === "file" && item.query) {
        void isItemTooBig(item.type, item.query).then(
          ([fileExceeds, fileSize]) =>
            handleItemTooBig(fileExceeds, fileSize, item),
        );
      } else if (item.type === "code" && item.query) {
        // Code ranges are client-built context items (providerTitle "code"),
        // not a registered @ provider — insert directly.
        props.command({ ...item, itemType: item.type });
      } else {
        props.command({ ...item, itemType: item.type });
      }
    }
  };

  const totalItems = allItems.length;

  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const upHandler = () => {
    setSelectedIndex((prevIndex) => {
      const newIndex = prevIndex - 1 >= 0 ? prevIndex - 1 : 0;
      itemRefs.current[newIndex]?.scrollIntoView({
        behavior: "instant" as ScrollBehavior,
        block: "nearest",
      });
      return newIndex;
    });
  };

  const downHandler = () => {
    setSelectedIndex((prevIndex) => {
      const newIndex = prevIndex + 1 < totalItems ? prevIndex + 1 : prevIndex;
      itemRefs.current[newIndex]?.scrollIntoView({
        behavior: "instant" as ScrollBehavior,
        block: "nearest",
      });
      return newIndex;
    });
  };

  const enterHandler = () => {
    selectItem(selectedIndex);
  };

  useEffect(() => setSelectedIndex(0), [allItems]);

  useImperativeHandle(ref, () => ({
    onKeyDown: ({ event }: { event: KeyboardEvent }) => {
      if (event.key === "ArrowUp") {
        upHandler();
        return true;
      }

      if (event.key === "ArrowDown") {
        downHandler();
        return true;
      }

      if (event.key === "Enter" || event.key === "Tab") {
        enterHandler();
        event.stopPropagation();
        event.preventDefault();
        return true;
      }

      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        return true;
      }

      if (event.key === " ") {
        if (allItems.length === 1) {
          enterHandler();
          return true;
        }
      }

      return false;
    },
  }));

  const showFileIconForItem = (item?: ComboBoxItem) => {
    return Boolean(item && ["file", "code"].includes(item.type));
  };

  useEffect(() => {
    itemRefs.current = itemRefs.current.slice(0, allItems.length);
  }, [allItems]);

  return (
    <ItemsDiv>
      {querySubmenuItem ? (
        <span className="flex items-center gap-x-1">
          <QueryInput
            wrap="off"
            value={queryValue}
            onChange={(event) => setQueryValue(event.currentTarget.value)}
            onClick={(e) => {
              e.stopPropagation();
            }}
            rows={1}
            ref={queryInputRef}
            placeholder={querySubmenuItem.description}
            onKeyDown={(e) => {
              if (!queryInputRef.current) {
                return;
              }
              if (e.key === "Enter") {
                if (e.shiftKey) {
                  setQueryValue((value) => `${value}\n`);
                } else {
                  props.command({
                    ...querySubmenuItem,
                    itemType: querySubmenuItem.type,
                    query: queryValue,
                    label: `${querySubmenuItem.label}: ${queryValue}`,
                  });
                }
              } else if (e.key === "Escape") {
                setQuerySubmenuItem(undefined);
                setSubMenuTitle(undefined);
              }
            }}
          />
          <Button
            variant="secondary"
            size="sm"
            className="m-0"
            disabled={!queryValue.trim()}
            onClick={() =>
              props.command({
                ...querySubmenuItem,
                itemType: querySubmenuItem.type,
                query: queryValue,
                label: `${querySubmenuItem.label}: ${queryValue}`,
              })
            }
          >
            ⏎
          </Button>
        </span>
      ) : (
        <>
          {subMenuTitle && <ItemDiv className="mb-2">{subMenuTitle}</ItemDiv>}
          {loadingSubmenuItem && (
            <ItemDiv>
              <span className="flex w-full min-w-0 items-center gap-2">
                <div className="flex min-w-0 shrink-0 items-center">
                  <DropdownIcon item={loadingSubmenuItem} className="mr-2" />
                  <div className="flex items-center -mt-2">
                    <TextShimmer>{loadingSubmenuItem.title}</TextShimmer>
                  </div>
                </div>
                {loadingSubmenuItem.description && (
                  <span
                    title={loadingSubmenuItem.description}
                    style={{ color: lightGray }}
                    className="min-w-0 flex-1 truncate text-right"
                  >
                    {loadingSubmenuItem.description}
                  </span>
                )}
              </span>
            </ItemDiv>
          )}
          {allItems.length ? (
            allItems.map((item, index) => {
              if (!item) return null;
              const isSelected = index === selectedIndex;
              const showDescription =
                !!item.description &&
                (subMenuTitle ||
                  item.type !== "contextProvider" ||
                  isSelected);
              return (
                <ItemDiv
                  as="button"
                  ref={(el) => (itemRefs.current[index] = el)}
                  className={`item cursor-pointer ${isSelected ? "is-selected" : ""}`}
                  key={index}
                  onClick={(e) => {
                    e.stopPropagation();
                    selectItem(index);
                  }}
                  onMouseEnter={() => setSelectedIndex(index)}
                  data-testid="context-provider-dropdown-item"
                >
                  <span className="flex w-full min-w-0 items-center gap-2">
                    <div className="flex min-w-0 shrink-0 items-center">
                      {showFileIconForItem(item) ? (
                        <FileIcon
                          height="20px"
                          width="20px"
                          filename={item.description}
                        />
                      ) : (
                        <DropdownIcon item={item} className="mr-2" />
                      )}
                      <span title={item.title} className="whitespace-nowrap">
                        {item.title}
                      </span>
                      {item.type === "contextProvider" &&
                        item.contextProvider?.type === "submenu" && (
                          <ArrowRightIcon
                            className="ml-1 shrink-0"
                            width="1.2em"
                            height="1.2em"
                          />
                        )}
                      {item.subActions?.map((subAction) => {
                        const Icon = getIconFromDropdownItem(
                          subAction.icon,
                          "action",
                        );
                        return (
                          <HeaderButtonWithToolTip
                            key={subAction.icon || subAction.label}
                            onClick={(e) => {
                              subAction.action(item);
                              e.stopPropagation();
                              e.preventDefault();
                              props.onClose();
                            }}
                            text={undefined}
                          >
                            <Icon width="1.2em" height="1.2em" />
                          </HeaderButtonWithToolTip>
                        );
                      })}
                    </div>
                    {showDescription && (
                      <span
                        title={item.description}
                        style={{ color: lightGray }}
                        className="min-w-0 flex-1 truncate text-right"
                      >
                        {item.description}
                      </span>
                    )}
                  </span>
                </ItemDiv>
              );
            })
          ) : (
            <ItemDiv className="item whitespace-nowrap">No results</ItemDiv>
          )}
        </>
      )}
    </ItemsDiv>
  );
});
export default AtMentionDropdown;
